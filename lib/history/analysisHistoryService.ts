import type { AnalysisResponse } from '../../types/analysis';
import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  HISTORY_LIMIT,
  isRecentHistoryDuplicate,
  parseHistoryEntries,
  toHistoryEntry,
} from './analysisHistory';

export interface HistoryStorage {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
}

export class AnalysisHistoryService {
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;

  constructor(private readonly storage: HistoryStorage) {}

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** Capture consent before starting a network analysis. Fail closed on read errors. */
  async begin(): Promise<number | undefined> {
    const generation = this.generation;
    try {
      return await this.enqueue(async () => {
        const stored = await this.storage.get([HISTORY_ENABLED_KEY]);
        return generation === this.generation && stored[HISTORY_ENABLED_KEY] === true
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
      if (signal?.aborted || generation === undefined || generation !== this.generation) return;
      const stored = await this.storage.get([HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY]);
      if (signal?.aborted || generation !== this.generation || stored[HISTORY_ENABLED_KEY] !== true)
        return;
      const entries = parseHistoryEntries(stored[HISTORY_ENTRIES_KEY]);
      const candidate = toHistoryEntry(result);
      if (entries.some((entry) => isRecentHistoryDuplicate(candidate, entry))) return;
      await this.storage.set({
        [HISTORY_ENTRIES_KEY]: [candidate, ...entries].slice(0, HISTORY_LIMIT),
      });
    });
  }

  setEnabled(enabled: boolean): Promise<void> {
    this.generation++;
    return this.enqueue(() => this.storage.set({ [HISTORY_ENABLED_KEY]: enabled }));
  }

  clear(): Promise<void> {
    this.generation++;
    return this.enqueue(() => this.storage.set({ [HISTORY_ENTRIES_KEY]: [] }));
  }

  remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      const stored = await this.storage.get([HISTORY_ENTRIES_KEY]);
      const entries = parseHistoryEntries(stored[HISTORY_ENTRIES_KEY]);
      await this.storage.set({ [HISTORY_ENTRIES_KEY]: entries.filter((entry) => entry.id !== id) });
    });
  }
}
