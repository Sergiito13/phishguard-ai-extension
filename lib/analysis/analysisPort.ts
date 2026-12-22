import { AnalysisApiError } from '../api/analysisContract';
import type { AnalysisMessage, AnalysisReply } from './analysisMessages';
import { parseAnalysisReply } from './analysisReply';

export const ANALYSIS_PORT = 'phishguard:analysis';
// Allow time for browser IPC and storage in addition to the 15-second HTTP deadline.
export const ANALYSIS_PORT_TIMEOUT_MS = 30_000;

interface PortEvent<T> {
  addListener(listener: T): void;
  removeListener(listener: T): void;
}

export interface AnalysisPort {
  postMessage(message: AnalysisMessage | AnalysisReply): void;
  disconnect(): void;
  onMessage: PortEvent<(message: unknown) => void>;
  onDisconnect: PortEvent<() => void>;
}

/** A dedicated port per request makes the connection itself the request identity. */
export function requestOverPort(
  port: AnalysisPort,
  message: AnalysisMessage,
  signal: AbortSignal,
): Promise<AnalysisReply> {
  return new Promise((resolve, reject) => {
    let settled = false;
    function cleanup() {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      port.onMessage.removeListener(receive);
      port.onDisconnect.removeListener(disconnected);
      return true;
    }
    function close() {
      try {
        port.disconnect();
      } catch {
        /* Already disconnected. */
      }
    }
    function abort() {
      if (!cleanup()) return;
      close();
      reject(new DOMException('Analysis cancelled', 'AbortError'));
    }
    function disconnected() {
      if (cleanup()) reject(new AnalysisApiError('errors.connection'));
    }
    function receive(value: unknown) {
      if (!cleanup()) return;
      close();
      const reply = parseAnalysisReply(value, message.origin);
      if (!reply) {
        reject(new AnalysisApiError('errors.invalidResponse'));
        return;
      }
      resolve(reply);
    }
    if (signal.aborted) {
      close();
      reject(new DOMException('Analysis cancelled', 'AbortError'));
      return;
    }

    const timer = setTimeout(() => {
      if (!cleanup()) return;
      close();
      reject(new AnalysisApiError('errors.timeout'));
    }, ANALYSIS_PORT_TIMEOUT_MS);

    port.onMessage.addListener(receive);
    port.onDisconnect.addListener(disconnected);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
      return;
    }
    try {
      port.postMessage(message);
    } catch {
      disconnected();
      close();
    }
  });
}

/** Accept at most one analysis per connection and cancel only its consumer. */
export function serveAnalysisPort(
  port: AnalysisPort,
  analyze: (message: unknown, signal: AbortSignal) => Promise<AnalysisReply>,
): void {
  const controller = new AbortController();
  let started = false;
  let closed = false;
  function cleanup() {
    if (closed) return false;
    closed = true;
    port.onMessage.removeListener(receive);
    port.onDisconnect.removeListener(disconnect);
    return true;
  }
  function disconnect() {
    if (cleanup()) controller.abort();
  }
  function receive(message: unknown) {
    if (started || closed) return;
    started = true;
    // A dedicated connection accepts exactly one request.
    port.onMessage.removeListener(receive);
    void Promise.resolve().then(async () => {
      if (closed) return;
      try {
        send(await analyze(message, controller.signal));
      } catch {
        send({ ok: false, translationKey: 'errors.unexpected' });
      }
    });
  }
  function send(reply: AnalysisReply) {
    // The analysis has settled. Release server listeners even if the client
    // never disconnects. Let the client close the port after receiving the reply.
    if (!cleanup()) return;
    try {
      port.postMessage(reply);
    } catch {
      controller.abort();
      try {
        port.disconnect();
      } catch {
        /* Already disconnected. */
      }
    }
  }
  port.onDisconnect.addListener(disconnect);
  port.onMessage.addListener(receive);
}
