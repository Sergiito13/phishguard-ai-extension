import type { AnalysisHistoryEntry } from './analysisHistory';
import type { HistoryRetentionDays } from './historyRetention';

export interface HistorySnapshot {
  enabled: boolean;
  entries: AnalysisHistoryEntry[];
  retentionDays?: HistoryRetentionDays;
}

/** Only the newest read may publish a snapshot, even after disposal. */
export class HistorySynchronization {
  private revision = 0;
  private disposed = false;

  constructor(
    private readonly read: () => Promise<HistorySnapshot>,
    private readonly publish: (snapshot: HistorySnapshot) => void,
    private readonly fail: (error: unknown) => void,
  ) {}

  async refresh(): Promise<void> {
    if (this.disposed) return;
    const revision = ++this.revision;
    try {
      const snapshot = await this.read();
      if (!this.disposed && revision === this.revision) this.publish(snapshot);
    } catch (error) {
      if (!this.disposed && revision === this.revision) this.fail(error);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.revision++;
  }
}
