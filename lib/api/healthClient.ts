import { API_BASE_URL, API_PRIVACY_OPTIONS } from './analysisContract';

export const HEALTH_TIMEOUT_MS = 6000;
export const HEALTH_SUCCESS_TTL_MS = 10_000;

export type ApiHealthResult =
  { status: 'connected'; version: string | null } | { status: 'disconnected' };

type HealthFetch = (url: string, init: RequestInit) => Promise<Response>;

type Consumer = (result: ApiHealthResult) => void;
type Flight = {
  controller: AbortController;
  consumers: Set<Consumer>;
  timer: ReturnType<typeof setTimeout>;
};

function cancelled(): DOMException {
  return new DOMException('Health check cancelled', 'AbortError');
}

/** Memory-only, per-document health check. Never poll or use browser storage. */
export function createHealthClient(
  request: HealthFetch = (url, init) => fetch(url, init),
  now: () => number = () => performance.now(),
  timeoutMs = HEALTH_TIMEOUT_MS,
) {
  let cached: { result: ApiHealthResult; expiresAt: number } | undefined;
  let active: Flight | undefined;

  function release(flight: Flight): boolean {
    if (active !== flight) return false;
    active = undefined;
    clearTimeout(flight.timer);
    return true;
  }

  function complete(flight: Flight, result: ApiHealthResult) {
    if (!release(flight)) return;
    if (result.status === 'connected') {
      cached = { result: { ...result }, expiresAt: now() + HEALTH_SUCCESS_TTL_MS };
    }
    for (const consumer of flight.consumers) consumer(result);
    flight.consumers.clear();
  }

  async function fetchHealth(signal: AbortSignal): Promise<ApiHealthResult> {
    const response = await request(`${API_BASE_URL}/health`, {
      ...API_PRIVACY_OPTIONS,
      method: 'GET',
      signal,
    });
    if (response.redirected || !response.ok) return { status: 'disconnected' };
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { status: 'disconnected' };
    }
    const value = body as Record<string, unknown>;
    if (value.status !== 'healthy') return { status: 'disconnected' };
    return {
      status: 'connected',
      version: typeof value.version === 'string' ? value.version : null,
    };
  }

  function start(): Flight {
    const controller = new AbortController();
    const flight: Flight = {
      controller,
      consumers: new Set(),
      timer: setTimeout(() => {
        complete(flight, { status: 'disconnected' });
        controller.abort();
      }, timeoutMs),
    };
    active = flight;
    // Defer the request until the first consumer is registered. A synchronous
    // cancellation can then avoid even starting the network operation.
    void Promise.resolve().then(async () => {
      if (active !== flight) return;
      try {
        complete(flight, await fetchHealth(controller.signal));
      } catch {
        complete(flight, { status: 'disconnected' });
      }
    });
    return flight;
  }

  function check(signal: AbortSignal, forceRefresh = false): Promise<ApiHealthResult> {
    if (signal.aborted) return Promise.reject(cancelled());
    if (!active && !forceRefresh && cached && now() < cached.expiresAt) {
      return Promise.resolve({ ...cached.result });
    }
    // A failed or cancelled refresh must not expose an older successful state.
    cached = undefined;
    const flight = active ?? start();
    return new Promise((resolve, reject) => {
      function cleanup() {
        flight.consumers.delete(receive);
        signal.removeEventListener('abort', abort);
      }
      function receive(result: ApiHealthResult) {
        cleanup();
        resolve({ ...result });
      }
      function abort() {
        cleanup();
        if (flight.consumers.size === 0 && release(flight)) flight.controller.abort();
        reject(cancelled());
      }
      flight.consumers.add(receive);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
  }

  return { check };
}
