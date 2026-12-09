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
