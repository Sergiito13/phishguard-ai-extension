import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnalysisCoordinator } from '../../lib/analysis/analysisCoordinator';
import { AnalysisCache } from '../../lib/analysis/analysisCache';
import { AnalysisLifecycle } from '../../lib/analysis/analysisLifecycle';
import {
  makeBoundAnalysisMessage,
  parseBoundAnalysisMessage,
  matchesNavigation,
} from '../../lib/analysis/analysisContext';
import {
  requestOverPort,
  serveAnalysisPort,
  type AnalysisPort,
} from '../../lib/analysis/analysisPort';
import { createAnalysisClient } from '../../lib/api/analysis';
import { URL, OTHER, response, pendingFetch } from './helpers';
function event<T extends unknown[]>() {
  const listeners = new Set<(...args: T) => void>();
  return {
    addListener: (fn: (...args: T) => void) => {
      listeners.add(fn);
    },
    removeListener: (fn: (...args: T) => void) => {
      listeners.delete(fn);
    },
    emit: (...args: T) => {
      for (const fn of [...listeners]) fn(...args);
    },
  };
}
function pair() {
  const a = { onMessage: event<[unknown]>(), onDisconnect: event<[]>() };
  const b = { onMessage: event<[unknown]>(), onDisconnect: event<[]>() };
  let closed = false;
  const disconnect = () => {
    if (closed) return;
    closed = true;
    a.onDisconnect.emit();
    b.onDisconnect.emit();
  };
  const client = {
    ...a,
    disconnect,
    postMessage: (msg: unknown) => {
      if (closed) throw new Error('closed');
      b.onMessage.emit(msg);
    },
  };
  const server = {
    ...b,
    disconnect,
    postMessage: (msg: unknown) => {
      if (closed) throw new Error('closed');
      a.onMessage.emit(msg);
    },
  };
  return { client, server } satisfies { client: AnalysisPort; server: AnalysisPort };
}
function setup() {
  const network = pendingFetch();
  const cache = new AnalysisCache();
  const coordinator = new AnalysisCoordinator(cache, createAnalysisClient());
  const lifecycle = new AnalysisLifecycle();
  const { client, server } = pair();
  serveAnalysisPort(server, async (value, signal) => {
    const request = parseBoundAnalysisMessage(value);
    if (!request) return { ok: false, translationKey: 'errors.invalidUrl' };
    const { result, source } = await coordinator.analyze(request.origin, {
      signal,
      forceRefresh: request.forceRefresh,
    });
    return { ok: true, result, source };
  });
  const message = makeBoundAnalysisMessage(1, URL)!;
  return { ...network, cache, coordinator, lifecycle, client, message };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe('Concurrency and lifecycle integration', () => {
  it('closing the original popup preserves a shared background flight', async () => {
    const s = setup();
    const popup = requestOverPort(s.client, s.message, new AbortController().signal);
    const signal = await s.started.promise;
    const context = s.lifecycle.begin(1, s.message.origin)!;
    const background = s.coordinator.analyze(URL, { signal: context.signal });
    const rejected = expect(popup).rejects.toMatchObject({ translationKey: 'errors.connection' });
    s.client.disconnect();
    await rejected;
    expect(signal.aborted).toBe(false);
    s.work.resolve(response());
    expect((await background).source).toBe('shared');
    expect(s.fetcher).toHaveBeenCalledTimes(1);
    expect(s.cache.size).toBe(1);
  });
  it('cancelling the last popup aborts HTTP and leaves no cache', async () => {
    const s = setup();
    const controller = new AbortController();
    const popup = requestOverPort(s.client, s.message, controller.signal);
    const signal = await s.started.promise;
    const rejected = expect(popup).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await rejected;
    expect(signal.aborted).toBe(true);
    s.work.resolve(response());
    expect(s.coordinator.pendingCount).toBe(0);
    expect(s.cache.size).toBe(0);
  });
  it('navigation cancels the old automatic consumer without cancelling popup', async () => {
    const s = setup();
    const context = s.lifecycle.begin(1, s.message.origin)!;
    const background = s.coordinator.analyze(URL, { signal: context.signal });
    const signal = await s.started.promise;
    const popup = requestOverPort(s.client, s.message, new AbortController().signal);
    await Promise.resolve();
    const rejected = expect(background).rejects.toMatchObject({ name: 'AbortError' });
    const next = s.lifecycle.begin(1, new globalThis.URL(OTHER).origin)!;
    await rejected;
    expect(signal.aborted).toBe(false);
    expect(s.lifecycle.isCurrent(context)).toBe(false);
    expect(s.lifecycle.isCurrent(next)).toBe(true);
    expect(matchesNavigation(s.message, { id: 1, active: true, url: OTHER })).toBe(false);
    s.work.resolve(response());
    expect(await popup).toMatchObject({ ok: true, source: 'shared' });
  });
  it('two tabs share a flight but closing both aborts HTTP', async () => {
    const s = setup();
    const a = s.lifecycle.begin(1, s.message.origin)!;
    const b = s.lifecycle.begin(2, s.message.origin)!;
    const first = s.coordinator.analyze(URL, { signal: a.signal });
    const second = s.coordinator.analyze(URL, { signal: b.signal });
    const signal = await s.started.promise;
    const checks = [
      expect(first).rejects.toMatchObject({ name: 'AbortError' }),
      expect(second).rejects.toMatchObject({ name: 'AbortError' }),
    ];
    s.lifecycle.cancel(1);
    expect(signal.aborted).toBe(false);
    s.lifecycle.cancel(2);
    await Promise.all(checks);
    expect(signal.aborted).toBe(true);
    s.work.resolve(response());
    expect(s.cache.size).toBe(0);
  });
});
