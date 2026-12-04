import { describe, expect, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { AnalysisCache } from './analysisCache';
import { AnalysisCoordinator } from './analysisCoordinator';

const url = 'https://example.com/';
function result(value = url): AnalysisResponse {
  return {
    url: value,
    prediction: 'not_flagged',
    phishing_score: 0.1,
    threshold: 0.5,
    calibrated: false,
    model_version: 'test',
    features_analyzed: 20,
  };
}
function deferred() {
  let resolve!: (value: AnalysisResponse) => void;
  const promise = new Promise<AnalysisResponse>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('AnalysisCoordinator', () => {
  it('reuses completed results and strips sensitive URL components', async () => {
    const api = vi.fn(async () => result());
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    expect((await coordinator.analyze(`${url}private?token=secret`)).source).toBe('network');
    expect((await coordinator.analyze(`${url}other`)).source).toBe('cache');
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith(url, expect.any(AbortSignal));
  });

  it('shares simultaneous requests, including forced requests', async () => {
    const work = deferred();
    const api = vi.fn(() => work.promise);
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    const first = coordinator.analyze(url);
    const second = coordinator.analyze(`${url}login`, { forceRefresh: true });
    work.resolve(result());
    expect((await first).source).toBe('network');
    expect((await second).source).toBe('shared');
    expect(api).toHaveBeenCalledTimes(1);
    expect(coordinator.pendingCount).toBe(0);
  });

  it('runs different origins independently', async () => {
    const api = vi.fn(async (target: string) => result(target));
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    await Promise.all([coordinator.analyze(url), coordinator.analyze('https://other.example/')]);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('bypasses cache on forced refresh', async () => {
    const api = vi.fn(async () => result());
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    await coordinator.analyze(url);
    expect((await coordinator.analyze(url, { forceRefresh: true })).source).toBe('network');
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('refreshes expired results', async () => {
    let now = 0;
    const api = vi.fn(async () => result());
    const coordinator = new AnalysisCoordinator(new AnalysisCache(100, 10, () => now), api);
    await coordinator.analyze(url);
    now = 100;
    await coordinator.analyze(url);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('does not cache failed requests and permits retry', async () => {
    const api = vi.fn(async () => result()).mockRejectedValueOnce(new Error('offline'));
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    await expect(coordinator.analyze(url)).rejects.toThrow('offline');
    expect(coordinator.pendingCount).toBe(0);
    expect((await coordinator.analyze(url)).source).toBe('network');
  });

  it('rejects mismatched response origins', async () => {
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), async () =>
      result('https://other.example/'),
    );
    await expect(coordinator.analyze(url)).rejects.toThrow('errors.invalidResponse');
  });

  it('rejects unsupported URLs without calling API', async () => {
    const api = vi.fn(async () => result());
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    await expect(coordinator.analyze('file:///test')).rejects.toThrow('errors.unsupportedUrl');
    expect(api).not.toHaveBeenCalled();
  });

  it('cancels one consumer without cancelling another', async () => {
    const work = deferred();
    const controller = new AbortController();
    const api = vi.fn(() => work.promise);
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    const first = coordinator.analyze(url, { signal: controller.signal });
    const second = coordinator.analyze(url);
    const cancelled = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await cancelled;
    work.resolve(result());
    expect((await second).source).toBe('shared');
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('aborts the network signal when the last consumer cancels', async () => {
    const work = deferred();
    const controller = new AbortController();
    const api = vi.fn((target: string, signal: AbortSignal) => {
      void target;
      void signal;
      return work.promise;
    });
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    const first = coordinator.analyze(url, { signal: controller.signal });
    await Promise.resolve();
    const cancelled = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await cancelled;
    expect(api.mock.calls[0]?.[1]?.aborted).toBe(true);
    expect(coordinator.pendingCount).toBe(0);
    work.resolve(result());
  });

  it('does not start a request for an already cancelled consumer', async () => {
    const controller = new AbortController();
    controller.abort();
    const api = vi.fn(async () => result());
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    await expect(coordinator.analyze(url, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(api).not.toHaveBeenCalled();
  });

  it('ignores a late result after invalidation', async () => {
    const work = deferred();
    const api = vi.fn(async () => result()).mockImplementationOnce(() => work.promise);
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    const first = coordinator.analyze(url);
    await Promise.resolve();
    const cancelled = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    coordinator.invalidate(url);
    await cancelled;
    work.resolve(result());
    expect((await coordinator.analyze(url)).source).toBe('network');
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('clears cached results', async () => {
    const api = vi.fn(async () => result());
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), api);
    await coordinator.analyze(url);
    coordinator.clear();
    expect((await coordinator.analyze(url)).source).toBe('network');
  });
});
