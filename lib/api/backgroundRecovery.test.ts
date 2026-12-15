import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AnalysisCoordinator } from '../analysis/analysisCoordinator';
import { createAnalysisClient } from './analysis';
import { BREAKER_KEY as key } from './breakerSession';

const url = 'https://example.test/';
const epoch = Date.UTC(2026, 0, 1);
const open = { version: 1, at: epoch, failures: 3, delay: 15000 };
const success = () =>
  Response.json({
    url,
    prediction: 'not_flagged',
    phishing_score: 0,
    threshold: 0.5,
    calibrated: false,
    model_version: 'fixture',
    features_analyzed: 1,
  });
const network = vi.fn<typeof fetch>();
const cooldown = { translationKey: 'errors.cooldown' };
function fixture(initial?: unknown) {
  const data: Record<string, unknown> = initial === undefined ? {} : { [key]: initial };
  const storage = {
    get: vi.fn(async () => ({ ...data })),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(data, items);
    }),
    remove: vi.fn(async (name: string) => {
      delete data[name];
    }),
  };
  return { storage, data, start: () => createAnalysisClient(undefined, undefined, storage) };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(epoch);
  vi.stubGlobal(
    'fetch',
    network.mockReset().mockImplementation(async () => success()),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('restores only residual Retry-After, without sharing the private client or writing healthy traffic', async () => {
  const { start, data, storage } = fixture();
  network.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { 'Retry-After': '999' } }),
  );
  await expect(start()(url)).rejects.toMatchObject({ translationKey: 'errors.http' });
  expect(data).toEqual({ [key]: { ...open, delay: 300000 } });
  await vi.advanceTimersByTimeAsync(299999);
  const restart = start();
  await expect(restart(url)).rejects.toMatchObject(cooldown);
  await createAnalysisClient()(url);
  expect(storage.remove).not.toHaveBeenCalled();
  vi.setSystemTime(epoch + 999999);
  await expect(restart(url)).rejects.toMatchObject(cooldown);
  await vi.advanceTimersByTimeAsync(1);
  await restart(url);
  await restart(url);
  expect(data).toEqual({});
  expect(storage.set).toHaveBeenCalledTimes(1);
  expect(storage.remove).toHaveBeenCalledTimes(1);
});

it('keeps the transient threshold across workers and never stores a probe lease', async () => {
  const { start, data, storage } = fixture();
  network.mockImplementation(async () => new Response(null, { status: 500 }));
  for (let i = 1; i <= 3; i++) {
    await expect(start()(url)).rejects.toMatchObject({ translationKey: 'errors.http' });
    expect(data[key]).toEqual({ ...open, failures: i, delay: i === 3 ? 15000 : 0 });
  }
  await vi.advanceTimersByTimeAsync(15000);
  const controller = new AbortController();
  network.mockImplementation(() => new Promise(() => {}));
  const pending = start()(url, controller.signal);
  await vi.advanceTimersByTimeAsync(0);
  expect(network).toHaveBeenCalledTimes(4);
  expect(storage.set).toHaveBeenCalledTimes(3);
  const restart = start();
  network.mockResolvedValueOnce(success());
  const probe = restart(url);
  await expect(restart(url)).rejects.toMatchObject(cooldown);
  await probe;
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(data).toEqual({});
  expect(network).toHaveBeenCalledTimes(5);
});

it('shares a cold read, cancels promptly and ignores a late OPEN after timeout', async () => {
  const { storage, start } = fixture();
  let finish!: () => void;
  storage.get.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ [key]: open });
      }),
  );
  const client = start();
  const controller = new AbortController();
  const cancelled = client(url, controller.signal);
  const coordinator = new AnalysisCoordinator(undefined, client);
  const a = coordinator.analyze(url);
  const b = coordinator.analyze(url);
  controller.abort();
  await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  await vi.advanceTimersByTimeAsync(999);
  expect(network).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect((await a).source).toBe('network');
  expect((await b).source).toBe('shared');
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect((await coordinator.analyze(url)).source).toBe('cache');
  await client(url);
  expect(network).toHaveBeenCalledTimes(2);
  expect(storage.get).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('gates concurrent cold requests on a single valid snapshot', async () => {
  const { start, storage } = fixture(open);
  const client = start();
  await Promise.all(
    [client(url), client(url)].map((p) => expect(p).rejects.toMatchObject(cooldown)),
  );
  expect(storage.get).toHaveBeenCalledTimes(1);
  expect(network).not.toHaveBeenCalled();
});

it('fences a hung write and coalesces later transitions into one trailing removal', async () => {
  const { storage, start, data } = fixture();
  let finish!: () => void;
  storage.set.mockImplementationOnce(
    (items) =>
      new Promise((resolve) => {
        finish = () => {
          Object.assign(data, items);
          resolve();
        };
      }),
  );
  const client = start();
  network.mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error());
  for (let i = 0; i < 2; i++)
    await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.connection' });
  await vi.advanceTimersByTimeAsync(1000);
  await client(url);
  expect(storage.set).toHaveBeenCalledTimes(1);
  expect(storage.remove).not.toHaveBeenCalled();
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(storage.remove).toHaveBeenCalledTimes(1);
  expect(data).toEqual({});
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['absent', 'throw', 'reject'])('protects in memory on %s storage', async (mode) => {
  const { storage, start } = fixture();
  const fail = (): never => {
    throw Error('denied');
  };
  storage.get.mockImplementation(mode === 'throw' ? fail : async () => fail());
  storage.set.mockRejectedValue(Error('quota'));
  const client = mode === 'absent' ? createAnalysisClient() : start();
  network.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.modelUnavailable' });
  await expect(client(url)).rejects.toMatchObject(cooldown);
  await vi.advanceTimersByTimeAsync(15000);
  await client(url);
  expect(network).toHaveBeenCalledTimes(2);
  expect(storage.set.mock.calls.length).toBeLessThanOrEqual(1);
});

it.each(
  [
    null,
    [],
    { ...open, version: 2 },
    { ...open, at: epoch + 1 },
    { ...open, delay: 300001 },
    { ...open, delay: 14999 },
    { ...open, delay: NaN },
    { ...open, failures: 1.5 },
    { ...open, failures: 2 },
    { ...open, extra: true },
    { ...open, probing: true },
    { ...open, at: epoch - 315000 },
  ].map((value) => ({ value })),
)('discards invalid or expired state #$value', async ({ value }) => {
  const { start, storage } = fixture(value);
  const client = start();
  await vi.advanceTimersByTimeAsync(0);
  expect(network).not.toHaveBeenCalled();
  expect(storage.remove).toHaveBeenCalledWith(key);
  await Promise.all([client(url), client(url)]);
  expect(network).toHaveBeenCalledTimes(2);
});

it('orders a fresh OPEN after a late cleanup of corrupt data', async () => {
  const { start, storage, data } = fixture({ ...open, version: 0 });
  let finish!: () => void;
  storage.remove.mockImplementationOnce(
    (name) =>
      new Promise((resolve) => {
        finish = () => {
          delete data[name];
          resolve();
        };
      }),
  );
  const client = start();
  await vi.advanceTimersByTimeAsync(1000);
  network.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(client(url)).rejects.toMatchObject({ translationKey: 'errors.modelUnavailable' });
  expect(storage.set).not.toHaveBeenCalled();
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(data[key]).toEqual({ ...open, at: epoch + 1000 });
  await expect(start()(url)).rejects.toMatchObject(cooldown);
});

it('bounds a recovered probe by the HTTP deadline and persists reopening without replay', async () => {
  const { start, data } = fixture({ ...open, at: epoch - 15000 });
  network.mockImplementation(() => new Promise(() => {}));
  const result = expect(start()(url)).rejects.toMatchObject({ translationKey: 'errors.timeout' });
  await vi.advanceTimersByTimeAsync(15000);
  await result;
  expect(data[key]).toEqual({ ...open, at: epoch + 15000 });
  await expect(start()(url)).rejects.toMatchObject(cooldown);
  await vi.advanceTimersByTimeAsync(300000);
  expect(network).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
