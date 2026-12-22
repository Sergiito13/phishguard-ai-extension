import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalysisCache } from '../../lib/analysis/analysisCache';
import { AnalysisCoordinator } from '../../lib/analysis/analysisCoordinator';
import { makeBoundAnalysisMessage, parseBoundAnalysisMessage } from '../../lib/analysis/analysisContext';
import { requestOverPort, serveAnalysisPort, type AnalysisPort } from '../../lib/analysis/analysisPort';
import { planPopupRecovery } from '../../lib/analysis/recoveryActions';
import { SessionCache, SESSION_CACHE_KEY } from '../../lib/analysis/sessionCache';
import { ANALYSIS_TIMEOUT_MS, createAnalysisClient } from '../../lib/api/analysis';
import { AnalysisApiError } from '../../lib/api/analysisContract';
import { BREAKER_KEY, FAILURE_COOLDOWN_MS } from '../../lib/api/breakerSession';
import { toAnalysisErrorReply } from '../../lib/api/errorClassification';
import { HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY } from '../../lib/history/analysisHistory';
import { AnalysisHistoryService } from '../../lib/history/analysisHistoryService';
import { OTHER, URL, deferred, response } from './helpers';

vi.mock('wxt/browser', () => ({ browser: {} }));

const epoch = Date.UTC(2026, 0, 1);
const clock = () => Date.now() - epoch;
const fetcher = vi.fn<typeof fetch>();

function event<T extends unknown[]>() {
  const listeners = new Set<(...args: T) => void>();
  return {
    addListener: (listener: (...args: T) => void) => { listeners.add(listener); },
    removeListener: (listener: (...args: T) => void) => { listeners.delete(listener); },
    emit: (...args: T) => { for (const listener of [...listeners]) listener(...args); },
    get size() { return listeners.size; },
  };
}

// A synchronous, in-process port pair. No browser APIs or external connections.
function pair() {
  const a = { onMessage: event<[unknown]>(), onDisconnect: event<[]>() };
  const b = { onMessage: event<[unknown]>(), onDisconnect: event<[]>() };
  let closed = false;
  function disconnect() {
    if (closed) return;
    closed = true;
    a.onDisconnect.emit();
    b.onDisconnect.emit();
  }
  const client = {
    ...a, disconnect,
    postMessage: (value: unknown) => {
      if (closed) throw new Error('closed');
      b.onMessage.emit(value);
    },
  };
  const server = {
    ...b, disconnect,
    postMessage: (value: unknown) => {
      if (closed) throw new Error('closed');
      a.onMessage.emit(value);
    },
  };
  return { client, server } satisfies { client: AnalysisPort; server: AnalysisPort };
}

function openPopup(service: AnalysisCoordinator, url = URL, forceRefresh = false) {
  const ports = pair();
  const controller = new AbortController();
  serveAnalysisPort(ports.server, async (value, signal) => {
    const request = parseBoundAnalysisMessage(value);
    if (!request) return { ok: false, translationKey: 'errors.invalidUrl' };
    try {
      const { result, source } = await service.analyze(request.origin, {
        signal, forceRefresh: request.forceRefresh,
      });
      return { ok: true, result, source };
    } catch (error) {
      return toAnalysisErrorReply(error);
    }
  });
  const message = makeBoundAnalysisMessage(1, url, forceRefresh);
  if (!message) throw new Error('Invalid fixture URL');
  const reply = requestOverPort(ports.client, message, controller.signal);
  function released() {
    for (const port of [ports.client, ports.server]) {
      expect(port.onMessage.size).toBe(0);
      expect(port.onDisconnect.size).toBe(0);
    }
  }
  return { ...ports, controller, reply, released };
}

async function popup(service: AnalysisCoordinator, url = URL, forceRefresh = false) {
  const p = openPopup(service, url, forceRefresh);
  const reply = await p.reply;
  p.released();
  return reply;
}

async function guidance(service: AnalysisCoordinator, url = URL, forceRefresh = false) {
  const reply = await popup(service, url, forceRefresh);
  if (reply.ok) throw new Error('Expected failure reply');
  return planPopupRecovery(new AnalysisApiError(reply.translationKey, reply.interpolation));
}

function fixture() {
  const sessionData: Record<string, unknown> = {};
  const localData: Record<string, unknown> = { [HISTORY_ENABLED_KEY]: true };
  const session = {
    get: vi.fn(async (key: string) => Object.hasOwn(sessionData, key) ? { [key]: structuredClone(sessionData[key]) } : {}),
    set: vi.fn(async (items: Record<string, unknown>) => { Object.assign(sessionData, structuredClone(items)); }),
    remove: vi.fn(async (key: string) => { delete sessionData[key]; }),
  };
  const local = {
    get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.map((key) => [key, structuredClone(localData[key])]))),
    set: vi.fn(async (items: Record<string, unknown>) => { Object.assign(localData, structuredClone(items)); }),
  };
  async function start() {
    const cache = new SessionCache(session);
    await cache.initialize();
    const history = new AnalysisHistoryService(local);
    const service = new AnalysisCoordinator(cache, createAnalysisClient(clock, Date.now, session), history);
    return { cache, history, service };
  }
  return { session, local, sessionData, localData, start };
}

function clean(service: AnalysisCoordinator) {
  expect(service.pendingCount).toBe(0);
  expect(service.pendingConsumerCount).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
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

describe('RES-009 resilience flow integration', () => {
  it('restores cache and cooldown together, then records only the successful probe', async () => {
    const f = fixture();
    const first = await f.start();
    expect(await popup(first.service)).toMatchObject({ ok: true, source: 'network' });
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await guidance(first.service, OTHER)).toMatchObject({ translationKey: 'recovery.modelUnavailable' });
    await first.cache.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.sessionData[BREAKER_KEY]).toBeDefined();
    expect(f.sessionData[SESSION_CACHE_KEY]).toBeDefined();
    expect((await first.history.readSnapshot()).entries).toHaveLength(1);
    clean(first.service);
    await vi.advanceTimersByTimeAsync(10_000);
    const next = await f.start();
    expect(await popup(next.service)).toMatchObject({ ok: true, source: 'cache' });
    expect(await guidance(next.service, OTHER)).toMatchObject({ translationKey: 'recovery.cooldown' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5_000);
    fetcher.mockResolvedValueOnce(response(OTHER));
    expect(await popup(next.service, OTHER)).toMatchObject({ ok: true, source: 'network' });
    await next.cache.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.sessionData[BREAKER_KEY]).toBeUndefined();
    expect((await next.history.readSnapshot()).entries).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledTimes(3);
    clean(next.service);
  });

  it('keeps a private in-memory flow separate from regular persistence and cooldown', async () => {
    const f = fixture();
    const regular = await f.start();
    fetcher.mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect(await guidance(regular.service)).toMatchObject({ translationKey: 'recovery.rateLimited' });
    await regular.cache.flush();
    await vi.advanceTimersByTimeAsync(0);
    const before = structuredClone(f.sessionData);
    const localWrites = f.local.set.mock.calls.length;
    const sessionWrites = f.session.set.mock.calls.length;
    const isolated = new AnalysisCoordinator(new AnalysisCache(), createAnalysisClient(clock));
    expect(await popup(isolated)).toMatchObject({ ok: true, source: 'network' });
    expect(await popup(isolated)).toMatchObject({ ok: true, source: 'cache' });
    expect(await guidance(regular.service)).toMatchObject({ translationKey: 'recovery.cooldown' });
    expect(f.sessionData).toEqual(before);
    expect(f.local.set).toHaveBeenCalledTimes(localWrites);
    expect(f.session.set).toHaveBeenCalledTimes(sessionWrites);
    expect(f.localData[HISTORY_ENTRIES_KEY]).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
    clean(regular.service);
    clean(isolated);
  });

  it('fails closed on a consent read error and records a later explicit refresh once', async () => {
    const f = fixture();
    const regular = await f.start();
    f.local.get.mockRejectedValueOnce(new Error('consent unavailable'));
    expect(await popup(regular.service)).toMatchObject({ ok: true, source: 'network' });
    expect(f.local.set).not.toHaveBeenCalled();
    expect(await popup(regular.service)).toMatchObject({ ok: true, source: 'cache' });
    expect(f.local.set).not.toHaveBeenCalled();
    expect(await popup(regular.service, URL, true)).toMatchObject({ ok: true, source: 'network' });
    expect((await regular.history.readSnapshot()).entries).toHaveLength(1);
    expect(f.local.set).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await regular.cache.flush();
    await vi.advanceTimersByTimeAsync(0);
    clean(regular.service);
  });

  it('disconnects the popup while a shared background flight times out and recovers', async () => {
    const f = fixture();
    const regular = await f.start();
    const work = deferred<Response>();
    const started = deferred<AbortSignal>();
    fetcher.mockImplementationOnce((_input, init) => {
      started.resolve(init?.signal as AbortSignal);
      return work.promise;
    });
    const p = openPopup(regular.service);
    const disconnected = expect(p.reply).rejects.toMatchObject({ translationKey: 'errors.connection' });
    const signal = await started.promise;
    const background = regular.service.analyze(URL);
    const timedOut = expect(background).rejects.toMatchObject({ translationKey: 'errors.timeout' });
    p.client.disconnect();
    await disconnected;
    p.released();
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(ANALYSIS_TIMEOUT_MS);
    await timedOut;
    expect(signal.aborted).toBe(true);
    work.resolve(response());
    await vi.advanceTimersByTimeAsync(0);
    expect(regular.cache.size).toBe(0);
    expect((await regular.history.readSnapshot()).entries).toEqual([]);
    expect(await popup(regular.service, URL, true)).toMatchObject({ ok: true, source: 'network' });
    expect((await regular.history.readSnapshot()).entries).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await regular.cache.flush();
    await vi.advanceTimersByTimeAsync(0);
    clean(regular.service);
  });

  it('clears consent generation during a recovery probe without replaying history', async () => {
    const f = fixture();
    const regular = await f.start();
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await guidance(regular.service)).toMatchObject({ translationKey: 'recovery.modelUnavailable' });
    await vi.advanceTimersByTimeAsync(FAILURE_COOLDOWN_MS);
    const work = deferred<Response>();
    const started = deferred<void>();
    fetcher.mockImplementationOnce(() => {
      started.resolve(undefined);
      return work.promise;
    });
    const p = openPopup(regular.service);
    await started.promise;
    await regular.history.clear();
    work.resolve(response());
    expect(await p.reply).toMatchObject({ ok: true, source: 'network' });
    p.released();
    expect((await regular.history.readSnapshot()).entries).toEqual([]);
    expect(await popup(regular.service)).toMatchObject({ ok: true, source: 'cache' });
    expect((await regular.history.readSnapshot()).entries).toEqual([]);
    expect(await popup(regular.service, URL, true)).toMatchObject({ ok: true, source: 'network' });
    expect((await regular.history.readSnapshot()).entries).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(3);
    await regular.cache.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.sessionData[BREAKER_KEY]).toBeUndefined();
    clean(regular.service);
  });
});
