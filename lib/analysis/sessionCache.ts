import { AnalysisCache } from './analysisCache';

export const SESSION_CACHE_KEY = 'phishguard:analysisSessionCache:v1';

/** Minimal storage contract: pass browser.storage.session, never storage.local. */
export interface SessionStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Optional session persistence. Initialize before accepting analysis requests. */
export class SessionCache extends AnalysisCache {
  private queue: Promise<void> = Promise.resolve();
  private initialization?: Promise<void>;
  private revision = 0;
  private writeQueued = false;
  private restoring = false;

  constructor(
    private readonly storage?: SessionStorage,
    ttlMs?: number,
    limit?: number,
    now?: () => number,
  ) {
    super(ttlMs, limit, now);
  }

  initialize(): Promise<void> {
    if (this.initialization) return this.initialization;
    const revision = this.revision;
    this.initialization = this.enqueue(async () => {
      const stored = await this.storage?.get(SESSION_CACHE_KEY);
      if (revision !== this.revision || !stored) return;
      // restore() calls the virtual set() for each entry. Persist the final,
      // validated snapshot once, without enqueuing a write per restored entry.
      this.restoring = true;
      try {
        super.restore(stored[SESSION_CACHE_KEY]);
      } finally {
        this.restoring = false;
      }
      await this.write();
    });
    return this.initialization;
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(operation).catch(() => {
      // Storage is best effort; the memory cache remains usable.
    });
    return this.queue;
  }

  private async write(): Promise<void> {
    if (!this.storage) return;
    const entries = this.snapshot();
    if (entries.length === 0) await this.storage.remove(SESSION_CACHE_KEY);
    else await this.storage.set({ [SESSION_CACHE_KEY]: entries });
  }

  private changed(): void {
    if (this.restoring) return;
    this.revision++;
    if (!this.storage || this.writeQueued) return;
    this.writeQueued = true;
    void this.enqueue(async () => {
      // Coalesce all mutations before this task starts. Release the flag before
      // snapshotting so mutations during storage I/O schedule a trailing write.
      this.writeQueued = false;
      await this.write();
    });
  }

  override get(url: string) {
    const result = super.get(url);
    if (result) this.changed();
    return result;
  }

  override set(url: string, result: Parameters<AnalysisCache['set']>[1]): boolean {
    const stored = super.set(url, result);
    if (stored) this.changed();
    return stored;
  }

  override invalidate(url: string): boolean {
    const removed = super.invalidate(url);
    this.changed();
    return removed;
  }

  override clear(): void {
    super.clear();
    this.changed();
  }

  /** Await pending persistence, e.g. before acknowledging a background request. */
  async flush(): Promise<void> {
    // Queue may grow during restoration or while a write is in flight.
    let pending: Promise<void>;
    do {
      pending = this.queue;
      await pending;
    } while (pending !== this.queue);
  }
}
