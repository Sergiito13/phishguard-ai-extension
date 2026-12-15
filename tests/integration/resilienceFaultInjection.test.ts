import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalysisCache } from '../../lib/analysis/analysisCache';
import { AnalysisCoordinator } from '../../lib/analysis/analysisCoordinator';
import { planPopupRecovery } from '../../lib/analysis/recoveryActions';
import { parseAnalysisReply } from '../../lib/analysis/analysisReply';
import { ANALYSIS_TIMEOUT_MS, createAnalysisClient } from '../../lib/api/analysis';
import { AnalysisApiError } from '../../lib/api/analysisContract';
import { BREAKER_KEY, FAILURE_COOLDOWN_MS } from '../../lib/api/breakerSession';
import { toAnalysisErrorReply } from '../../lib/api/errorClassification';
import { OTHER, URL, deferred, response } from './helpers';

const epoch = Date.UTC(2026, 0, 1);
const clock = () => Date.now() - epoch;
const fetcher = vi.fn<typeof fetch>();

function storageFixture() {
  const data: Record<string, unknown> = {};
  const storage = {
    get: vi.fn(async (key: string): Promise<Record<string, unknown>> =>
      Object.hasOwn(data, key) ? { [key]: data[key] } : {},
    ),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(data, structuredClone(items));
    }),
    remove: vi.fn(async (key: string) => {
      delete data[key];
    }),
  };
  return { data, storage, start: () => createAnalysisClient(clock, Date.now, storage) };
}

function coordinator(analyzer = createAnalysisClient(clock)) {
  const cache = new AnalysisCache();
  const history = { begin: vi.fn(async () => 1), record: vi.fn(async () => undefined) };
  const service = new AnalysisCoordinator(cache, analyzer, history);
  return { cache, history, service };
}

function clean(service: AnalysisCoordinator) {
  expect(service.pendingCount).toBe(0);
  expect(service.pendingConsumerCount).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
}

async function guidance(work: Promise<unknown>) {
  const error: unknown = await work.then(
    () => {
      throw new Error('Expected the analysis to fail');
    },
    (reason: unknown) => reason,
  );
  const wire = toAnalysisErrorReply(error);
  const decoded = parseAnalysisReply(wire, new globalThis.URL(URL).origin);
  if (!decoded || decoded.ok) throw new Error('Expected a valid failure reply');
  return planPopupRecovery(new AnalysisApiError(decoded.translationKey, decoded.interpolation));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(epoch);
  vi.stubGlobal('fetch', fetcher.mockReset().mockImplementation(async () => response()));
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('RES-008 deterministic fault injection', () => {
  it.each([
    [401, 'recovery.authorization', false],
    [403, 'recovery.authorization', false],
    [422, 'errors.invalidUrl', false],
    [429, 'recovery.rateLimited', true],
    [500, 'recovery.server', true],
    [503, 'recovery.modelUnavailable', true],
  ] as const)('shares HTTP %i failure, without publishing a classification', async (status, key, retryable) => {
    const { cache, history, service } = coordinator();
    fetcher.mockResolvedValueOnce(new Response(null, { status }));
    const a = guidance(service.analyze(URL));
    const b = guidance(service.analyze(URL, { forceRefresh: true }));
    const expected = { status: 'error', translationKey: key, retryable };
    expect(await a).toMatchObject(expected);
    expect(await b).toMatchObject(expected);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.size).toBe(0);
    expect(history.record).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(FAILURE_COOLDOWN_MS * 2);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await service.analyze(URL)).source).toBe('network');
    expect(history.record).toHaveBeenCalledTimes(1);
    expect((await service.analyze(URL)).source).toBe('cache');
    expect(fetcher).toHaveBeenCalledTimes(2);
    clean(service);
  });

  it.each([
    () => new Response('{', { status: 200 }),
    () => response(OTHER),
    () => Response.json({ url: URL, prediction: 'unknown' }),
  ])('does not cache or record malformed success responses %#', async (fault) => {
    const { cache, history, service } = coordinator();
    fetcher.mockImplementationOnce(async () => fault());
    expect(await guidance(service.analyze(URL))).toEqual({
      status: 'error',
      translationKey: 'recovery.invalidResponse',
      retryable: false,
    });
    expect(cache.size).toBe(0);
    expect(history.record).not.toHaveBeenCalled();
    expect((await service.analyze(URL)).source).toBe('network');
    expect(history.record).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    clean(service);
  });

  it('combines unavailable storage, a timed-out shared flight and late success', async () => {
    const { storage, data, start } = storageFixture();
    storage.get.mockRejectedValueOnce(new Error('storage unavailable'));
    storage.set.mockRejectedValueOnce(new Error('storage write unavailable'));
    const { cache, history, service } = coordinator(start());
    const work = deferred<Response>();
    const started = deferred<AbortSignal>();
    fetcher.mockImplementationOnce((_input, init) => {
      started.resolve(init?.signal as AbortSignal);
      return work.promise;
    });
    const controller = new AbortController();
    const a = expect(service.analyze(URL, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    const b = guidance(service.analyze(URL));
    const signal = await started.promise;
    controller.abort();
    await a;
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(ANALYSIS_TIMEOUT_MS);
    expect(await b).toMatchObject({ translationKey: 'errors.timeout', retryable: true });
    expect(signal.aborted).toBe(true);
    work.resolve(response());
    await vi.advanceTimersByTimeAsync(0);
    expect(cache.size).toBe(0);
    expect(history.record).not.toHaveBeenCalled();
    expect(data[BREAKER_KEY]).toBeUndefined();
    expect(storage.set).toHaveBeenCalledTimes(1);
    expect((await service.analyze(URL)).source).toBe('network');
    await vi.advanceTimersByTimeAsync(0);
    expect(history.record).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    clean(service);
  });

  it('preserves a newer rate-limit transition despite an older successful flight', async () => {
    const { data, start } = storageFixture();
    const { service, cache, history } = coordinator(start());
    const late = deferred<Response>();
    const started = deferred<void>();
    fetcher.mockImplementationOnce(() => {
      started.resolve(undefined);
      return late.promise;
    });
    const older = service.analyze(URL);
    await started.promise;
    fetcher.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '60' } }),
    );
    expect(await guidance(service.analyze(OTHER))).toMatchObject({
      translationKey: 'recovery.rateLimited',
    });
    late.resolve(response());
    await older;
    await vi.advanceTimersByTimeAsync(0);
    expect(data[BREAKER_KEY]).toEqual({ version: 1, at: epoch, failures: 3, delay: 60000 });
    expect(cache.size).toBe(1);
    expect(history.record).toHaveBeenCalledTimes(1);
    expect((await service.analyze(URL)).source).toBe('cache');
    const restarted = coordinator(start());
    await vi.advanceTimersByTimeAsync(59999);
    expect(await guidance(restarted.service.analyze(OTHER))).toMatchObject({
      translationKey: 'recovery.cooldown',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    fetcher.mockResolvedValueOnce(response(OTHER));
    expect((await restarted.service.analyze(OTHER)).source).toBe('network');
    await vi.advanceTimersByTimeAsync(0);
    expect(data[BREAKER_KEY]).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(3);
    clean(service);
    clean(restarted.service);
  });

  it('does not let an abandoned flight overwrite its replacement or duplicate history', async () => {
    const { cache, history, service } = coordinator();
    const late = deferred<Response>();
    const started = deferred<AbortSignal>();
    fetcher.mockImplementationOnce((_input, init) => {
      started.resolve(init?.signal as AbortSignal);
      return late.promise;
    });
    const a = new AbortController();
    const b = new AbortController();
    const first = expect(service.analyze(URL, { signal: a.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    const second = expect(service.analyze(URL, { signal: b.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    const signal = await started.promise;
    a.abort();
    expect(signal.aborted).toBe(false);
    b.abort();
    await Promise.all([first, second]);
    expect(signal.aborted).toBe(true);
    expect(cache.size).toBe(0);
    expect(history.record).not.toHaveBeenCalled();
    expect((await service.analyze(URL, { forceRefresh: true })).source).toBe('network');
    late.resolve(Response.json({ url: URL, prediction: 'potential_phishing' }));
    await vi.advanceTimersByTimeAsync(0);
    expect((await service.analyze(URL)).result.prediction).toBe('not_flagged');
    expect(history.record).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    clean(service);
  });
});
