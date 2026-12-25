import { LINK_SCAN_ENABLED, LINK_SCAN_EXCLUSIONS } from '../preferences/linkScanPreferences';
import { StorageDeadline, StorageDeadlineError } from '../storage/storageDeadline';
import type { AnalysisResponse } from '../../types/analysis';
import {
  AUTO_ANALYZE_ON_OPEN_KEY, BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY, IN_PAGE_WARNINGS_ENABLED_KEY,
} from '../preferences/analysisPreferences';
import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  HISTORY_LIMIT,
  historyNeedsRepair,
  isRecentHistoryDuplicate,
  parseHistoryEntries,
  toHistoryEntry,
} from './analysisHistory';
import { HISTORY_RETENTION_KEY, isHistoryRetentionDays, readHistoryRetentionDays, stricterRetention, type HistoryRetentionDays } from './historyRetention';

export interface HistoryStorage {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
}

export class AnalysisHistoryService {
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;
  private recordingSuspended = false;
  private consentRevision = 0;
  private readonly reads = new StorageDeadline();
  private readonly writes = new StorageDeadline();

  constructor(
    private readonly storage: HistoryStorage,
    private readonly now: () => number = Date.now,
  ) {}

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private read(keys: string[]): Promise<Record<string, unknown>> {
    if (this.writes.pending) return Promise.reject(new StorageDeadlineError('pending'));
    return this.reads.run(() => this.storage.get(keys));
  }

  private write(values: Record<string, unknown>): Promise<void> {
    return this.writes.run(() => this.storage.set(values));
  }

  readSnapshot() {
    return this.enqueue(async () => {
      const stored = await this.read([HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY, HISTORY_RETENTION_KEY]);
      const raw = stored[HISTORY_ENTRIES_KEY];
      const rawDays = stored[HISTORY_RETENTION_KEY];
      const entries = parseHistoryEntries(raw, readHistoryRetentionDays(rawDays), this.now());
      // Repair through the same serialized storage queue. If persistence fails,
      // reject the snapshot instead of reporting a completed migration.
      if (historyNeedsRepair(raw, entries)) {
        await this.write({ [HISTORY_ENTRIES_KEY]: entries });
      }
      return {
        enabled: stored[HISTORY_ENABLED_KEY] === true,
        entries,
        ...(isHistoryRetentionDays(rawDays) ? { retentionDays: rawDays } : {}),
      };
    });
  }

  /** Capture consent before starting a network analysis. Fail closed on read errors. */
  async begin(): Promise<number | undefined> {
    const generation = this.generation;
    try {
      return await this.enqueue(async () => {
        if (this.recordingSuspended) return undefined;
        const stored = await this.read([HISTORY_ENABLED_KEY]);
        return !this.recordingSuspended &&
          generation === this.generation &&
          stored[HISTORY_ENABLED_KEY] === true
          ? generation
          : undefined;
      });
    } catch {
      return undefined;
    }
  }

  record(
    result: AnalysisResponse,
    generation: number | undefined,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.enqueue(async () => {
      if (
        this.recordingSuspended ||
        signal?.aborted ||
        generation === undefined ||
        generation !== this.generation
      )
        return;
      const stored = await this.read([HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY, HISTORY_RETENTION_KEY]);
      if (
        this.recordingSuspended ||
        signal?.aborted ||
        generation !== this.generation ||
        stored[HISTORY_ENABLED_KEY] !== true
      )
        return;
      const raw = stored[HISTORY_ENTRIES_KEY];
      const now = this.now();
      const entries = parseHistoryEntries(raw, readHistoryRetentionDays(stored[HISTORY_RETENTION_KEY]), now);
      const candidate = toHistoryEntry(result, now);
      if (entries.some((entry) => isRecentHistoryDuplicate(candidate, entry))) {
        // With consent, a duplicate may repair old storage but adds no record.
        if (historyNeedsRepair(raw, entries)) {
          await this.write({ [HISTORY_ENTRIES_KEY]: entries });
        }
        return;
      }
      await this.write({
        [HISTORY_ENTRIES_KEY]: [candidate, ...entries].slice(0, HISTORY_LIMIT),
      });
    });
  }

  setEnabled(enabled: boolean): Promise<void> {
    this.generation++;
    const consentRevision = ++this.consentRevision;
    // Fail closed as soon as consent changes, even if persistence fails.
    this.recordingSuspended = true;
    return this.enqueue(async () => {
      await this.write({ [HISTORY_ENABLED_KEY]: enabled });
      if (enabled && consentRevision === this.consentRevision) this.recordingSuspended = false;
    });
  }

  setRetentionDays(days: HistoryRetentionDays): Promise<void> {
    if (!isHistoryRetentionDays(days)) return Promise.reject(new Error('Invalid history retention'));
    return this.enqueue(async () => {
      const stored = await this.read([HISTORY_ENTRIES_KEY, HISTORY_RETENTION_KEY]);
      const raw = stored[HISTORY_ENTRIES_KEY];
      const old = readHistoryRetentionDays(stored[HISTORY_RETENTION_KEY]);
      const entries = parseHistoryEntries(raw, stricterRetention(old, days), this.now());
      const changes: Record<string, unknown> = {};
      if (stored[HISTORY_RETENTION_KEY] !== days) changes[HISTORY_RETENTION_KEY] = days;
      if (historyNeedsRepair(raw, entries)) changes[HISTORY_ENTRIES_KEY] = entries;
      if (Object.keys(changes).length) await this.write(changes);
    });
  }

  /** Disable consent immediately; serialize the exact reset keys with history writes. */
  resetAnalysisData(): Promise<void> {
    this.generation++;
    this.consentRevision++;
    this.recordingSuspended = true;
    return this.enqueue(() => this.write({
      [AUTO_ANALYZE_ON_OPEN_KEY]: false,
      [BACKGROUND_ANALYSIS_ENABLED_KEY]: false,
      [THREAT_NOTIFICATIONS_ENABLED_KEY]: false,
      [IN_PAGE_WARNINGS_ENABLED_KEY]: false,
        [LINK_SCAN_ENABLED]: false,
        [LINK_SCAN_EXCLUSIONS]: [],
      [HISTORY_ENABLED_KEY]: false,
      [HISTORY_ENTRIES_KEY]: [],
      [HISTORY_RETENTION_KEY]: 0,
    }));
  }

  clear(): Promise<void> {
    this.generation++;
    return this.enqueue(() => this.write({ [HISTORY_ENTRIES_KEY]: [] }));
  }

  remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      const stored = await this.read([HISTORY_ENTRIES_KEY, HISTORY_RETENTION_KEY]);
      const entries = parseHistoryEntries(stored[HISTORY_ENTRIES_KEY], readHistoryRetentionDays(stored[HISTORY_RETENTION_KEY]), this.now());
      await this.write({ [HISTORY_ENTRIES_KEY]: entries.filter((entry) => entry.id !== id) });
    });
  }
}
