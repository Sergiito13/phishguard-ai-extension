import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnalysisCache } from '../../lib/analysis/analysisCache';
import { AnalysisCoordinator } from '../../lib/analysis/analysisCoordinator';
import { SessionCache, SESSION_CACHE_KEY } from '../../lib/analysis/sessionCache';
import {
  ANALYSIS_TIMEOUT_MS,
  FAILURE_COOLDOWN_MS,
  createAnalysisClient,
} from '../../lib/api/analysis';
import { AnalysisHistoryService } from '../../lib/history/analysisHistoryService';
import { HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY } from '../../lib/history/analysisHistory';
import { URL, OTHER, response, pendingFetch } from './helpers';

vi.mock('wxt/browser', () => ({ browser: {} }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Resilience and recovery integration', () => {
  it('recovers after an HTTP timeout without caching the late response', async () => {
    vi.useFakeTimers();
    const { work, started, fetcher } = pendingFetch();
    const cache = new AnalysisCache();
    const coordinator = new AnalysisCoordinator(cache, createAnalysisClient());
    const pending = coordinator.analyze(URL);
    const rejected = expect(pending).rejects.toMatchObject({ translationKey: 'errors.timeout' });
    const signal = await started.promise;
    await vi.advanceTimersByTimeAsync(ANALYSIS_TIMEOUT_MS);
    await rejected;
    expect(signal.aborted).toBe(true);
    expect(cache.size).toBe(0);
    expect(coordinator.pendingCount).toBe(0);
    work.resolve(response());
    await vi.advanceTimersByTimeAsync(0);
    expect(cache.size).toBe(0);
    fetcher.mockImplementationOnce(async () => response());
    expect((await coordinator.analyze(URL)).source).toBe('network');
    expect((await coordinator.analyze(URL)).source).toBe('cache');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('keeps cache hits available during cooldown and recovers through a successful probe', async () => {
    let now = 1000;
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetcher);
    const coordinator = new AnalysisCoordinator(
      new AnalysisCache(),
      createAnalysisClient(() => now),
    );
    await coordinator.analyze(URL);
    for (let attempt = 0; attempt < 3; attempt++) {
      fetcher.mockImplementationOnce(async () => new Response(null, { status: 500 }));
      await expect(coordinator.analyze(OTHER)).rejects.toMatchObject({
        translationKey: 'errors.http',
      });
    }
    await expect(coordinator.analyze(OTHER)).rejects.toMatchObject({
      translationKey: 'errors.cooldown',
    });
    expect((await coordinator.analyze(URL)).source).toBe('cache');
    expect(fetcher).toHaveBeenCalledTimes(4);
    now += FAILURE_COOLDOWN_MS;
    fetcher.mockImplementationOnce(async () => response(OTHER));
    expect((await coordinator.analyze(OTHER)).source).toBe('network');
    expect((await coordinator.analyze(URL, { forceRefresh: true })).source).toBe('network');
    expect(fetcher).toHaveBeenCalledTimes(6);
    expect(coordinator.pendingCount).toBe(0);
  });

  it('uses memory when session storage fails and restores persistence after recovery', async () => {
    const data: Record<string, unknown> = {};
    const storage = {
      get: vi.fn(async (key: string) => ({ [key]: data[key] })),
      set: vi.fn(async (items: Record<string, unknown>) => {
        Object.assign(data, structuredClone(items));
      }),
      remove: vi.fn(async (key: string) => {
        delete data[key];
      }),
    };
    storage.get.mockRejectedValueOnce(new Error('session read failed'));
    storage.set.mockRejectedValueOnce(new Error('session write failed'));
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetcher);
    const cache = new SessionCache(storage);
    await cache.initialize();
    const coordinator = new AnalysisCoordinator(cache, createAnalysisClient());
    expect((await coordinator.analyze(URL)).source).toBe('network');
    await cache.flush();
    expect(data[SESSION_CACHE_KEY]).toBeUndefined();
    expect((await coordinator.analyze(URL)).source).toBe('cache');
    await cache.flush();
    expect(data[SESSION_CACHE_KEY]).toBeDefined();
    const restored = new SessionCache(storage);
    await restored.initialize();
    expect(
      (await new AnalysisCoordinator(restored, createAnalysisClient()).analyze(URL)).source,
    ).toBe('cache');
    await restored.flush();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('preserves classifications after a history write failure and records later analyses', async () => {
    const data: Record<string, unknown> = { [HISTORY_ENABLED_KEY]: true };
    const storage = {
      get: vi.fn(async () => structuredClone(data)),
      set: vi.fn(async (values: Record<string, unknown>) => {
        Object.assign(data, structuredClone(values));
      }),
    };
    storage.set.mockRejectedValueOnce(new Error('history write failed'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetcher);
    const history = new AnalysisHistoryService(storage);
    const coordinator = new AnalysisCoordinator(
      new AnalysisCache(),
      createAnalysisClient(),
      history,
    );
    const first = await coordinator.analyze(URL);
    expect(first.source).toBe('network');
    expect(first.result.prediction).toBe('not_flagged');
    expect(warn).toHaveBeenCalled();
    expect(data[HISTORY_ENTRIES_KEY]).toBeUndefined();
    expect((await coordinator.analyze(URL)).source).toBe('cache');
    expect(storage.set).toHaveBeenCalledTimes(1);
    fetcher.mockImplementationOnce(async () => response(OTHER));
    expect((await coordinator.analyze(OTHER)).source).toBe('network');
    expect(data[HISTORY_ENTRIES_KEY]).toEqual([
      expect.objectContaining({ origin: 'https://other.example' }),
    ]);
    expect(storage.set).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
