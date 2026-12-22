import { StorageDeadline } from '../storage/storageDeadline';
import { AnalysisCache } from './analysisCache';

export type CacheClearScope = 'session' | 'memory';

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
  private readonly reads = new StorageDeadline();
  private readonly writes = new StorageDeadline();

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
      const storage = this.storage;
      if (!storage) return;
      const stored = await this.reads.run(() => storage.get(SESSION_CACHE_KEY));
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
    const storage = this.storage;
    if (!storage) return;
    const revision = this.revision;
    const entries = this.snapshot();
    await this.writes.run(
      () =>
        entries.length === 0
          ? storage.remove(SESSION_CACHE_KEY)
          : storage.set({ [SESSION_CACHE_KEY]: entries }),
      () => {
        // A late write may have persisted an obsolete snapshot. Reconcile only
        // newer mutations, never retry the same failed snapshot indefinitely.
        if (revision !== this.revision) this.scheduleWrite();
      },
    );
  }

  private changed(): void {
    if (this.restoring) return;
    this.revision++;
    this.scheduleWrite();
  }

  private scheduleWrite(): void {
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

  /** User-requested deletion: no success on a failed or still-pending native write.
   * The regular analysis gate must prevent new mutations throughout this operation.
   */
  async clearForPrivacy(): Promise<CacheClearScope> {
    super.clear();
    const revision = ++this.revision;
    // A cold background must never restore the pre-clear snapshot later.
    this.initialization ??= Promise.resolve();
    await this.flush();
    if (revision !== this.revision) throw new Error('Cache changed during clear');
    if (!this.storage) return 'memory';
    // Unlike flush(), this attempt exposes storage rejection/timeout/pending.
    await this.write();
    if (revision !== this.revision) throw new Error('Cache changed during clear');
    return 'session';
  }

  /** Await queued best-effort attempts; a timed-out native write may still be pending. */
  async flush(): Promise<void> {
    // Queue may grow during restoration or while a write is in flight.
    let pending: Promise<void>;
    do {
      pending = this.queue;
      await pending;
    } while (pending !== this.queue);
  }
}
