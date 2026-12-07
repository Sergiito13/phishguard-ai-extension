import { describe, expect, it, vi } from 'vitest';
import { requestOverPort, serveAnalysisPort, type AnalysisPort } from './analysisPort';
import { makeAnalysisMessage, type AnalysisReply } from './analysisMessages';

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
  const disconnect = () => {
    a.onDisconnect.emit();
    b.onDisconnect.emit();
  };
  const client = { ...a, disconnect, postMessage: (msg: unknown) => b.onMessage.emit(msg) };
  const server = { ...b, disconnect, postMessage: (msg: unknown) => a.onMessage.emit(msg) };
  return { client, server } satisfies { client: AnalysisPort; server: AnalysisPort };
}
const message = makeAnalysisMessage('https://example.com')!;
const reply: AnalysisReply = { ok: false, translationKey: 'errors.modelUnavailable' };

describe('analysis port lifecycle', () => {
  it('delivers a reply and closes the dedicated connection', async () => {
    const { client, server } = pair();
    const disconnected = vi.fn();
    server.onDisconnect.addListener(disconnected);
    serveAnalysisPort(server, async () => reply);
    await expect(requestOverPort(client, message, new AbortController().signal)).resolves.toEqual(
      reply,
    );
    expect(disconnected).toHaveBeenCalledOnce();
  });
  it('propagates client cancellation to the server consumer', async () => {
    const { client, server } = pair();
    const controller = new AbortController();
    let received: AbortSignal | undefined;
    serveAnalysisPort(server, async (_, signal) => {
      received = signal;
      return new Promise<AnalysisReply>(() => {});
    });
    const pending = requestOverPort(client, message, controller.signal);
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(received?.aborted).toBe(true);
  });
  it('rejects unexpected disconnects', async () => {
    const { client } = pair();
    const pending = requestOverPort(client, message, new AbortController().signal);
    client.disconnect();
    await expect(pending).rejects.toMatchObject({ translationKey: 'errors.connection' });
  });
  it('does not send an already cancelled request', async () => {
    const { client, server } = pair();
    const analyze = vi.fn(async () => reply);
    serveAnalysisPort(server, analyze);
    const controller = new AbortController();
    controller.abort();
    await expect(requestOverPort(client, message, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(analyze).not.toHaveBeenCalled();
  });
  it('ignores duplicate requests on the same connection', async () => {
    const { client, server } = pair();
    const analyze = vi.fn(async () => reply);
    serveAnalysisPort(server, analyze);
    client.postMessage(message);
    client.postMessage(message);
    await Promise.resolve();
    expect(analyze).toHaveBeenCalledOnce();
  });
  it('suppresses late replies after disconnect', async () => {
    const { client, server } = pair();
    const send = vi.spyOn(server, 'postMessage');
    let complete!: (value: AnalysisReply) => void;
    serveAnalysisPort(
      server,
      () =>
        new Promise<AnalysisReply>((resolve) => {
          complete = resolve;
        }),
    );
    client.postMessage(message);
    await Promise.resolve();
    client.disconnect();
    complete(reply);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
  });
});
