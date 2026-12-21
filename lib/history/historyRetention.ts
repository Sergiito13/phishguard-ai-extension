export const HISTORY_RETENTION_KEY = 'phishguard:historyRetentionDays';
export const HISTORY_RETENTION_CHOICES = [0, 7, 30, 90] as const;
export type HistoryRetentionDays = (typeof HISTORY_RETENTION_CHOICES)[number];

export function isHistoryRetentionDays(value: unknown): value is HistoryRetentionDays {
  return value === 0 || value === 7 || value === 30 || value === 90;
}

/** Missing or corrupt settings preserve the existing count-only policy. */
export function readHistoryRetentionDays(value: unknown): HistoryRetentionDays {
  return isHistoryRetentionDays(value) ? value : 0;
}

/** Do not resurrect records already expired under the earlier policy. */
export function stricterRetention(oldDays: HistoryRetentionDays, newDays: HistoryRetentionDays): HistoryRetentionDays {
  if (oldDays === 0) return newDays;
  if (newDays === 0) return oldDays;
  return oldDays < newDays ? oldDays : newDays;
}
