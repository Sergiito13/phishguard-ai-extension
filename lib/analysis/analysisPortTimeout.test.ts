import { getEventListeners } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAnalysisMessage, type AnalysisReply } from './analysisMessages';
import { ANALYSIS_PORT_TIMEOUT_MS, requestOverPort, serveAnalysisPort } from './analysisPort';

function event<T extends unknown[]>() {
  const listeners = new Set<(...args: T) => void>();
  return {
    addListener(listener: (...args: T) => void) {
      listeners.add(listener);
    },
    removeListener(listener: (...args: T) => void) {
      listeners.delete(listener);
    },
    emit(...args: T) {
      for (const listener of [...listeners]) listener(...args);
    },
    get size() {
      return listeners.size;
    },
  };
}

function fixture() {
  const controller = new AbortController();
  const onMessage = event<[unknown]>();
  const onDisconnect = event<[]>();
  const serverMessage = event<[unknown]>();
  const serverDisconnect = event<[]>();
  const disconnect = vi.fn(() => {
    onDisconnect.emit();
    serverDisconnect.emit();
  });
  const port = {
    onMessage,
    onDisconnect,
    disconnect,
    postMessage: vi.fn((value: unknown) => serverMessage.emit(value)),
  };
  const server = {
    onMessage: serverMessage,
    onDisconnect: serverDisconnect,
    disconnect,
    postMessage: vi.fn((value: unknown) => onMessage.emit(value)),
  };
  function request() {
    return requestOverPort(port, makeAnalysisMessage('https://example.com')!, controller.signal);
  }
  function expectClean() {
    expect(onMessage.size).toBe(0);
    expect(onDisconnect.size).toBe(0);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  }
  return { port, server, controller, request, expectClean };
}

const reply: AnalysisReply = { ok: false, translationKey: 'errors.modelUnavailable' };

describe('analysis port deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('times out a silent port at the deadline, not before', async () => {
    const f = fixture();
    const pending = f.request();
    const rejected = expect(pending).rejects.toMatchObject({ translationKey: 'errors.timeout' });
    vi.advanceTimersByTime(ANALYSIS_PORT_TIMEOUT_MS - 1);
    expect(f.port.disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await rejected;
    expect(f.port.disconnect).toHaveBeenCalledOnce();
    f.expectClean();
  });

  it('cancels the server consumer and suppresses a late result', async () => {
    const f = fixture();
    let received: AbortSignal | undefined;
    let complete!: (value: AnalysisReply) => void;
    serveAnalysisPort(f.server, (_, signal) => {
      received = signal;
      return new Promise<AnalysisReply>((resolve) => {
        complete = resolve;
      });
    });
    const rejected = expect(f.request()).rejects.toMatchObject({
      translationKey: 'errors.timeout',
    });
    await Promise.resolve();
    expect(received?.aborted).toBe(false);
    vi.advanceTimersByTime(ANALYSIS_PORT_TIMEOUT_MS);
    await rejected;
    expect(received?.aborted).toBe(true);
    expect(f.server.onMessage.size).toBe(0);
    expect(f.server.onDisconnect.size).toBe(0);
    complete(reply);
    await Promise.resolve();
    await Promise.resolve();
    expect(f.server.postMessage).not.toHaveBeenCalled();
    f.expectClean();
  });

  it('clears the deadline after a valid reply', async () => {
    const f = fixture();
    const pending = f.request();
    vi.advanceTimersByTime(ANALYSIS_PORT_TIMEOUT_MS - 1);
    f.port.onMessage.emit(reply);
    await expect(pending).resolves.toEqual(reply);
    f.expectClean();
    vi.advanceTimersByTime(ANALYSIS_PORT_TIMEOUT_MS);
    expect(f.port.disconnect).toHaveBeenCalledOnce();
  });

  it('clears the deadline after an invalid reply', async () => {
    const f = fixture();
    const rejected = expect(f.request()).rejects.toMatchObject({
      translationKey: 'errors.invalidResponse',
    });
    f.port.onMessage.emit(null);
    await rejected;
    f.expectClean();
  });

  it('preserves the connection error on an earlier disconnect', async () => {
    const f = fixture();
    const rejected = expect(f.request()).rejects.toMatchObject({
      translationKey: 'errors.connection',
    });
    f.port.disconnect();
    await rejected;
    f.expectClean();
  });

  it('cleans up after a synchronous send failure', async () => {
    const f = fixture();
    f.port.postMessage.mockImplementationOnce(() => {
      throw new Error('Port closed');
    });
    await expect(f.request()).rejects.toMatchObject({ translationKey: 'errors.connection' });
    expect(f.port.disconnect).toHaveBeenCalledOnce();
    f.expectClean();
  });

  it('preserves AbortError when the caller cancels first', async () => {
    const f = fixture();
    const rejected = expect(f.request()).rejects.toMatchObject({ name: 'AbortError' });
    f.controller.abort();
    await rejected;
    f.expectClean();
    vi.advanceTimersByTime(ANALYSIS_PORT_TIMEOUT_MS);
    expect(f.port.disconnect).toHaveBeenCalledOnce();
  });

  it('does not send or schedule a deadline for an already aborted caller', async () => {
    const f = fixture();
    f.controller.abort();
    await expect(f.request()).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.port.postMessage).not.toHaveBeenCalled();
    f.expectClean();
  });
});
