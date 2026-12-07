import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANALYSIS_TIMEOUT_MS, FAILURE_COOLDOWN_MS, createAnalysisClient } from './analysis';

const url = 'https://example.com';
const valid = {
  url: `${url}/`,
  prediction: 'not_flagged',
  phishing_score: 0.1,
  threshold: 0.5,
  calibrated: false,
  model_version: 'test',
  features_analyzed: 10,
};
const response = (value: unknown = valid) => new Response(JSON.stringify(value), { status: 200 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('analysis API resilience', () => {
  it('sends only the origin and returns an allowlisted result', async () => {
    const fetcher = vi.fn<(input: string, init: RequestInit) => Promise<Response>>(async () =>
      response({ ...valid, extra: 'private' }),
    );
    vi.stubGlobal('fetch', fetcher);
    expect(await createAnalysisClient()(`${url}/private?token=secret`)).toEqual(valid);
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1].body))).toEqual({ url: `${url}/` });
  });
  it.each([
    { url: 'https://other.example/' },
    { threshold: 2 },
    { calibrated: 'yes' },
    { model_version: '' },
    { features_analyzed: -1 },
    { features_analyzed: 1.5 },
  ])('rejects invalid metadata %j', async (change) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ ...valid, ...change })),
    );
    await expect(createAnalysisClient()(url)).rejects.toMatchObject({
      translationKey: 'errors.invalidResponse',
    });
  });
  it('rejects invalid scores', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ ...valid, phishing_score: 2 })),
    );
    await expect(createAnalysisClient()(url)).rejects.toMatchObject({
      translationKey: 'errors.invalidScore',
    });
  });
  it('bounds a stalled request', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<(input: string, init: RequestInit) => Promise<Response>>(
      () => new Promise<Response>(() => undefined),
    );
    vi.stubGlobal('fetch', fetcher);
    const assertion = expect(createAnalysisClient()(url)).rejects.toMatchObject({
      translationKey: 'errors.timeout',
    });
    await vi.advanceTimersByTimeAsync(ANALYSIS_TIMEOUT_MS);
    await assertion;
    expect(fetcher.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  });
  it('bounds a stalled response body', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: () => new Promise<unknown>(() => undefined) })),
    );
    const assertion = expect(createAnalysisClient()(url)).rejects.toMatchObject({
      translationKey: 'errors.timeout',
    });
    await vi.advanceTimersByTimeAsync(ANALYSIS_TIMEOUT_MS);
    await assertion;
  });
  it('does not send an already cancelled request', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const controller = new AbortController();
    controller.abort();
    await expect(createAnalysisClient()(url, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('cancels a running request without opening the circuit', async () => {
    const fetcher = vi.fn(() => new Promise<Response>(() => undefined));
    vi.stubGlobal('fetch', fetcher);
    const client = createAnalysisClient();
    for (let i = 0; i < 4; i++) {
      const controller = new AbortController();
      const assertion = expect(client(url, controller.signal)).rejects.toMatchObject({
        name: 'AbortError',
      });
      controller.abort();
      await assertion;
    }
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('opens after three connection failures and recovers after cooldown', async () => {
    let now = 100;
    const fetcher = vi.fn<() => Promise<Response>>().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetcher);
    const client = createAnalysisClient(() => now);
    for (let i = 0; i < 3; i++)
      await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.connection' });
    await expect(client('https://other.example')).rejects.toMatchObject({
      translationKey: 'errors.cooldown',
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    now += FAILURE_COOLDOWN_MS;
    fetcher.mockImplementation(async () => response());
    expect(await client(url)).toEqual(valid);
    expect(await client(url)).toEqual(valid);
  });
  it.each([429, 503])('opens immediately on HTTP %s', async (status) => {
    const fetcher = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal('fetch', fetcher);
    const client = createAnalysisClient();
    await expect(client(url)).rejects.toBeDefined();
    await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.cooldown' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('does not open on HTTP 422', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 422 }));
    vi.stubGlobal('fetch', fetcher);
    const client = createAnalysisClient();
    for (let i = 0; i < 4; i++)
      await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.invalidUrl' });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('allows only one recovery probe and reopens on probe failure', async () => {
    let now = 100;
    const fetcher = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetcher);
    const client = createAnalysisClient(() => now);
    await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.modelUnavailable' });
    now += FAILURE_COOLDOWN_MS;
    let finish: (value: Response) => void = () => undefined;
    fetcher.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const probe = expect(client(url)).rejects.toMatchObject({
      translationKey: 'errors.modelUnavailable',
    });
    await expect(client('https://other.example')).rejects.toMatchObject({
      translationKey: 'errors.cooldown',
    });
    finish(new Response(null, { status: 503 }));
    await probe;
    await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.cooldown' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
