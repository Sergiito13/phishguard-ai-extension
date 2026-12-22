import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { AnalysisCoordinator } from './analysisCoordinator';
import { RegularCacheControl, handleCacheClearRequest, parseCacheClearReply } from './cacheControl';
import { parseRuntimeMessage } from './runtimeMessages';
import { SessionCache, SESSION_CACHE_KEY, type CacheClearScope } from './sessionCache';

const origin = 'https://cache-fixture.example.test';
const result: AnalysisResponse = {
  url: origin + '/',
  prediction: 'not_flagged',
  phishing_score: 0.1,
  threshold: 0.5,
  calibrated: false,
  model_version: 'fixture-v1',
  features_analyzed: 1,
};
const context = { tabId: 7, windowId: 4 };
const regularTab = { id: 7, windowId: 4, active: true, incognito: false };
const extensionId = 'fixture-extension';
const popupUrl = 'moz-extension://fixture/popup.html';
const sender = { id: extensionId, url: popupUrl };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function storageMock() {
  const data: Record<string, unknown> = {
    'phishguard:breaker:v1': { fixture: true },
    'phishguard:history:entries': ['fixture-history'],
    'unrelated-setting': true,
  };
  const writes: string[] = [];
  let reads = 0;
  return {
    data, writes, reads: () => reads,
    get: async (key: string) => { reads++; return { [key]: structuredClone(data[key]) }; },
    set: async (items: Record<string, unknown>) => {
      writes.push('set');
      Object.assign(data, structuredClone(items));
    },
    remove: async (key: string) => { writes.push(key); delete data[key]; },
  };
}

describe('PRIV-007 explicit session cache deletion', () => {
  it('deletes only the analysis key on a cold background without restoring old data', async () => {
    const storage = storageMock();
    storage.data[SESSION_CACHE_KEY] = [{ result, expiresAt: Date.now() + 30_000 }];
    const cache = new SessionCache(storage);
    assert.equal(await cache.clearForPrivacy(), 'session');
    await cache.initialize();
    assert.equal(storage.reads(), 0);
    assert.equal(cache.size, 0);
    assert.deepEqual(storage.writes, [SESSION_CACHE_KEY]);
    assert.deepEqual(storage.data, {
      'phishguard:breaker:v1': { fixture: true },
      'phishguard:history:entries': ['fixture-history'],
      'unrelated-setting': true,
    });
  });

  it('clears warm memory and the stored snapshot and remains empty after restart', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    cache.set(origin, result);
    await cache.flush();
    assert.ok(storage.data[SESSION_CACHE_KEY]);
    assert.equal(await cache.clearForPrivacy(), 'session');
    assert.equal(cache.get(origin), undefined);
    const restarted = new SessionCache(storage);
    await restarted.initialize();
    assert.equal(restarted.size, 0);
    assert.equal(storage.data[SESSION_CACHE_KEY], undefined);
  });

  it('reports memory-only clearing when session storage cannot be verified', async () => {
    const cache = new SessionCache();
    cache.set(origin, result);
    assert.equal(await cache.clearForPrivacy(), 'memory');
    assert.equal(cache.size, 0);
  });

  it('does not acknowledge deletion if the storage remove fails; retry can succeed', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    cache.set(origin, result);
    await cache.flush();
    const remove = storage.remove;
    storage.remove = async () => { throw new Error('fixture storage denied'); };
    await assert.rejects(() => cache.clearForPrivacy());
    assert.equal(cache.size, 0);
    assert.ok(storage.data[SESSION_CACHE_KEY]);
    storage.remove = remove;
    assert.equal(await cache.clearForPrivacy(), 'session');
    assert.equal(storage.data[SESSION_CACHE_KEY], undefined);
  });

  it('does not restore a read already in flight when clear begins', async () => {
    const storage = storageMock();
    const started = deferred<void>();
    const lateRead = deferred<Record<string, unknown>>();
    storage.get = () => { started.resolve(undefined); return lateRead.promise; };
    const cache = new SessionCache(storage);
    const initializing = cache.initialize();
    await started.promise;
    const clearing = cache.clearForPrivacy();
    lateRead.resolve({ [SESSION_CACHE_KEY]: [{ result, expiresAt: Date.now() + 30_000 }] });
    await initializing;
    assert.equal(await clearing, 'session');
    assert.equal(cache.size, 0);
    assert.equal(storage.data[SESSION_CACHE_KEY], undefined);
  });

  it('waits for an earlier successful native write and removes its snapshot afterward', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    const started = deferred<void>();
    const blocked = deferred<void>();
    const set = storage.set;
    storage.set = async (items) => {
      started.resolve(undefined);
      await blocked.promise;
      await set(items);
    };
    cache.set(origin, result);
    await started.promise;
    const clearing = cache.clearForPrivacy();
    assert.equal(cache.size, 0);
    blocked.resolve(undefined);
    assert.equal(await clearing, 'session');
    assert.equal(storage.data[SESSION_CACHE_KEY], undefined);
    assert.equal(storage.writes.at(-1), SESSION_CACHE_KEY);
  });

  it('refuses success while an earlier timed-out native write remains pending', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    const blocked = deferred<void>();
    const set = storage.set;
    storage.set = async (items) => { await blocked.promise; await set(items); };
    cache.set(origin, result);
    await cache.flush(); // native write has timed out, but still exists
    await assert.rejects(() => cache.clearForPrivacy(), { reason: 'pending' });
    assert.equal(cache.size, 0);
    blocked.resolve(undefined);
    await turn();
    await cache.flush();
    assert.equal(storage.data[SESSION_CACHE_KEY], undefined);
    assert.equal(await cache.clearForPrivacy(), 'session');
  });

  it('rejects a timed-out explicit removal, fences duplicate removal and permits retry', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    const blocked = deferred<void>();
    const remove = storage.remove;
    let attempts = 0;
    storage.remove = async (key) => { attempts++; await blocked.promise; await remove(key); };
    await assert.rejects(() => cache.clearForPrivacy(), { reason: 'timeout' });
    await assert.rejects(() => cache.clearForPrivacy(), { reason: 'pending' });
    assert.equal(attempts, 1);
    blocked.resolve(undefined);
    await turn();
    await cache.flush();
    // The failed second clear advances the revision; late settlement reconciles it.
    assert.equal(attempts, 2);
    assert.equal(await cache.clearForPrivacy(), 'session');
    assert.equal(attempts, 3);
  });

  it('fails closed if a bypassing caller mutates the cache during deletion', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    const entered = deferred<void>();
    const blocked = deferred<void>();
    const remove = storage.remove;
    storage.remove = async (key) => { entered.resolve(undefined); await blocked.promise; await remove(key); };
    const clearing = cache.clearForPrivacy();
    const rejected = assert.rejects(clearing, /Cache changed during clear/);
    await entered.promise;
    cache.set(origin, result);
    blocked.resolve(undefined);
    await rejected;
    await cache.flush();
    assert.equal(cache.get(origin)?.url, origin + '/');
    await cache.flush();
  });
});

describe('PRIV-007 regular analysis deletion gate', () => {
  it('invalidates old tickets synchronously and rejects tickets captured during deletion', async () => {
    const blocked = deferred<CacheClearScope>();
    const gate = new RegularCacheControl(() => blocked.promise);
    const before = gate.capture();
    assert.equal(gate.isCurrent(before), true);
    const clearing = gate.clear();
    const during = gate.capture();
    assert.equal(gate.isCurrent(before), false);
    assert.equal(gate.isCurrent(during), false);
    blocked.resolve('session');
    assert.equal(await clearing, 'session');
    assert.equal(gate.isCurrent(before), false);
    assert.equal(gate.isCurrent(during), false);
    assert.equal(gate.isCurrent(gate.capture()), true);
  });

  it('coalesces multiple overlapping clear requests into one purge', async () => {
    const blocked = deferred<CacheClearScope>();
    let purges = 0;
    const gate = new RegularCacheControl(() => { purges++; return blocked.promise; });
    const first = gate.clear();
    const second = gate.clear();
    assert.equal(first, second);
    blocked.resolve('memory');
    assert.deepEqual(await Promise.all([first, second]), ['memory', 'memory']);
    assert.equal(purges, 1);
  });

  it('releases the gate on failure without restoring an earlier ticket', async () => {
    let calls = 0;
    const gate = new RegularCacheControl(async () => {
      if (++calls === 1) throw new Error('fixture rejection');
      return 'session';
    });
    const before = gate.capture();
    await assert.rejects(() => gate.clear());
    assert.equal(gate.isCurrent(before), false);
    assert.equal(gate.isCurrent(gate.capture()), true);
    assert.equal(await gate.clear(), 'session');
  });

  it('prevents a canceled shared network flight from repopulating the cleared cache', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    const started = deferred<void>();
    const response = deferred<AnalysisResponse>();
    let records = 0;
    const coordinator = new AnalysisCoordinator(cache, async () => {
      started.resolve(undefined);
      return response.promise; // deliberately ignores cancellation
    }, {
      begin: async () => 1,
      record: async () => { records++; },
    });
    const gate = new RegularCacheControl(() => {
      coordinator.cancelAll();
      return cache.clearForPrivacy();
    });
    const a = coordinator.analyze(origin);
    const b = coordinator.analyze(origin);
    const rejections = Promise.all([
      assert.rejects(a, { name: 'AbortError' }),
      assert.rejects(b, { name: 'AbortError' }),
    ]);
    await started.promise;
    assert.equal(await gate.clear(), 'session');
    await rejections;
    response.resolve(result);
    await turn();
    await cache.flush();
    assert.equal(cache.size, 0);
    assert.equal(records, 0);
    assert.equal(coordinator.pendingCount, 0);
    assert.equal(storage.data[SESSION_CACHE_KEY], undefined);
  });

  it('allows a new regular flight after a successful clear without reusing the deleted result', async () => {
    const cache = new SessionCache();
    let calls = 0;
    const coordinator = new AnalysisCoordinator(cache, async () => { calls++; return result; });
    const gate = new RegularCacheControl(() => {
      coordinator.cancelAll();
      return cache.clearForPrivacy();
    });
    assert.equal((await coordinator.analyze(origin)).source, 'network');
    assert.equal((await coordinator.analyze(origin)).source, 'cache');
    await gate.clear();
    assert.equal(gate.isCurrent(gate.capture()), true);
    assert.equal((await coordinator.analyze(origin)).source, 'network');
    assert.equal(calls, 2);
  });
});

describe('PRIV-007 authorized cache deletion IPC', () => {
  it('parses only the cache clear command and strips all unexpected fields', () => {
    assert.deepEqual(parseRuntimeMessage({ type: 'phishguard:cache:clear', context: { ...context, incognito: true }, key: 'other' }), { kind: 'cache-clear', context });
    assert.equal(parseRuntimeMessage({ type: 'phishguard:cache:unknown', context }), undefined);
  });

  it('keeps malformed clear requests on the explicit failure channel', () => {
    for (const invalid of [undefined, null, {}, { tabId: 7, windowId: -1 }, { tabId: '7', windowId: 4 }]) {
      assert.deepEqual(parseRuntimeMessage({ type: 'phishguard:cache:clear', context: invalid }), { kind: 'cache-clear', context: undefined });
    }
  });

  it('authorizes a regular popup in the bound tab and window', async () => {
    let calls = 0;
    assert.deepEqual(await handleCacheClearRequest(context, sender, extensionId, popupUrl,
      async () => regularTab, async () => { calls++; return 'session'; }), { ok: true, scope: 'session' });
    assert.equal(calls, 1);
  });

  it('returns a distinct memory-only reply', async () => {
    assert.deepEqual(await handleCacheClearRequest(context, sender, extensionId, popupUrl,
      async () => regularTab, async () => 'memory'), { ok: true, scope: 'memory' });
  });

  it('does not inspect tabs or clear for an unbound or unauthorized sender', async () => {
    let calls = 0;
    const tab = async () => { calls++; return regularTab; };
    const clear = async () => { calls++; return 'session' as const; };
    for (const wrong of [{ ...sender, id: 'other' }, { ...sender, url: 'https://example.test/' }, { ...sender, tab: {} }]) {
      assert.deepEqual(await handleCacheClearRequest(context, wrong, extensionId, popupUrl, tab, clear), { ok: false });
    }
    assert.deepEqual(await handleCacheClearRequest(undefined, sender, extensionId, popupUrl, tab, clear), { ok: false });
    assert.equal(calls, 0);
  });

  it('rejects private, unknown, inactive and mismatched tab/window contexts', async () => {
    let calls = 0;
    for (const tab of [undefined, { ...regularTab, incognito: true }, { ...regularTab, incognito: undefined },
      { ...regularTab, active: false }, { ...regularTab, id: 8 }, { ...regularTab, windowId: 5 }]) {
      assert.deepEqual(await handleCacheClearRequest(context, sender, extensionId, popupUrl,
        async () => tab, async () => { calls++; return 'session'; }), { ok: false });
    }
    assert.equal(calls, 0);
  });

  it('does not claim success after the context changes while deletion is pending', async () => {
    let checks = 0;
    assert.deepEqual(await handleCacheClearRequest(context, sender, extensionId, popupUrl,
      async () => ++checks === 1 ? regularTab : { ...regularTab, incognito: true },
      async () => 'session'), { ok: false });
    assert.equal(checks, 2);
  });

  it('returns a failure if tab lookup or the purge rejects', async () => {
    const fail = async () => { throw new Error('fixture failure'); };
    assert.deepEqual(await handleCacheClearRequest(context, sender, extensionId, popupUrl, fail, async () => 'session'), { ok: false });
    assert.deepEqual(await handleCacheClearRequest(context, sender, extensionId, popupUrl, async () => regularTab, fail), { ok: false });
  });

  it('accepts only explicitly confirmed session or memory replies', () => {
    assert.equal(parseCacheClearReply({ ok: true, scope: 'session' }), 'session');
    assert.equal(parseCacheClearReply({ ok: true, scope: 'memory' }), 'memory');
    for (const reply of [undefined, null, [], {}, { ok: true }, { ok: false, scope: 'session' }, { ok: true, scope: 'all' }]) {
      assert.equal(parseCacheClearReply(reply), undefined);
    }
  });
});
