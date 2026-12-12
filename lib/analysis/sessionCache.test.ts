import { describe, expect, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { SessionCache, SESSION_CACHE_KEY } from './sessionCache';

const url = 'https://example.com/';
const result: AnalysisResponse = {
  url,
  prediction: 'not_flagged',
  phishing_score: 0.1,
  threshold: 0.5,
  calibrated: false,
  model_version: 'test',
  features_analyzed: 20,
};

function storageMock() {
  const data: Record<string, unknown> = {};
  return {
    data,
    get: vi.fn(async (key: string) => ({ [key]: structuredClone(data[key]) })),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(data, structuredClone(items));
    }),
    remove: vi.fn(async (key: string) => {
      delete data[key];
    }),
  };
}

describe('SessionCache', () => {
  it('restores a result after a background restart without extending TTL', async () => {
    const storage = storageMock();
    let now = 1000;
    const first = new SessionCache(storage, 100, 100, () => now);
    await first.initialize();
    first.set(url, result);
    await first.flush();
    now = 1050;
    const second = new SessionCache(storage, 100, 100, () => now);
    await second.initialize();
    expect(second.get(url)).toEqual(result);
    now = 1100;
    expect(second.get(url)).toBeUndefined();
  });

  it('discards expired, malformed and future entries', async () => {
    const storage = storageMock();
    storage.data[SESSION_CACHE_KEY] = [
      null,
      {},
      { result, expiresAt: 999 },
      { result, expiresAt: 1200 },
      { result: { url }, expiresAt: 1050 },
    ];
    const cache = new SessionCache(storage, 100, 100, () => 1000);
    await cache.initialize();
    expect(cache.size).toBe(0);
    expect(storage.data[SESSION_CACHE_KEY]).toBeUndefined();
  });

  it('persists only allowlisted result fields and normalized origins', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    cache.set(url, { ...result, url: url + '?token=secret', extra: 'secret' } as AnalysisResponse);
    await cache.flush();
    expect(JSON.stringify(storage.data)).not.toContain('secret');
  });

  it('persists LRU eviction across restarts', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage, 10000, 2);
    await cache.initialize();
    const b = 'https://b.example/';
    const c = 'https://c.example/';
    cache.set(url, result);
    cache.set(b, { ...result, url: b });
    cache.get(url);
    cache.set(c, { ...result, url: c });
    await cache.flush();
    const restored = new SessionCache(storage, 10000, 2);
    await restored.initialize();
    expect(restored.get(url)).toEqual(result);
    expect(restored.get(b)).toBeUndefined();
    expect(restored.get(c)).toBeDefined();
  });

  it('persists invalidation and clearing', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    cache.set(url, result);
    cache.invalidate(url);
    await cache.flush();
    expect(storage.data[SESSION_CACHE_KEY]).toBeUndefined();
    cache.set(url, result);
    cache.clear();
    await cache.flush();
    expect(storage.data[SESSION_CACHE_KEY]).toBeUndefined();
  });

  it('does not resurrect entries after clearing during initialization', async () => {
    const storage = storageMock();
    storage.data[SESSION_CACHE_KEY] = [{ result, expiresAt: Date.now() + 1000 }];
    const cache = new SessionCache(storage);
    const initializing = cache.initialize();
    cache.clear();
    await initializing;
    await cache.flush();
    expect(cache.size).toBe(0);
    expect(storage.data[SESSION_CACHE_KEY]).toBeUndefined();
  });

  it('works without session storage', async () => {
    const cache = new SessionCache();
    await cache.initialize();
    cache.set(url, result);
    await cache.flush();
    expect(cache.get(url)).toEqual(result);
  });

  it('continues in memory after storage errors', async () => {
    const storage = storageMock();
    storage.get.mockRejectedValue(new Error('unavailable'));
    storage.set.mockRejectedValue(new Error('unavailable'));
    const cache = new SessionCache(storage);
    await cache.initialize();
    cache.set(url, result);
    await cache.flush();
    expect(cache.get(url)).toEqual(result);
  });

  it('initializes only once', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await Promise.all([cache.initialize(), cache.initialize()]);
    expect(storage.get).toHaveBeenCalledTimes(1);
  });
});

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe('SessionCache write coalescing', () => {
  it('persists one snapshot for a synchronous batch of twenty cache hits', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    const targets = Array.from({ length: 30 }, (_, i) => `https://site-${i}.example/`);
    for (const target of targets) cache.set(target, { ...result, url: target });
    await cache.flush();
    const before = storage.set.mock.calls.length;
    for (const target of targets.slice(0, 20)) expect(cache.get(target)).toBeDefined();
    await cache.flush();
    expect(storage.set).toHaveBeenCalledTimes(before + 1);
    expect(storage.data[SESSION_CACHE_KEY]).toEqual(cache.snapshot());
  });

  it('writes one validated snapshot during initialization with multiple entries', async () => {
    const storage = storageMock();
    const b = 'https://b.example/';
    storage.data[SESSION_CACHE_KEY] = [
      { result, expiresAt: 1050 },
      { result: { ...result, url: b }, expiresAt: 1070 },
    ];
    const cache = new SessionCache(storage, 100, 100, () => 1000);
    await cache.initialize();
    await cache.flush();
    expect(storage.set).toHaveBeenCalledTimes(1);
    expect(storage.data[SESSION_CACHE_KEY]).toEqual([
      { result, expiresAt: 1050 },
      { result: { ...result, url: b }, expiresAt: 1070 },
    ]);
  });

  it('coalesces mutations during an in-flight write into one trailing snapshot', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    const started = gate();
    const unblock = gate();
    storage.set.mockImplementationOnce(async (items) => {
      started.release();
      await unblock.promise;
      Object.assign(storage.data, structuredClone(items));
    });
    cache.set(url, result);
    const flushing = cache.flush();
    await started.promise;
    const b = 'https://b.example/';
    const c = 'https://c.example/';
    cache.set(b, { ...result, url: b });
    cache.get(url);
    cache.invalidate(b);
    cache.set(c, { ...result, url: c });
    const concurrentFlush = cache.flush();
    expect(storage.set).toHaveBeenCalledTimes(1);
    unblock.release();
    await Promise.all([flushing, concurrentFlush]);
    expect(storage.set).toHaveBeenCalledTimes(2);
    expect(storage.data[SESSION_CACHE_KEY]).toEqual(cache.snapshot());
    expect(cache.snapshot().map((entry) => entry.result.url)).toEqual([url, c]);
  });

  it('does not resurrect a cleared entry when an earlier write finishes late', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    const started = gate();
    const unblock = gate();
    storage.set.mockImplementationOnce(async (items) => {
      started.release();
      await unblock.promise;
      Object.assign(storage.data, structuredClone(items));
    });
    cache.set(url, result);
    const flushing = cache.flush();
    await started.promise;
    const removesBefore = storage.remove.mock.calls.length;
    cache.clear();
    unblock.release();
    await flushing;
    expect(storage.remove).toHaveBeenCalledTimes(removesBefore + 1);
    expect(storage.data[SESSION_CACHE_KEY]).toBeUndefined();
    const restored = new SessionCache(storage);
    await restored.initialize();
    expect(restored.size).toBe(0);
  });

  it('does not restore old data when clear occurs during a delayed storage read', async () => {
    const storage = storageMock();
    const started = gate();
    const unblock = gate();
    storage.get.mockImplementationOnce(async (key) => {
      started.release();
      await unblock.promise;
      return { [key]: [{ result, expiresAt: 1050 }] };
    });
    const cache = new SessionCache(storage, 100, 100, () => 1000);
    const initializing = cache.initialize();
    await started.promise;
    cache.clear();
    unblock.release();
    await initializing;
    await cache.flush();
    expect(cache.size).toBe(0);
    expect(storage.set).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledTimes(1);
  });

  it('recovers after a failed in-flight write when a new mutation is queued', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    const started = gate();
    const unblock = gate();
    storage.set.mockImplementationOnce(async () => {
      started.release();
      await unblock.promise;
      throw new Error('storage unavailable');
    });
    cache.set(url, result);
    const flushing = cache.flush();
    await started.promise;
    const b = 'https://b.example/';
    cache.set(b, { ...result, url: b });
    unblock.release();
    await flushing;
    expect(storage.set).toHaveBeenCalledTimes(2);
    expect(storage.data[SESSION_CACHE_KEY]).toEqual(cache.snapshot());
  });

  it('does not retry indefinitely after failure and recovers on a later change', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    storage.set.mockRejectedValueOnce(new Error('storage unavailable'));
    cache.set(url, result);
    await cache.flush();
    await cache.flush();
    expect(storage.set).toHaveBeenCalledTimes(1);
    expect(cache.get(url)).toEqual(result);
    await cache.flush();
    expect(storage.set).toHaveBeenCalledTimes(2);
    expect(storage.data[SESSION_CACHE_KEY]).toEqual(cache.snapshot());
  });

  it('retains absolute expiry and LRU order after coalescing and restart', async () => {
    const storage = storageMock();
    let now = 1000;
    const cache = new SessionCache(storage, 100, 2, () => now);
    await cache.initialize();
    const b = 'https://b.example/';
    const c = 'https://c.example/';
    cache.set(url, result);
    cache.set(b, { ...result, url: b });
    now = 1050;
    expect(cache.get(url)).toEqual(result);
    cache.set(c, { ...result, url: c });
    await cache.flush();
    expect(storage.set).toHaveBeenCalledTimes(1);
    const restored = new SessionCache(storage, 100, 2, () => now);
    await restored.initialize();
    expect(restored.snapshot().map((entry) => entry.result.url)).toEqual([url, c]);
    now = 1100;
    expect(restored.get(url)).toBeUndefined();
    expect(restored.get(c)).toBeDefined();
  });
});
