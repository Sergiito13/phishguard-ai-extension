import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { SessionCache, SESSION_CACHE_KEY } from '../analysis/sessionCache';
import { AnalysisHistoryService } from '../history/analysisHistoryService';
import { HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY } from '../history/analysisHistory';
import { STORAGE_DEADLINE_MS, StorageDeadline } from './storageDeadline';

vi.mock('wxt/browser', () => ({ browser: {} }));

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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function storageMock() {
  const data: Record<string, unknown> = { [HISTORY_ENABLED_KEY]: true };
  return {
    data,
    get: vi.fn(async () => ({ ...data })),
    set: vi.fn(async (values: Record<string, unknown>) => {
      Object.assign(data, values);
    }),
    remove: vi.fn(async (key: string) => {
      delete data[key];
    }),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('storage resilience', () => {
  it('keeps a native write fenced after timeout and releases it after late rejection', async () => {
    vi.useFakeTimers();
    const gate = new StorageDeadline();
    const late = deferred<void>();
    const first = expect(gate.run(() => late.promise)).rejects.toMatchObject({ reason: 'timeout' });
    await vi.advanceTimersByTimeAsync(STORAGE_DEADLINE_MS);
    await first;
    const next = vi.fn(async () => 1);
    await expect(gate.run(next)).rejects.toMatchObject({ reason: 'pending' });
    expect(next).not.toHaveBeenCalled();
    late.reject(new Error('late failure'));
    await vi.advanceTimersByTimeAsync(0);
    expect(await gate.run(next)).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not restore a late session read and continues in memory', async () => {
    vi.useFakeTimers();
    const storage = storageMock();
    const late = deferred<Record<string, unknown>>();
    storage.get.mockReturnValueOnce(late.promise);
    const cache = new SessionCache(storage, 10_000, 100, () => 1000);
    const initializing = cache.initialize();
    await vi.advanceTimersByTimeAsync(STORAGE_DEADLINE_MS);
    await initializing;
    late.resolve({ [SESSION_CACHE_KEY]: [{ result, expiresAt: 2000 }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(cache.size).toBe(0);
    expect(cache.set(url, result)).toBe(true);
    await cache.flush();
    expect(cache.get(url)).toEqual(result);
    await cache.flush();
  });

  it('bounds flush and reconciles a clear after an older write settles late', async () => {
    vi.useFakeTimers();
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    const late = deferred<void>();
    storage.set.mockImplementationOnce(async (values) => {
      await late.promise;
      Object.assign(storage.data, values);
    });
    cache.set(url, result);
    const flushing = cache.flush();
    await vi.advanceTimersByTimeAsync(STORAGE_DEADLINE_MS);
    await flushing;
    cache.clear();
    await cache.flush();
    expect(cache.size).toBe(0);
    expect(storage.set).toHaveBeenCalledTimes(1);
    late.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);
    await cache.flush();
    expect(storage.data[SESSION_CACHE_KEY]).toBeUndefined();
    expect(storage.remove).toHaveBeenCalledTimes(2);
  });

  it('keeps session results usable on quota errors and recovers on a later mutation', async () => {
    const storage = storageMock();
    const cache = new SessionCache(storage);
    await cache.initialize();
    storage.set.mockRejectedValueOnce(new DOMException('Quota exceeded', 'QuotaExceededError'));
    cache.set(url, result);
    await cache.flush();
    expect(storage.set).toHaveBeenCalledTimes(1);
    expect(cache.get(url)).toEqual(result);
    await cache.flush();
    expect(storage.set).toHaveBeenCalledTimes(2);
    expect(storage.data[SESSION_CACHE_KEY]).toEqual(cache.snapshot());
  });

  it('fails closed on a hung consent read and does not issue duplicate reads', async () => {
    vi.useFakeTimers();
    const storage = storageMock();
    const late = deferred<Record<string, unknown>>();
    storage.get.mockReturnValueOnce(late.promise);
    const history = new AnalysisHistoryService(storage);
    const ticket = history.begin();
    await vi.advanceTimersByTimeAsync(STORAGE_DEADLINE_MS);
    expect(await ticket).toBeUndefined();
    expect(await history.begin()).toBeUndefined();
    expect(storage.get).toHaveBeenCalledTimes(1);
    late.resolve(storage.data);
    await vi.advanceTimersByTimeAsync(0);
    expect(await history.begin()).toBeDefined();
  });

  it('does not acknowledge clear or overlap writes after a history write times out', async () => {
    vi.useFakeTimers();
    const storage = storageMock();
    const history = new AnalysisHistoryService(storage);
    const ticket = await history.begin();
    const late = deferred<void>();
    storage.set.mockImplementationOnce(async (values) => {
      await late.promise;
      Object.assign(storage.data, values);
    });
    const recording = expect(history.record(result, ticket)).rejects.toMatchObject({
      reason: 'timeout',
    });
    await vi.advanceTimersByTimeAsync(STORAGE_DEADLINE_MS);
    await recording;
    await expect(history.clear()).rejects.toMatchObject({ reason: 'pending' });
    expect(await history.begin()).toBeUndefined();
    expect(storage.set).toHaveBeenCalledTimes(1);
    late.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);
    await history.clear();
    expect(storage.data[HISTORY_ENTRIES_KEY]).toEqual([]);
  });

  it('suspends recording after failed consent revocation until explicit successful enable', async () => {
    const storage = storageMock();
    const history = new AnalysisHistoryService(storage);
    const old = await history.begin();
    storage.set.mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(history.setEnabled(false)).rejects.toThrow('storage unavailable');
    expect(await history.begin()).toBeUndefined();
    await history.record(result, old);
    expect(storage.data[HISTORY_ENTRIES_KEY]).toBeUndefined();
    await history.setEnabled(true);
    await history.record(result, await history.begin());
    expect(storage.data[HISTORY_ENTRIES_KEY]).toHaveLength(1);
  });

  it('rejects a hung history snapshot rather than publishing an empty history', async () => {
    vi.useFakeTimers();
    const storage = storageMock();
    const late = deferred<Record<string, unknown>>();
    storage.get.mockReturnValueOnce(late.promise);
    const history = new AnalysisHistoryService(storage);
    const read = expect(history.readSnapshot()).rejects.toMatchObject({ reason: 'timeout' });
    await vi.advanceTimersByTimeAsync(STORAGE_DEADLINE_MS);
    await read;
    late.resolve(storage.data);
    await vi.advanceTimersByTimeAsync(0);
    expect(await history.readSnapshot()).toEqual({ enabled: true, entries: [] });
  });
});
