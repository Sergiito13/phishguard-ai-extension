import type { SessionStorage } from '../analysis/sessionCache';
import { StorageDeadline } from '../storage/storageDeadline';

export const BREAKER_KEY = 'phishguard:breaker:v1';
export const FAILURE_LIMIT = 3;
export const FAILURE_COOLDOWN_MS = 15_000;
export const MAX_RETRY_AFTER_MS = 300_000;

type Snapshot = { version: 1; at: number; failures: number; delay: number };

// A saturated count denotes OPEN. After its delay only a caller may probe.
// Discard even that requirement after five minutes of inactivity past eligibility.
function decode(raw: unknown, now: number) {
  if (!raw || typeof raw !== 'object' || Object.getPrototypeOf(raw) !== Object.prototype) return;
  const keys = Reflect.ownKeys(raw);
  if (keys.length !== 4) return;
  for (const key of ['version', 'at', 'failures', 'delay']) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) return;
  }
  const { version, at, failures, delay } = raw as Snapshot;
  if (
    version !== 1 ||
    !Number.isSafeInteger(at) ||
    at <= 0 ||
    at > now ||
    !Number.isSafeInteger(failures) ||
    failures < 1 ||
    failures > FAILURE_LIMIT ||
    !Number.isSafeInteger(delay) ||
    (failures === FAILURE_LIMIT
      ? delay < FAILURE_COOLDOWN_MS || delay > MAX_RETRY_AFTER_MS
      : delay !== 0)
  )
    return;
  const remaining = delay - (now - at);
  if (remaining <= -MAX_RETRY_AFTER_MS) return;
  return { failures, remaining: delay ? Math.max(0, remaining) : undefined };
}

export class BreakerSession {
  private readonly writes = new StorageDeadline();
  private queued?: Snapshot | null;

  constructor(
    private readonly storage: SessionStorage,
    private readonly wallNow: () => number,
  ) {}

  async read() {
    try {
      const entries = await new StorageDeadline().run(() => this.storage.get(BREAKER_KEY));
      if (!Object.hasOwn(entries, BREAKER_KEY)) return;
      const state = decode(entries[BREAKER_KEY], this.wallNow());
      if (!state) this.save(0);
      return state;
    } catch {
      // No durable assumptions on denial, timeout or malformed storage responses.
      return;
    }
  }

  save(failures: number, delay = 0) {
    this.queued = failures ? { version: 1, at: this.wallNow(), failures, delay } : null;
    this.drain();
  }

  // One native operation plus at most one replacement, including after timeout.
  private drain() {
    if (this.writes.pending || this.queued === undefined) return;
    const snapshot = this.queued;
    this.queued = undefined;
    const next = () => this.drain();
    void this.writes
      .run(
        () =>
          snapshot
            ? this.storage.set({ [BREAKER_KEY]: snapshot })
            : this.storage.remove(BREAKER_KEY),
        next,
      )
      .then(next, next);
  }
}
