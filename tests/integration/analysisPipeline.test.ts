import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnalysisCache } from '../../lib/analysis/analysisCache';
import { AnalysisCoordinator } from '../../lib/analysis/analysisCoordinator';
import { SessionCache } from '../../lib/analysis/sessionCache';
import { API_BASE_URL, createAnalysisClient } from '../../lib/api/analysis';
import type { AnalysisResponse } from '../../types/analysis';

const URL = 'https://example.com/';
function classification(url = URL): AnalysisResponse {
  return {
    url,
    prediction: 'not_flagged',
    phishing_score: 0.1,
    threshold: 0.5,
    calibrated: true,
    model_version: 'integration-v1',
    features_analyzed: 20,
  };
}
function response(result = classification()) {
  return new Response(JSON.stringify(result), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
function setup() {
  const fetcher = vi.fn(async () => response());
  vi.stubGlobal('fetch', fetcher);
  const cache = new AnalysisCache();
  const coordinator = new AnalysisCoordinator(cache, createAnalysisClient());
  return { fetcher, cache, coordinator };
}
function sessionStorage() {
  const data: Record<string, unknown> = {};
  return {
    data,
    storage: {
      get: async (key: string) => ({ [key]: data[key] }),
      set: async (items: Record<string, unknown>) => {
        Object.assign(data, items);
      },
      remove: async (key: string) => {
        delete data[key];
      },
    },
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Analysis pipeline integration', () => {
  it('normalizes URLs before sending them to FastAPI', async () => {
    const { coordinator, fetcher } = setup();
    await coordinator.analyze(`${URL}private?token=secret#fragment`);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      `${API_BASE_URL}/analyze`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ url: URL }) }),
    );
  });
  it('processes a valid API classification', async () => {
    const { coordinator, cache } = setup();
    const analysis = await coordinator.analyze(URL);
    expect(analysis.source).toBe('network');
    expect(analysis.result).toEqual(classification());
    expect(cache.size).toBe(1);
  });
  it('reuses cached classifications across URL paths', async () => {
    const { coordinator, fetcher } = setup();
    await coordinator.analyze(`${URL}first`);
    expect((await coordinator.analyze(`${URL}second`)).source).toBe('cache');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('bypasses the cache on forced refresh', async () => {
    const { coordinator, fetcher } = setup();
    await coordinator.analyze(URL);
    expect((await coordinator.analyze(URL, { forceRefresh: true })).source).toBe('network');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('shares one HTTP request across concurrent consumers', async () => {
    const { coordinator, fetcher } = setup();
    const results = await Promise.all([
      coordinator.analyze(URL),
      coordinator.analyze(`${URL}login`),
      coordinator.analyze(`${URL}account`),
    ]);
    expect(results.map((result) => result.source)).toEqual(['network', 'shared', 'shared']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(coordinator.pendingCount).toBe(0);
  });
  it('rejects invalid API responses without caching them', async () => {
    const { coordinator, cache, fetcher } = setup();
    fetcher.mockImplementationOnce(async () =>
      response({ ...classification(), phishing_score: 2 }),
    );
    await expect(coordinator.analyze(URL)).rejects.toThrow('errors.invalidScore');
    expect(cache.size).toBe(0);
    expect(coordinator.pendingCount).toBe(0);
  });
  it('refreshes classifications after cache expiration', async () => {
    let now = 0;
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetcher);
    const coordinator = new AnalysisCoordinator(
      new AnalysisCache(1000, 100, () => now),
      createAnalysisClient(),
    );
    await coordinator.analyze(URL);
    now = 1001;
    expect((await coordinator.analyze(URL)).source).toBe('network');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('restores session classifications across coordinator restarts', async () => {
    const { storage } = sessionStorage();
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetcher);
    const firstCache = new SessionCache(storage);
    await firstCache.initialize();
    await new AnalysisCoordinator(firstCache, createAnalysisClient()).analyze(URL);
    await firstCache.flush();
    const restoredCache = new SessionCache(storage);
    await restoredCache.initialize();
    const restored = await new AnalysisCoordinator(restoredCache, createAnalysisClient()).analyze(
      URL,
    );
    expect(restored.source).toBe('cache');
    expect(restored.result).toEqual(classification());
    expect(fetcher).toHaveBeenCalledTimes(1);
    await restoredCache.flush();
  });
  it('does not persist sensitive URL components', async () => {
    const { data, storage } = sessionStorage();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response()),
    );
    const cache = new SessionCache(storage);
    await cache.initialize();
    await new AnalysisCoordinator(cache, createAnalysisClient()).analyze(
      `${URL}private?password=secret#fragment`,
    );
    await cache.flush();
    const persisted = JSON.stringify(data);
    expect(persisted).toContain(URL);
    expect(persisted).not.toContain('password');
    expect(persisted).not.toContain('secret');
    expect(persisted).not.toContain('fragment');
    expect(persisted).not.toContain('/private');
  });
});
