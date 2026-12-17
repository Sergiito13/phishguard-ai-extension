import assert from 'node:assert/strict';
import { afterEach, describe, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { normalizeOrigin } from '../../lib/analysis/normalizeOrigin';
import { AnalysisCache } from '../../lib/analysis/analysisCache';
import { AnalysisCoordinator } from '../../lib/analysis/analysisCoordinator';
import { SessionCache, SESSION_CACHE_KEY } from '../../lib/analysis/sessionCache';
import { API_BASE_URL, AnalysisApiError, createAnalysisClient } from '../../lib/api/analysis';
import { toAnalysisErrorReply } from '../../lib/api/errorClassification';
import {
  HISTORY_ENABLED_KEY,
  HISTORY_LIMIT,
  parseHistoryEntries,
  toHistoryEntry,
} from '../../lib/history/analysisHistory';
import { AnalysisHistoryService } from '../../lib/history/analysisHistoryService';
import { handleHistoryRequest, type HistoryRequest } from '../../lib/history/historyAccess';
import { HistorySynchronization, type HistorySnapshot } from '../../lib/history/analysisHistorySync';

vi.mock('wxt/browser', () => ({ browser: {} }));
afterEach(() => { vi.unstubAllGlobals(); });

const A = 'https://alpha.example.test/';
const B = 'https://beta.example.test/';
const raw = 'https://demo-user:demo-pass@alpha.example.test/fixture-path?fixture-query=fixture-value#fixture-fragment';
const markers = ['demo-user', 'demo-pass', 'fixture-path', 'fixture-query', 'fixture-value', 'fixture-fragment'];
function result(url = A): AnalysisResponse {
  return {
    url,
    prediction: 'not_flagged',
    phishing_score: 0.1,
    threshold: 0.5,
    calibrated: false,
    model_version: 'bvr006-synthetic',
    features_analyzed: 1,
  };
}
function assertNoMarkers(value: unknown) {
  const serialized = JSON.stringify(value);
  assert.ok(typeof serialized === 'string');
  for (const marker of markers) assert.equal(serialized.includes(marker), false, 'Unexpected synthetic private field');
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function historyFixture(enabled = false) {
  const data: Record<string, unknown> = { [HISTORY_ENABLED_KEY]: enabled };
  const writes: Record<string, unknown>[] = [];
  let rejectRead = false;
  let rejectWrite = false;
  const storage = {
    async get(keys: string[]) {
      if (rejectRead) { rejectRead = false; throw new Error('simulated read failure'); }
      return Object.fromEntries(keys.map((key) => [key, structuredClone(data[key])]));
    },
    async set(values: Record<string, unknown>) {
      if (rejectWrite) { rejectWrite = false; throw new Error('simulated write failure'); }
      const copy = structuredClone(values);
      writes.push(copy);
      Object.assign(data, copy);
    },
  };
  return {
    data, writes, storage,
    service: new AnalysisHistoryService(storage),
    failRead: () => { rejectRead = true; },
    failWrite: () => { rejectWrite = true; },
  };
}

describe('BVR-006 privacy and history integration (synthetic only)', () => {
  it('strips non-origin URL components and rejects unsupported schemes', () => {
    assert.deepEqual(normalizeOrigin(raw), {
      ok: true, origin: 'https://alpha.example.test', hostname: 'alpha.example.test', requestUrl: A,
    });
    for (const invalid of ['not a url', 'file:///fixture.txt', 'about:blank']) {
      assert.equal(normalizeOrigin(invalid).ok, false);
    }
    assertNoMarkers(normalizeOrigin(raw));
  });

  it('sends only the normalized origin in the mocked API request and returns allowed fields', async () => {
    const calls: { input: unknown; init: RequestInit | undefined }[] = [];
    vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
      calls.push({ input, init });
      return new Response(JSON.stringify({ ...result(raw), syntheticIgnoredField: 'fixture-value' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    });
    const output = await createAnalysisClient()(raw);
    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.ok(call);
    assert.equal(call.input, API_BASE_URL + '/analyze');
    assert.equal(call.init?.method, 'POST');
    assert.equal(call.init?.body, JSON.stringify({ url: A }));
    assert.deepEqual(output, result());
    assertNoMarkers(call.init?.body);
    assertNoMarkers(output);
  });

  it('rejects a response for a different synthetic origin', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(result(B)), { status: 200 }));
    await assert.rejects(createAnalysisClient()(raw), (error: unknown) =>
      error instanceof AnalysisApiError && error.translationKey === 'errors.invalidResponse');
  });

  it('returns a stable error without forwarding raw synthetic detail', () => {
    const error = new AnalysisApiError('errors.http', { status: 403, detail: 'fixture-value' }, { cause: new Error('fixture-path') });
    const reply = toAnalysisErrorReply(error);
    assert.deepEqual(reply, { ok: false, translationKey: 'errors.http', interpolation: { status: 403 } });
    assertNoMarkers(reply);
  });

  it('does not record without prior consent even if enabled later', async () => {
    const f = historyFixture();
    const ticket = await f.service.begin();
    assert.equal(ticket, undefined);
    await f.service.setEnabled(true);
    await f.service.record(result(raw), ticket);
    assert.deepEqual(f.writes, [{ [HISTORY_ENABLED_KEY]: true }]);
    assert.deepEqual((await f.service.readSnapshot()).entries, []);
  });

  it('persists newly created history entries with exactly the permitted fields', async () => {
    const f = historyFixture(true);
    await f.service.record(result(raw), await f.service.begin());
    const snapshot = await f.service.readSnapshot();
    assert.equal(snapshot.entries.length, 1);
    const entry = snapshot.entries[0];
    assert.ok(entry);
    assert.deepEqual(Object.keys(entry).sort(), ['id', 'origin', 'hostname', 'checkedAt', 'prediction', 'score', 'modelVersion'].sort());
    assert.equal(entry.origin, 'https://alpha.example.test');
    assert.equal(entry.hostname, 'alpha.example.test');
    assert.equal(entry.score, 0.1);
    assertNoMarkers(f.writes);
  });

  it('coalesces concurrent analyses of one origin into one network result and history record', async () => {
    const f = historyFixture(true);
    const started = deferred<void>();
    const gate = deferred<AnalysisResponse>();
    let calls = 0;
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), async (url) => {
      assert.equal(url, A);
      calls++;
      started.resolve(undefined);
      return gate.promise;
    }, f.service);
    const requests = Array.from({ length: 8 }, () => coordinator.analyze(raw));
    await started.promise;
    gate.resolve(result());
    const values = await Promise.all(requests);
    assert.equal(calls, 1);
    assert.equal(values.filter((value) => value.source === 'network').length, 1);
    assert.equal(values.filter((value) => value.source === 'shared').length, 7);
    assert.equal((await f.service.readSnapshot()).entries.length, 1);
    assert.equal(f.writes.length, 1);
    assert.equal(coordinator.pendingCount, 0);
    assert.equal(coordinator.pendingConsumerCount, 0);
    assertNoMarkers(f.writes);
  });

  it('uses origin cache without a second history record and separates scheme, port and host', async () => {
    const f = historyFixture(true);
    const calls: string[] = [];
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), async (url) => {
      calls.push(url); return result(url);
    }, f.service);
    await coordinator.analyze(raw);
    assert.equal((await coordinator.analyze(A + 'different')).source, 'cache');
    for (const origin of [B, 'http://alpha.example.test/', 'https://alpha.example.test:8443/']) {
      assert.equal((await coordinator.analyze(origin)).source, 'network');
    }
    assert.deepEqual(calls, [A, B, 'http://alpha.example.test/', 'https://alpha.example.test:8443/']);
    assert.equal((await f.service.readSnapshot()).entries.length, 4);
  });

  it('bounds local history and retains the most recent records', async () => {
    const f = historyFixture(true);
    const ticket = await f.service.begin();
    for (let i = 0; i <= HISTORY_LIMIT; i++) {
      await f.service.record(result(`https://host-${i}.example.test/`), ticket);
    }
    const { entries } = await f.service.readSnapshot();
    assert.equal(entries.length, HISTORY_LIMIT);
    assert.equal(entries.some((entry) => entry.hostname === 'host-0.example.test'), false);
    assert.equal(entries.some((entry) => entry.hostname === `host-${HISTORY_LIMIT}.example.test`), true);
  });

  it('clears history and prevents pending older generations from restoring it', async () => {
    const f = historyFixture(true);
    const ticket = await f.service.begin();
    await f.service.record(result(), ticket);
    await f.service.clear();
    await f.service.record(result(B), ticket);
    assert.deepEqual((await f.service.readSnapshot()).entries, []);
    const restarted = new AnalysisHistoryService(f.storage);
    assert.deepEqual((await restarted.readSnapshot()).entries, []);
    await restarted.record(result(B), await restarted.begin());
    assert.equal((await restarted.readSnapshot()).entries.length, 1);
  });

  it('removes just the requested history entry across service recreation', async () => {
    const f = historyFixture(true);
    const ticket = await f.service.begin();
    await Promise.all([f.service.record(result(), ticket), f.service.record(result(B), ticket)]);
    const before = await f.service.readSnapshot();
    const target = before.entries.find((entry) => entry.origin === 'https://alpha.example.test');
    assert.ok(target);
    await f.service.remove(target.id);
    const restarted = new AnalysisHistoryService(f.storage);
    const after = await restarted.readSnapshot();
    assert.deepEqual(after.entries.map((entry) => entry.origin), ['https://beta.example.test']);
  });

  it('fails closed on consent read error and recovers after a failed write', async () => {
    const f = historyFixture(true);
    f.failRead();
    assert.equal(await f.service.begin(), undefined);
    await f.service.record(result(), undefined);
    assert.equal(f.writes.length, 0);
    const ticket = await f.service.begin();
    f.failWrite();
    await assert.rejects(f.service.record(result(), ticket), /simulated write failure/);
    await f.service.record(result(), ticket);
    assert.equal((await f.service.readSnapshot()).entries.length, 1);
  });

  it('suspends recording after failed consent persistence and requires explicit reenable', async () => {
    const f = historyFixture(true);
    const ticket = await f.service.begin();
    f.failWrite();
    await assert.rejects(f.service.setEnabled(false), /simulated write failure/);
    assert.equal(await f.service.begin(), undefined);
    await f.service.record(result(), ticket);
    assert.equal(f.writes.length, 0);
    await f.service.setEnabled(true);
    await f.service.record(result(B), await f.service.begin());
    assert.equal((await f.service.readSnapshot()).entries.length, 1);
  });

  it('disabling history stops recording without conflating disable and clear', async () => {
    const f = historyFixture(true);
    const ticket = await f.service.begin();
    await f.service.record(result(), ticket);
    await f.service.setEnabled(false);
    assert.equal(await f.service.begin(), undefined);
    await f.service.setEnabled(true);
    await f.service.record(result(B), ticket);
    const snapshot = await f.service.readSnapshot();
    assert.deepEqual(snapshot.entries.map((entry) => entry.origin), ['https://alpha.example.test']);
  });

  it('ignores malformed stored records and coalesces equivalent legacy entries', () => {
    const valid = toHistoryEntry(result());
    const old = { ...valid, id: 'legacy-synthetic', checkedAt: valid.checkedAt - 1000 };
    const bad = { ...valid, origin: A + 'fixture-path' };
    const unrelated = toHistoryEntry(result(B));
    const entries = parseHistoryEntries([null, old, bad, unrelated, valid, { ...valid, score: -1 }]);
    assert.equal(entries.length, 2);
    assert.equal(entries.some((entry) => entry.id === old.id), false);
    assertNoMarkers(entries);
  });

  it('keeps normalized session cache separate from local history and removes its key on clear', async () => {
    const f = historyFixture();
    const data: Record<string, unknown> = {};
    const storage = {
      async get(key: string) { return { [key]: structuredClone(data[key]) }; },
      async set(values: Record<string, unknown>) { Object.assign(data, structuredClone(values)); },
      async remove(key: string) { delete data[key]; },
    };
    const cache = new SessionCache(storage, 10_000, 10, () => 1000);
    await cache.initialize();
    assert.equal(cache.set(raw, result(raw)), true);
    await cache.flush();
    assert.deepEqual(Object.keys(data), [SESSION_CACHE_KEY]);
    assertNoMarkers(data);
    assert.equal(f.data[SESSION_CACHE_KEY], undefined);
    const restored = new SessionCache(storage, 10_000, 10, () => 1000);
    await restored.initialize();
    assert.equal(restored.get(A)?.url, A);
    assert.equal(restored.get(B), undefined);
    restored.clear();
    await restored.flush();
    assert.equal(data[SESSION_CACHE_KEY], undefined);
  });

  it('an isolated coordinator has no shared regular cache or history observer', async () => {
    const f = historyFixture(true);
    let calls = 0;
    const analyzer = async (url: string) => { calls++; return result(url); };
    const regular = new AnalysisCoordinator(new AnalysisCache(), analyzer, f.service);
    await regular.analyze(raw);
    const isolated = new AnalysisCoordinator(new AnalysisCache(), analyzer);
    assert.equal((await isolated.analyze(raw)).source, 'network');
    assert.equal(calls, 2);
    assert.equal((await f.service.readSnapshot()).entries.length, 1);
    assert.equal(f.writes.length, 1);
  });

  it('denies access to history from private or unavailable tab context', async () => {
    const f = historyFixture(true);
    const request: HistoryRequest = { type: 'phishguard:history:read', context: { tabId: 1, windowId: 2 } };
    const sender = { id: 'synthetic-extension', url: 'moz-extension://synthetic/popup.html' };
    let reads = 0;
    const operations = {
      read: async () => { reads++; return f.service.readSnapshot(); },
      setEnabled: (enabled: boolean) => f.service.setEnabled(enabled),
      remove: (id: string) => f.service.remove(id),
      clear: () => f.service.clear(),
    };
    for (const tab of [undefined, { id: 1, windowId: 2, active: true, incognito: true }]) {
      assert.deepEqual(await handleHistoryRequest(request, sender, sender.id, sender.url, async () => tab, operations), { ok: false });
    }
    assert.equal(reads, 0);
    assert.equal(f.writes.length, 0);
  });

  it('does not return a regular history snapshot after the active context changes', async () => {
    const f = historyFixture(true);
    await f.service.record(result(), await f.service.begin());
    const request: HistoryRequest = { type: 'phishguard:history:read', context: { tabId: 1, windowId: 2 } };
    const sender = { id: 'synthetic-extension', url: 'moz-extension://synthetic/popup.html' };
    let queries = 0;
    const operations = {
      read: () => f.service.readSnapshot(),
      setEnabled: (enabled: boolean) => f.service.setEnabled(enabled),
      remove: (id: string) => f.service.remove(id),
      clear: () => f.service.clear(),
    };
    const reply = await handleHistoryRequest(request, sender, sender.id, sender.url, async () => ({
      id: ++queries === 1 ? 1 : 3, windowId: 2, active: true, incognito: false,
    }), operations);
    assert.deepEqual(reply, { ok: false });
    assert.equal(queries, 2);
    const authorized = await handleHistoryRequest(request, sender, sender.id, sender.url, async () => ({
      id: 1, windowId: 2, active: true, incognito: false,
    }), operations);
    assert.ok(authorized.ok && 'history' in authorized);
    assert.equal(authorized.history.entries.length, 1);
  });

  it('does not publish stale history after a newer read or after disposal', async () => {
    const older = deferred<HistorySnapshot>();
    const newer = deferred<HistorySnapshot>();
    const late = deferred<HistorySnapshot>();
    const published: HistorySnapshot[] = [];
    let reads = 0;
    const sync = new HistorySynchronization(
      () => { reads++; return reads === 1 ? older.promise : reads === 2 ? newer.promise : late.promise; },
      (snapshot) => { published.push(snapshot); },
      (error) => { throw error; },
    );
    const first = sync.refresh();
    const second = sync.refresh();
    newer.resolve({ enabled: true, entries: [] });
    await second;
    older.resolve({ enabled: false, entries: [toHistoryEntry(result())] });
    await first;
    const third = sync.refresh();
    sync.dispose();
    late.resolve({ enabled: false, entries: [toHistoryEntry(result(B))] });
    await third;
    assert.deepEqual(published, [{ enabled: true, entries: [] }]);
  });
});
