import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnalysisClient, FAILURE_COOLDOWN_MS } from './analysis';

const url = 'https://example.test/';
const httpError = (status: number) => new Response(null, { status });
const valid = () =>
  Response.json({
    url,
    prediction: 'not_flagged',
    phishing_score: 0.1,
    threshold: 0.5,
    calibrated: false,
    model_version: 'fixture',
    features_analyzed: 1,
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RES-006 circuit breaker integration', () => {
  it.each([400, 401, 403, 404, 408, 422])('does not count HTTP %s in CLOSED', async (status) => {
    const fetcher = vi.fn(async () => httpError(status));
    vi.stubGlobal('fetch', fetcher);
    const client = createAnalysisClient();
    const translationKey = status === 422 ? 'errors.invalidUrl' : 'errors.http';
    for (let i = 0; i < 4; i++) {
      await expect(client(url)).rejects.toMatchObject({ translationKey });
    }
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('preserves the transient count across unrelated non-transient errors', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(httpError(403))
      .mockResolvedValueOnce(Response.json({ prediction: 'invalid' }))
      .mockResolvedValueOnce(httpError(500))
      .mockResolvedValueOnce(httpError(502));
    vi.stubGlobal('fetch', fetcher);
    const client = createAnalysisClient();
    for (const translationKey of [
      'errors.connection',
      'errors.http',
      'errors.unknownPrediction',
      'errors.http',
      'errors.http',
    ]) {
      await expect(client(url)).rejects.toMatchObject({ translationKey });
    }
    await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.cooldown' });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it.each([401, 403, 404])('does not mark a failed HTTP %s probe healthy', async (status) => {
    let now = 0;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(httpError(503))
      .mockResolvedValueOnce(httpError(status))
      .mockImplementation(async () => valid());
    vi.stubGlobal('fetch', fetcher);
    const client = createAnalysisClient(() => now);
    await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.modelUnavailable' });
    now += FAILURE_COOLDOWN_MS;
    await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.http' });
    await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.cooldown' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    now += FAILURE_COOLDOWN_MS;
    expect(await client(url)).toMatchObject({ prediction: 'not_flagged' });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('releases a cancelled probe without opening again or issuing a retry', async () => {
    let now = 0;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(httpError(429))
      .mockImplementationOnce(() => new Promise<Response>(() => undefined))
      .mockImplementation(async () => valid());
    vi.stubGlobal('fetch', fetcher);
    const client = createAnalysisClient(() => now);
    await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.http' });
    now += FAILURE_COOLDOWN_MS;
    const controller = new AbortController();
    const probe = client(url, controller.signal);
    controller.abort();
    await expect(probe).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await client(url)).toMatchObject({ prediction: 'not_flagged' });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
