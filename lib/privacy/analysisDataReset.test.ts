import { LINK_SCAN_ENABLED, LINK_SCAN_EXCLUSIONS } from '../preferences/linkScanPreferences';
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { RegularCacheControl, handleCacheClearRequest, parseCacheClearReply } from '../analysis/cacheControl';
import { parseRuntimeMessage } from '../analysis/runtimeMessages';
import { SessionCache, SESSION_CACHE_KEY } from '../analysis/sessionCache';
import { AnalysisHistoryService } from '../history/analysisHistoryService';
import { HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY, toHistoryEntry } from '../history/analysisHistory';
import { HISTORY_RETENTION_KEY } from '../history/historyRetention';
import {
  AUTO_ANALYZE_ON_OPEN_KEY, BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY, IN_PAGE_WARNINGS_ENABLED_KEY, INTERFACE_LANGUAGE_KEY,
} from '../preferences/analysisPreferences';
import { createPreferencesRecovery, initialPreferencesState, type AnalysisPreferencesState } from '../preferences/preferencesRecovery';

const origin = 'https://reset-fixture.example.test';
const result: AnalysisResponse = {
  url: origin + '/', prediction: 'not_flagged', phishing_score: 0.1,
  threshold: 0.5, calibrated: false, model_version: 'fixture', features_analyzed: 1,
};
const expected = {
  [AUTO_ANALYZE_ON_OPEN_KEY]: false,
  [BACKGROUND_ANALYSIS_ENABLED_KEY]: false,
  [THREAT_NOTIFICATIONS_ENABLED_KEY]: false,
  [IN_PAGE_WARNINGS_ENABLED_KEY]: false,
  [LINK_SCAN_ENABLED]: false,
  [LINK_SCAN_EXCLUSIONS]: [],
  [HISTORY_ENABLED_KEY]: false,
  [HISTORY_ENTRIES_KEY]: [],
  [HISTORY_RETENTION_KEY]: 0,
};
const context = { tabId: 7, windowId: 4 };
const tab = { id: 7, windowId: 4, active: true, incognito: false };
const id = 'fixture-extension';
const url = 'moz-extension://fixture/popup.html';
const sender = { id, url };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}
const turn = () => new Promise<void>((yes) => setTimeout(yes, 0));

function historyFixture() {
  const values: Record<string, unknown> = {
    [AUTO_ANALYZE_ON_OPEN_KEY]: true,
    [BACKGROUND_ANALYSIS_ENABLED_KEY]: true,
    [THREAT_NOTIFICATIONS_ENABLED_KEY]: true,
    [IN_PAGE_WARNINGS_ENABLED_KEY]: true,
    [LINK_SCAN_ENABLED]: true,
    [LINK_SCAN_EXCLUSIONS]: ['https://excluded.test'],
    [HISTORY_ENABLED_KEY]: true,
    [HISTORY_ENTRIES_KEY]: [toHistoryEntry(result)],
    [HISTORY_RETENTION_KEY]: 30,
    [INTERFACE_LANGUAGE_KEY]: 'es',
    unrelated: { keep: true },
  };
  const writes: Record<string, unknown>[] = [];
  let fail = false;
  let hold: Promise<void> | undefined;
  const history = new AnalysisHistoryService({
    get: async (keys) => Object.fromEntries(keys.map((key) => [key, structuredClone(values[key])])),
    set: async (patch) => {
      writes.push(structuredClone(patch));
      if (fail) throw new Error('fixture write failed');
      if (hold) await hold;
      Object.assign(values, structuredClone(patch));
    },
  });
  return {
    history, values, writes,
    fail: (value: boolean) => { fail = value; },
    hold: (value: Promise<void> | undefined) => { hold = value; },
  };
}

function preferencesFixture() {
  const f = historyFixture();
  let state: AnalysisPreferencesState = initialPreferencesState;
  const calls: string[] = [];
  const recovery = createPreferencesRecovery({
    read: async (keys) => Object.fromEntries(keys.map((key) => [key, f.values[key]])),
    contains: async () => true,
    request: async () => { calls.push('permission'); return true; },
    write: async (values) => { calls.push('write'); Object.assign(f.values, values); },
  }, (next) => { state = next; });
  return { ...f, recovery, calls, state: () => state };
}

describe('PRIV-009 scoped reset and history consistency', () => {
  it('writes only the nine analysis and history reset keys as one batch', async () => {
    const f = historyFixture();
    await f.history.resetAnalysisData();
    assert.deepEqual(f.writes, [expected]);
    assert.deepEqual(f.values, { ...expected, [INTERFACE_LANGUAGE_KEY]: 'es', unrelated: { keep: true } });
  });
  it('clears retained history and disables future recording', async () => {
    const f = historyFixture();
    await f.history.resetAnalysisData();
    assert.deepEqual(await f.history.readSnapshot(), { enabled: false, entries: [], retentionDays: 0 });
    assert.equal(await f.history.begin(), undefined);
  });
  it('invalidates an earlier history consent ticket', async () => {
    const f = historyFixture();
    const ticket = await f.history.begin();
    assert.notEqual(ticket, undefined);
    await f.history.resetAnalysisData();
    await f.history.setEnabled(true);
    await f.history.record(result, ticket);
    assert.deepEqual(f.values[HISTORY_ENTRIES_KEY], []);
  });
  it('allows explicit new history consent after a successful reset', async () => {
    const f = historyFixture();
    await f.history.resetAnalysisData();
    await f.history.setEnabled(true);
    const ticket = await f.history.begin();
    await f.history.record(result, ticket);
    assert.equal((await f.history.readSnapshot()).entries.length, 1);
  });
  it('invalidates an enable already waiting in the write queue', async () => {
    const f = historyFixture();
    const gate = deferred<void>();
    f.hold(gate.promise);
    const enable = f.history.setEnabled(true);
    await turn();
    const reset = f.history.resetAnalysisData();
    gate.resolve();
    await Promise.all([enable, reset]);
    assert.equal(await f.history.begin(), undefined);
    assert.equal(f.values[HISTORY_ENABLED_KEY], false);
  });
  it('fails closed on reset rejection and supports explicit retry', async () => {
    const f = historyFixture();
    f.fail(true);
    await assert.rejects(f.history.resetAnalysisData());
    assert.equal(await f.history.begin(), undefined);
    f.fail(false);
    await f.history.resetAnalysisData();
    assert.deepEqual(f.values[HISTORY_ENTRIES_KEY], []);
  });
  it('is idempotent and preserves non-reset keys', async () => {
    const f = historyFixture();
    await f.history.resetAnalysisData();
    await f.history.resetAnalysisData();
    assert.deepEqual(f.writes, [expected, expected]);
    assert.equal(f.values[INTERFACE_LANGUAGE_KEY], 'es');
  });
  it('does not confirm a timed-out native write or overlap a retry', async () => {
    const f = historyFixture();
    const gate = deferred<void>();
    f.hold(gate.promise);
    await assert.rejects(f.history.resetAnalysisData(), /timed out/);
    await assert.rejects(f.history.resetAnalysisData(), /pending/);
    assert.equal(await f.history.begin(), undefined);
    assert.equal(f.writes.length, 1);
    gate.resolve();
    await turn();
    f.hold(undefined);
    await f.history.resetAnalysisData();
    assert.deepEqual(f.values[HISTORY_ENTRIES_KEY], []);
  });
});

describe('PRIV-009 gated reset and cache', () => {
  it('invalidates existing analysis tickets before reset and keeps the gate until purge', async () => {
    const steps: string[] = [];
    const gate = deferred<void>();
    const control = new RegularCacheControl(async () => { steps.push('purge'); return 'session'; });
    const old = control.capture();
    const reset = control.clear(async () => { steps.push('reset'); await gate.promise; });
    assert.equal(control.isCurrent(old), false);
    assert.equal(control.capture(), undefined);
    await turn();
    assert.deepEqual(steps, ['reset']);
    gate.resolve();
    assert.equal(await reset, 'session');
    assert.deepEqual(steps, ['reset', 'purge']);
    assert.equal(control.isCurrent(old), false);
    assert.notEqual(control.capture(), undefined);
  });
  it('cannot join a cache-only operation as a data reset', async () => {
    const gate = deferred<'session'>();
    const control = new RegularCacheControl(() => gate.promise);
    const clear = control.clear();
    let resetCalls = 0;
    await assert.rejects(control.clear(async () => { resetCalls++; }), /pending/);
    assert.equal(resetCalls, 0);
    gate.resolve('session');
    await clear;
    await control.clear(async () => { resetCalls++; });
    assert.equal(resetCalls, 1);
  });
  it('rejects a second reset while a first reset owns the gate', async () => {
    const gate = deferred<void>();
    const control = new RegularCacheControl(async () => 'session');
    const first = control.clear(() => gate.promise);
    await assert.rejects(control.clear(async () => { throw new Error('must not run'); }), /pending/);
    gate.resolve();
    await first;
  });
  it('lets a standalone cache clear share the already authorized reset purge', async () => {
    const gate = deferred<void>();
    let purges = 0;
    const control = new RegularCacheControl(async () => { purges++; return 'session'; });
    const reset = control.clear(() => gate.promise);
    assert.equal(control.clear(), reset);
    gate.resolve();
    await reset;
    assert.equal(purges, 1);
  });
  it('reports reset write failure and releases the gate without false cache success', async () => {
    let purges = 0;
    const control = new RegularCacheControl(async () => { purges++; return 'session'; });
    await assert.rejects(control.clear(async () => { throw new Error('fixture'); }));
    assert.equal(purges, 0);
    assert.notEqual(control.capture(), undefined);
  });
  it('reports purge failure after local reset as incomplete', async () => {
    const f = historyFixture();
    const control = new RegularCacheControl(async () => { throw new Error('fixture purge'); });
    await assert.rejects(control.clear(() => f.history.resetAnalysisData()));
    assert.deepEqual(f.values[HISTORY_ENTRIES_KEY], []);
    assert.notEqual(control.capture(), undefined);
  });
  it('returns memory-only scope when session storage cannot be verified', async () => {
    const f = historyFixture();
    const cache = new SessionCache();
    cache.set(origin, result);
    const control = new RegularCacheControl(() => cache.clearForPrivacy());
    assert.equal(await control.clear(() => f.history.resetAnalysisData()), 'memory');
    assert.equal(cache.get(origin), undefined);
  });
  it('removes just the session cache key with a confirmed reset', async () => {
    const f = historyFixture();
    const stored: Record<string, unknown> = { unrelated: 'keep' };
    const cache = new SessionCache({
      get: async (key) => ({ [key]: stored[key] }),
      set: async (patch) => { Object.assign(stored, patch); },
      remove: async (key) => { delete stored[key]; },
    });
    cache.set(origin, result);
    await cache.flush();
    assert.ok(stored[SESSION_CACHE_KEY]);
    const control = new RegularCacheControl(() => cache.clearForPrivacy());
    assert.equal(await control.clear(() => f.history.resetAnalysisData()), 'session');
    assert.deepEqual(stored, { unrelated: 'keep' });
  });
});

describe('PRIV-009 reset IPC boundary', () => {
  it('parses only the closed reset command and context, ignoring arbitrary keys', () => {
    assert.deepEqual(parseRuntimeMessage({ type: 'phishguard:data:reset', context, keys: ['anything'] }), { kind: 'data-reset', context });
    assert.equal(parseRuntimeMessage({ type: 'phishguard:data:reset-all', context }), undefined);
  });
  it('keeps malformed reset contexts unauthorized', async () => {
    for (const value of [undefined, null, { tabId: 7 }, { tabId: -1, windowId: 4 }, []]) {
      assert.deepEqual(parseRuntimeMessage({ type: 'phishguard:data:reset', context: value }), { kind: 'data-reset', context: undefined });
    }
    const reply = await handleCacheClearRequest(undefined, sender, id, url, async () => tab, async () => { throw new Error('must not run'); });
    assert.deepEqual(reply, { ok: false });
  });
  it('rejects non-popup senders and private tabs before mutating data', async () => {
    let calls = 0;
    const clear = async () => { calls++; return 'session' as const; };
    for (const source of [{ id: 'other', url }, { ...sender, tab: {} }, { id, url: 'https://fixture.example.test' }]) {
      assert.deepEqual(await handleCacheClearRequest(context, source, id, url, async () => tab, clear), { ok: false });
    }
    assert.deepEqual(await handleCacheClearRequest(context, sender, id, url, async () => ({ ...tab, incognito: true }), clear), { ok: false });
    assert.equal(calls, 0);
  });
  it('suppresses confirmation if the regular tab changes during reset', async () => {
    let checked = 0;
    let calls = 0;
    const reply = await handleCacheClearRequest(context, sender, id, url, async () => ++checked === 1 ? tab : { ...tab, id: 8 }, async () => { calls++; return 'session'; });
    assert.equal(calls, 1);
    assert.equal(parseCacheClearReply(reply), undefined);
  });
});

describe('PRIV-009 popup preference state', () => {
  it('publishes the defaults only after reset is confirmed', async () => {
    const f = preferencesFixture();
    await f.recovery.load();
    assert.equal(f.state().backgroundAnalysisEnabled, true);
    const gate = deferred<'session'>();
    const work = f.recovery.reset(() => gate.promise);
    assert.equal(f.state().status, 'saving');
    assert.equal(f.state().backgroundAnalysisEnabled, true);
    gate.resolve('session');
    assert.equal(await work, 'session');
    assert.deepEqual(f.state(), { ...initialPreferencesState, status: 'ready' });
    assert.deepEqual(f.calls, []);
  });
  it('blocks opt-in changes and concurrent reset during the operation', async () => {
    const f = preferencesFixture();
    await f.recovery.load();
    const gate = deferred<'memory'>();
    const work = f.recovery.reset(() => gate.promise);
    await f.recovery.change('backgroundAnalysisEnabled', false);
    await assert.rejects(f.recovery.reset(async () => 'session'));
    assert.deepEqual(f.calls, []);
    gate.resolve('memory');
    assert.equal(await work, 'memory');
    assert.equal(f.state().status, 'ready');
  });
  it('requires a fresh read on unconfirmed reset and permits explicit retry', async () => {
    const f = preferencesFixture();
    await f.recovery.load();
    await assert.rejects(f.recovery.reset(async () => { throw new Error('fixture'); }));
    assert.equal(f.state().status, 'error');
    await f.recovery.change('autoAnalyzeOnOpen', false);
    assert.deepEqual(f.calls, []);
    await f.recovery.load();
    assert.equal(f.state().status, 'ready');
    await f.recovery.reset(async () => { await f.history.resetAnalysisData(); return 'session'; });
    assert.equal(f.state().autoAnalyzeOnOpen, false);
  });
  it('does not run reset before preferences load or after disposal', async () => {
    const f = preferencesFixture();
    let calls = 0;
    const op = async () => { calls++; return 'session'; };
    await assert.rejects(f.recovery.reset(op));
    await f.recovery.load();
    f.recovery.dispose();
    await assert.rejects(f.recovery.reset(op));
    assert.equal(calls, 0);
  });
  it('does not publish reset state after popup disposal', async () => {
    const f = preferencesFixture();
    await f.recovery.load();
    const gate = deferred<'session'>();
    const work = f.recovery.reset(() => gate.promise);
    f.recovery.dispose();
    const before = f.state();
    gate.resolve('session');
    await work;
    assert.equal(f.state(), before);
  });
});
