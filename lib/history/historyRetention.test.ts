import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { parseRuntimeMessage } from '../analysis/runtimeMessages';
import { HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY, HISTORY_LIMIT, parseHistoryEntries, type AnalysisHistoryEntry } from './analysisHistory';
import { AnalysisHistoryService } from './analysisHistoryService';
import { handleHistoryRequest, type HistoryRequest } from './historyAccess';
import { HISTORY_RETENTION_KEY, HISTORY_RETENTION_CHOICES, isHistoryRetentionDays, readHistoryRetentionDays, type HistoryRetentionDays } from './historyRetention';

vi.mock('wxt/browser', () => ({ browser: {} }));

const day = 86_400_000;
const start = 200 * day;
const item = (id: string, age: number): AnalysisHistoryEntry => ({
  id, origin: 'https://' + id + '.example.test', hostname: id + '.example.test',
  checkedAt: start - age, prediction: 'not_flagged', score: 0.1, modelVersion: 'fixture',
});
const result = (id: string): AnalysisResponse => ({
  url: 'https://' + id + '.example.test/synthetic', prediction: 'not_flagged',
  phishing_score: 0.1, threshold: 0.5, calibrated: false, model_version: 'fixture', features_analyzed: 1,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture(raw: unknown, days?: unknown, enabled = true) {
  let clock = start;
  const data: Record<string, unknown> = { [HISTORY_ENABLED_KEY]: enabled, unrelated: true };
  if (raw !== undefined) data[HISTORY_ENTRIES_KEY] = structuredClone(raw);
  if (days !== undefined) data[HISTORY_RETENTION_KEY] = days;
  const writes: Record<string, unknown>[] = [];
  let reads = 0;
  let failRead = false;
  let failWrite = false;
  let gate: { started: ReturnType<typeof deferred<void>>; finish: ReturnType<typeof deferred<void>> } | undefined;
  const storage = {
    async get(keys: string[]) {
      reads++;
      if (failRead) { failRead = false; throw new Error('simulated read failure'); }
      return Object.fromEntries(keys.map((key) => [key, structuredClone(data[key])]));
    },
    async set(values: Record<string, unknown>) {
      const copy = structuredClone(values);
      writes.push(copy);
      if (failWrite) { failWrite = false; throw new Error('simulated write failure'); }
      const pending = gate;
      gate = undefined;
      if (pending) {
        pending.started.resolve(undefined);
        await pending.finish.promise;
      }
      Object.assign(data, copy);
    },
  };
  const makeService = () => new AnalysisHistoryService(storage, () => clock);
  return {
    service: makeService(), restart: makeService, data, writes, reads: () => reads,
    advance: (ms: number) => { clock += ms; },
    failNextRead: () => { failRead = true; },
    failNextWrite: () => { failWrite = true; },
    holdNextWrite: () => {
      gate = { started: deferred<void>(), finish: deferred<void>() };
      return gate;
    },
  };
}

describe('PRIV-002 retention and deletion (synthetic only)', () => {
  it('accepts only the four explicitly supported day counts', () => {
    for (const days of HISTORY_RETENTION_CHOICES) assert.equal(isHistoryRetentionDays(days), true);
    for (const raw of [undefined, null, false, '7', -1, 1, 10, 365, NaN, Infinity, {}, []]) {
      assert.equal(isHistoryRetentionDays(raw), false);
      assert.equal(readHistoryRetentionDays(raw), 0);
    }
  });

  it('expires at the exact seven-day boundary', () => {
    const near = item('near', 7 * day - 1);
    const exact = item('exact', 7 * day);
    const old = item('old', 8 * day);
    assert.deepEqual(parseHistoryEntries([old, exact, near], 7, start), [near]);
  });

  it('applies distinct thirty- and ninety-day windows', () => {
    const a = item('a', 29 * day), b = item('b', 30 * day), c = item('c', 90 * day);
    assert.deepEqual(parseHistoryEntries([a, b, c], 30, start), [a]);
    assert.deepEqual(parseHistoryEntries([a, b, c], 90, start), [a, b]);
  });

  it('retains the fifty-entry limit even without age expiry', () => {
    const records = Array.from({ length: 60 }, (_, i) => item('host' + i, i * day));
    assert.deepEqual(parseHistoryEntries(records, 0, start), records.slice(0, HISTORY_LIMIT));
  });

  it('does not silently delete older records for installations without a policy', async () => {
    const old = item('old', 100 * day);
    const f = fixture([old]);
    assert.deepEqual(await f.service.readSnapshot(), { enabled: true, entries: [old] });
    assert.equal(f.writes.length, 0);
    assert.equal(Object.hasOwn(f.data, HISTORY_RETENTION_KEY), false);
  });

  it('treats a corrupt preference as count-only without changing storage', async () => {
    const old = item('old', 100 * day);
    const f = fixture([old], '7');
    assert.deepEqual((await f.service.readSnapshot()).entries, [old]);
    assert.equal(f.data[HISTORY_RETENTION_KEY], '7');
    assert.equal(f.writes.length, 0);
  });

  it('applies a selected policy and prunes in one storage call without opting in', async () => {
    const recent = item('recent', day);
    const f = fixture([recent, item('old', 8 * day)], undefined, false);
    await f.service.setRetentionDays(7);
    assert.deepEqual(f.writes, [{ [HISTORY_RETENTION_KEY]: 7, [HISTORY_ENTRIES_KEY]: [recent] }]);
    assert.equal(f.data[HISTORY_ENABLED_KEY], false);
    assert.equal(f.data.unrelated, true);
    assert.equal(await f.service.begin(), undefined);
    assert.deepEqual(await f.service.readSnapshot(), { enabled: false, entries: [recent], retentionDays: 7 });
  });

  it('does not create an empty history merely to save the preference', async () => {
    const f = fixture(undefined, undefined, false);
    await f.service.setRetentionDays(30);
    assert.deepEqual(f.writes, [{ [HISTORY_RETENTION_KEY]: 30 }]);
    assert.equal(Object.hasOwn(f.data, HISTORY_ENTRIES_KEY), false);
  });

  it('does not repeat a canonical write when the same preference is applied', async () => {
    const f = fixture([item('recent', day)], 90);
    await f.service.setRetentionDays(90);
    await f.service.readSnapshot();
    assert.equal(f.writes.length, 0);
  });

  it('does not resurrect expired records when extending the old window', async () => {
    const recent = item('recent', day);
    const f = fixture([recent, item('stale', 8 * day)], 7);
    await f.service.setRetentionDays(30);
    assert.deepEqual(await f.service.readSnapshot(), { enabled: true, entries: [recent], retentionDays: 30 });
    assert.equal(f.writes.length, 1);
  });

  it('does not resurrect expired records when removing the age limit', async () => {
    const recent = item('recent', day);
    const f = fixture([recent, item('stale', 31 * day)], 30);
    await f.service.setRetentionDays(0);
    assert.deepEqual((await f.service.readSnapshot()).entries, [recent]);
    assert.equal(f.data[HISTORY_RETENTION_KEY], 0);
  });

  it('cleans expired records on a later read, including after service recreation', async () => {
    const recent = item('recent', 6 * day);
    const f = fixture([recent], 7, false);
    assert.deepEqual((await f.service.readSnapshot()).entries, [recent]);
    f.advance(day);
    assert.deepEqual((await f.restart().readSnapshot()).entries, []);
    assert.deepEqual(f.writes, [{ [HISTORY_ENTRIES_KEY]: [] }]);
    await f.restart().readSnapshot();
    assert.equal(f.writes.length, 1);
  });

  it('prunes expired records during a new consented analysis', async () => {
    const fresh = item('fresh', day);
    const f = fixture([fresh, item('old', 91 * day)], 90);
    await f.service.record(result('new'), await f.service.begin());
    const records = parseHistoryEntries(f.data[HISTORY_ENTRIES_KEY]);
    assert.equal(records.length, 2);
    assert.equal(records[0]?.origin, 'https://new.example.test');
    assert.equal(records[0]?.checkedAt, start);
    assert.deepEqual(records[1], fresh);
    assert.equal(f.writes.length, 1);
  });

  it('prunes expired records even when a consented result is deduplicated', async () => {
    const same = item('same', 1);
    const f = fixture([same, item('old', 8 * day)], 7);
    await f.service.record(result('same'), await f.service.begin());
    assert.deepEqual(f.writes, [{ [HISTORY_ENTRIES_KEY]: [same] }]);
  });

  it('does not perform retention writes from unauthorized or cancelled recording', async () => {
    const raw = [item('old', 8 * day)];
    const f = fixture(raw, 7, false);
    await f.service.record(result('new'), await f.service.begin());
    assert.equal(f.writes.length, 0);
    const g = fixture(raw, 7);
    const controller = new AbortController();
    controller.abort();
    await g.service.record(result('new'), await g.service.begin(), controller.signal);
    assert.equal(g.writes.length, 0);
  });

  it('prunes expired records while removing an individual record', async () => {
    const keep = item('keep', 1);
    const f = fixture([keep, item('delete', day), item('expired', 8 * day)], 7);
    await f.service.remove('delete');
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], [keep]);
    assert.equal(f.data[HISTORY_RETENTION_KEY], 7);
  });

  it('clears records without resetting retention or restoring stale pending analyses', async () => {
    const f = fixture([item('old', day)], 30);
    const ticket = await f.service.begin();
    await f.service.clear();
    await f.service.record(result('new'), ticket);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], []);
    assert.equal(f.data[HISTORY_RETENTION_KEY], 30);
    assert.equal(f.writes.length, 1);
  });

  it('rejects invalid policy values before storage access', async () => {
    const f = fixture([item('old', day)]);
    await assert.rejects(() => f.service.setRetentionDays(5 as HistoryRetentionDays), /Invalid history retention/);
    assert.equal(f.reads(), 0);
    assert.equal(f.writes.length, 0);
  });

  it('does not write or report success after a failed policy read', async () => {
    const f = fixture([item('old', 8 * day)]);
    f.failNextRead();
    await assert.rejects(() => f.service.setRetentionDays(7), /read failure/);
    assert.equal(f.writes.length, 0);
  });

  it('rejects failed policy persistence and permits a later explicit retry', async () => {
    const old = item('old', 8 * day);
    const f = fixture([old]);
    f.failNextWrite();
    await assert.rejects(() => f.service.setRetentionDays(7), /write failure/);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], [old]);
    assert.equal(f.data[HISTORY_RETENTION_KEY], undefined);
    await f.service.setRetentionDays(7);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], []);
    assert.equal(f.data[HISTORY_RETENTION_KEY], 7);
  });

  it('serializes a selected policy with an overlapping clear', async () => {
    const f = fixture([item('fresh', day), item('old', 8 * day)]);
    const gate = f.holdNextWrite();
    const applying = f.service.setRetentionDays(7);
    await gate.started.promise;
    const clearing = f.service.clear();
    assert.equal(f.writes.length, 1);
    gate.finish.resolve(undefined);
    await applying;
    await clearing;
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], []);
    assert.equal(f.data[HISTORY_RETENTION_KEY], 7);
    assert.equal(f.writes.length, 2);
  });

  it('fences a timed-out retention write until real settlement', async () => {
    const f = fixture([item('old', 8 * day)]);
    const gate = f.holdNextWrite();
    const applying = f.service.setRetentionDays(7);
    const rejection = assert.rejects(applying, { reason: 'timeout' });
    await gate.started.promise;
    await rejection;
    try {
      await assert.rejects(() => f.service.readSnapshot(), { reason: 'pending' });
      await assert.rejects(() => f.service.clear(), { reason: 'pending' });
      assert.equal(f.writes.length, 1);
    } finally {
      gate.finish.resolve(undefined);
    }
    await Promise.resolve();
    await f.service.clear();
    assert.equal(f.data[HISTORY_RETENTION_KEY], 7);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], []);
  });

  it('validates retention IPC without forwarding extra fields', () => {
    const context = { tabId: 1, windowId: 2 };
    for (const days of HISTORY_RETENTION_CHOICES) {
      assert.deepEqual(parseRuntimeMessage({ type: 'phishguard:history:retention', days, context, extra: true }),
        { kind: 'history', request: { type: 'phishguard:history:retention', days, context } });
    }
    for (const days of [null, '7', -1, 10, NaN]) {
      assert.deepEqual(parseRuntimeMessage({ type: 'phishguard:history:retention', days, context }),
        { kind: 'history', request: undefined });
    }
    assert.deepEqual(parseRuntimeMessage({ type: 'phishguard:history:retention', days: 7 }), { kind: 'history', request: undefined });
  });

  it('rejects retention changes outside authorized normal-tab popup context', async () => {
    const f = fixture([item('old', 8 * day)]);
    const request: HistoryRequest = { type: 'phishguard:history:retention', days: 7, context: { tabId: 1, windowId: 2 } };
    const sender = { id: 'fixture', url: 'extension://fixture/popup.html' };
    const operations = {
      read: () => f.service.readSnapshot(), setEnabled: (enabled: boolean) => f.service.setEnabled(enabled),
      remove: (id: string) => f.service.remove(id), clear: () => f.service.clear(),
      setRetentionDays: (days: HistoryRetentionDays) => f.service.setRetentionDays(days),
    };
    const tab = { id: 1, windowId: 2, active: true, incognito: false };
    const dispatch = (from: typeof sender, current: typeof tab) =>
      handleHistoryRequest(request, from, sender.id, sender.url, async () => current, operations);
    assert.deepEqual(await dispatch(sender, { ...tab, incognito: true }), { ok: false });
    assert.deepEqual(await dispatch({ ...sender, id: 'other' }, tab), { ok: false });
    assert.deepEqual(await dispatch(sender, { ...tab, id: 3 }), { ok: false });
    assert.equal(f.writes.length, 0);
    assert.deepEqual(await dispatch(sender, tab), { ok: true });
    assert.equal(f.data[HISTORY_RETENTION_KEY], 7);
  });
});
