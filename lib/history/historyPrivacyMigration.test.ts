import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  HISTORY_LIMIT,
  historyNeedsRepair,
  parseHistoryEntries,
  type AnalysisHistoryEntry,
} from './analysisHistory';
import { AnalysisHistoryService } from './analysisHistoryService';

vi.mock('wxt/browser', () => ({ browser: {} }));

const origin = 'https://alpha.example.test';
const entry = (overrides: Partial<AnalysisHistoryEntry> = {}): AnalysisHistoryEntry => ({
  id: 'legacy-id',
  origin,
  hostname: 'alpha.example.test',
  checkedAt: 1000,
  prediction: 'not_flagged',
  score: 0.1,
  modelVersion: 'fixture-v1',
  ...overrides,
});
const legacy = (overrides: Partial<AnalysisHistoryEntry> = {}) => ({
  ...entry(overrides),
  extra: { synthetic: 'fixture-private-marker' },
  fullUrl: origin + '/synthetic-path?fixture=value',
});
const result = (url = origin + '/synthetic-path'): AnalysisResponse => ({
  url,
  prediction: 'not_flagged',
  phishing_score: 0.1,
  threshold: 0.5,
  calibrated: true,
  model_version: 'fixture-v1',
  features_analyzed: 1,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture(raw: unknown, enabled = true) {
  const data: Record<string, unknown> = {
    [HISTORY_ENABLED_KEY]: enabled,
    unrelated: { keep: true },
  };
  if (raw !== undefined) data[HISTORY_ENTRIES_KEY] = structuredClone(raw);
  const writes: Record<string, unknown>[] = [];
  let readCount = 0;
  let failRead = false;
  let failWrite = false;
  let nextWriteGate: { started: ReturnType<typeof deferred<void>>; finish: ReturnType<typeof deferred<void>> } | undefined;
  const storage = {
    async get(keys: string[]) {
      readCount++;
      if (failRead) { failRead = false; throw new Error('simulated read error'); }
      return Object.fromEntries(keys.map((key) => [key, structuredClone(data[key])]));
    },
    async set(values: Record<string, unknown>) {
      const copy = structuredClone(values);
      writes.push(copy);
      if (failWrite) { failWrite = false; throw new Error('simulated write error'); }
      const gate = nextWriteGate;
      nextWriteGate = undefined;
      if (gate) {
        gate.started.resolve(undefined);
        await gate.finish.promise;
      }
      Object.assign(data, copy);
    },
  };
  return {
    service: new AnalysisHistoryService(storage), storage, data, writes,
    readCount: () => readCount,
    failNextRead: () => { failRead = true; },
    failNextWrite: () => { failWrite = true; },
    holdNextWrite: () => {
      const gate = { started: deferred<void>(), finish: deferred<void>() };
      nextWriteGate = gate;
      return gate;
    },
  };
}

describe('PRIV-001 legacy history minimization (synthetic storage only)', () => {
  it('projects exactly seven permitted fields without mutating old records', () => {
    const raw = legacy();
    const before = structuredClone(raw);
    const parsed = parseHistoryEntries([raw]);
    assert.deepEqual(parsed, [entry()]);
    assert.notEqual(parsed[0], raw);
    assert.deepEqual(raw, before);
    assert.deepEqual(Object.keys(parsed[0] ?? {}).sort(), Object.keys(entry()).sort());
  });

  it('does not rescue malformed origins or classifications', () => {
    assert.deepEqual(parseHistoryEntries([
      legacy({ origin: origin + '/synthetic-path' }),
      legacy({ hostname: 'other.example.test' }),
      legacy({ score: -1 }),
      legacy({ checkedAt: NaN }),
      null,
    ]), []);
  });

  it('preserves newest valid classifications, deduplication and retention limit', () => {
    const input = Array.from({ length: 60 }, (_, i) => legacy({
      id: String(i), origin: 'https://host' + i + '.example.test',
      hostname: 'host' + i + '.example.test', checkedAt: i,
    }));
    const newest = legacy({
      id: 'newest', origin: 'https://host59.example.test',
      hostname: 'host59.example.test', checkedAt: 100,
    });
    const parsed = parseHistoryEntries([...input, newest]);
    assert.equal(parsed.length, HISTORY_LIMIT);
    assert.equal(parsed[0]?.id, 'newest');
    assert.equal(parsed[49]?.id, '10');
    assert.ok(parsed.every((item) => Object.keys(item).length === 7));
    assert.ok(!JSON.stringify(parsed).includes('fixture-private-marker'));
  });

  it('ignores property order when deciding whether repair is needed', () => {
    const raw = entry();
    const reordered = Object.fromEntries(Object.entries(raw).reverse());
    assert.equal(historyNeedsRepair([reordered], parseHistoryEntries([reordered])), false);
    assert.equal(historyNeedsRepair([legacy()], parseHistoryEntries([legacy()])), true);
  });

  it('does not create storage for missing history', async () => {
    const f = fixture(undefined, false);
    assert.deepEqual(await f.service.readSnapshot(), { enabled: false, entries: [] });
    assert.equal(f.writes.length, 0);
    assert.equal(Object.hasOwn(f.data, HISTORY_ENTRIES_KEY), false);
  });

  it('does not rewrite canonical history', async () => {
    const f = fixture([entry()]);
    assert.deepEqual((await f.service.readSnapshot()).entries, [entry()]);
    await f.service.readSnapshot();
    assert.equal(f.writes.length, 0);
  });

  it('persists repair exactly once and stays clean after service restart', async () => {
    const f = fixture([legacy()]);
    assert.deepEqual(await f.service.readSnapshot(), { enabled: true, entries: [entry()] });
    assert.deepEqual(f.writes, [{ [HISTORY_ENTRIES_KEY]: [entry()] }]);
    const restarted = new AnalysisHistoryService(f.storage);
    assert.deepEqual((await restarted.readSnapshot()).entries, [entry()]);
    assert.equal(f.writes.length, 1);
    assert.deepEqual(f.data.unrelated, { keep: true });
  });

  it('repairs existing disabled history without enabling or recording', async () => {
    const f = fixture([legacy()], false);
    const snapshot = await f.service.readSnapshot();
    assert.deepEqual(snapshot, { enabled: false, entries: [entry()] });
    assert.equal(f.data[HISTORY_ENABLED_KEY], false);
    assert.equal(await f.service.begin(), undefined);
    assert.deepEqual(f.writes, [{ [HISTORY_ENTRIES_KEY]: [entry()] }]);
  });

  it('replaces an existing malformed root with the empty canonical array', async () => {
    const f = fixture({ oldFormat: 'synthetic' });
    assert.deepEqual((await f.service.readSnapshot()).entries, []);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], []);
    await f.service.readSnapshot();
    assert.equal(f.writes.length, 1);
  });

  it('persists sorting, invalid record removal and deduplication together', async () => {
    const other = entry({
      id: 'other', origin: 'https://beta.example.test', hostname: 'beta.example.test', checkedAt: 500,
    });
    const newer = entry({ id: 'newer', checkedAt: 2000 });
    const f = fixture([other, legacy(), null, legacy(newer)]);
    const expected = [newer, other];
    assert.deepEqual((await f.service.readSnapshot()).entries, expected);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], expected);
    assert.equal(f.writes.length, 1);
  });

  it('rejects a failed repair write and retries only on a later read', async () => {
    const f = fixture([legacy()]);
    f.failNextWrite();
    await assert.rejects(() => f.service.readSnapshot(), /simulated write error/);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], [legacy()]);
    assert.equal(f.writes.length, 1);
    assert.deepEqual((await f.service.readSnapshot()).entries, [entry()]);
    assert.equal(f.writes.length, 2);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], [entry()]);
  });

  it('never writes after a failed storage read', async () => {
    const f = fixture([legacy()]);
    f.failNextRead();
    await assert.rejects(() => f.service.readSnapshot(), /simulated read error/);
    assert.equal(f.writes.length, 0);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], [legacy()]);
  });

  it('repairs a duplicate consented result without creating another entry', async () => {
    const old = entry({ checkedAt: Date.now() });
    const f = fixture([legacy(old)]);
    const ticket = await f.service.begin();
    await f.service.record(result(), ticket);
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], [old]);
    assert.equal(f.writes.length, 1);
    await f.service.record(result(), ticket);
    assert.equal(f.writes.length, 1);
  });

  it('does not repair from an unauthorized or cancelled record call', async () => {
    const f = fixture([legacy()], false);
    await f.service.record(result(), await f.service.begin());
    assert.equal(f.writes.length, 0);
    const g = fixture([legacy()]);
    const controller = new AbortController();
    controller.abort();
    await g.service.record(result(), await g.service.begin(), controller.signal);
    assert.equal(g.writes.length, 0);
  });

  it('saves a new accepted record together with sanitized historical records', async () => {
    const f = fixture([legacy()]);
    await f.service.record(result('https://beta.example.test/path'), await f.service.begin());
    const records = parseHistoryEntries(f.data[HISTORY_ENTRIES_KEY]);
    assert.equal(records.length, 2);
    assert.equal(records[0]?.origin, 'https://beta.example.test');
    assert.deepEqual(records[1], entry());
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], records);
    assert.equal(f.writes.length, 1);
  });

  it('individual removal also sanitizes the retained records', async () => {
    const other = legacy({
      id: 'other', origin: 'https://beta.example.test', hostname: 'beta.example.test',
    });
    const f = fixture([legacy(), other]);
    await f.service.remove('other');
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], [entry()]);
    assert.equal(f.writes.length, 1);
  });

  it('serializes repair before a pending clear and never restores cleared records', async () => {
    const f = fixture([legacy()]);
    const gate = f.holdNextWrite();
    const reading = f.service.readSnapshot();
    await gate.started.promise;
    const clearing = f.service.clear();
    assert.equal(f.writes.length, 1);
    gate.finish.resolve(undefined);
    await reading;
    await clearing;
    assert.deepEqual(f.writes, [
      { [HISTORY_ENTRIES_KEY]: [entry()] },
      { [HISTORY_ENTRIES_KEY]: [] },
    ]);
    assert.deepEqual((await f.service.readSnapshot()).entries, []);
    assert.equal(f.writes.length, 2);
  });

  it('fences a timed-out repair until the actual write settles', async () => {
    const f = fixture([legacy()]);
    const gate = f.holdNextWrite();
    const reading = f.service.readSnapshot();
    const rejection = assert.rejects(reading, { reason: 'timeout' });
    await gate.started.promise;
    await rejection;
    const reads = f.readCount();
    try {
      await assert.rejects(() => f.service.readSnapshot(), { reason: 'pending' });
      await assert.rejects(() => f.service.clear(), { reason: 'pending' });
      assert.equal(f.readCount(), reads);
      assert.equal(f.writes.length, 1);
    } finally {
      gate.finish.resolve(undefined);
    }
    await Promise.resolve();
    await f.service.clear();
    assert.deepEqual(f.data[HISTORY_ENTRIES_KEY], []);
    assert.equal(f.writes.length, 2);
  });
});
