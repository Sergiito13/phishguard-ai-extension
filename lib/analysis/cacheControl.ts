import {
  isPopupSender,
  matchesHistoryContext,
  type HistoryContext,
  type HistorySender,
  type HistoryTab,
} from '../history/historyAccess';
import type { CacheClearScope } from './sessionCache';

export type CacheClearReply = { ok: false } | { ok: true; scope: CacheClearScope };

/** A ticket issued before a clear, or during it, cannot start another regular flight. */
export class RegularCacheControl {
  private revision = 0;
  private pending?: Promise<CacheClearScope>;

  constructor(private readonly purge: () => Promise<CacheClearScope>) {}

  capture(): number | undefined {
    return this.pending ? undefined : this.revision;
  }

  isCurrent(ticket: number | undefined): boolean {
    return ticket !== undefined && !this.pending && ticket === this.revision;
  }

  clear(beforePurge?: () => Promise<void>): Promise<CacheClearScope> {
    // A data reset must never be reported as succeeded by joining a cache-only clear.
    if (this.pending) {
      return beforePurge ? Promise.reject(new Error('Cache operation pending')) : this.pending;
    }
    this.revision++;
    // Publish the gate before calling cancellation/storage operations.
    this.pending = Promise.resolve()
      .then(() => beforePurge ? beforePurge().then(() => this.purge()) : this.purge())
      .finally(() => { this.pending = undefined; });
    return this.pending;
  }
}

/** Cache deletion is separate from history commands, with the same regular-popup boundary. */
export async function handleCacheClearRequest(
  context: HistoryContext | undefined,
  sender: HistorySender,
  extensionId: string,
  popupUrl: string,
  activeTab: () => Promise<HistoryTab | undefined>,
  clear: () => Promise<CacheClearScope>,
): Promise<CacheClearReply> {
  if (!context || !isPopupSender(sender, extensionId, popupUrl)) return { ok: false };
  try {
    if (!matchesHistoryContext(context, await activeTab())) return { ok: false };
    const scope = await clear();
    if (!matchesHistoryContext(context, await activeTab())) return { ok: false };
    return { ok: true, scope };
  } catch {
    return { ok: false };
  }
}

export function parseCacheClearReply(value: unknown): CacheClearScope | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { ok, scope } = value as Record<string, unknown>;
  if (ok === true && (scope === 'session' || scope === 'memory')) return scope;
}
