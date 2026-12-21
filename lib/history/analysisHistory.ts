import { browser } from 'wxt/browser';
import type { AnalysisPrediction, AnalysisResponse } from '../../types/analysis';
import { HISTORY_RETENTION_KEY, isHistoryRetentionDays, readHistoryRetentionDays, type HistoryRetentionDays } from './historyRetention';

export const HISTORY_ENABLED_KEY = 'phishguard:saveAnalysisHistory';
export const HISTORY_ENTRIES_KEY = 'phishguard:analysisHistory';
export const HISTORY_LIMIT = 50;

// Automatic scanning and popup scanning can complete within seconds of each other.
// A repeat for the same origin, classification, and model is one history event.
export const HISTORY_DEDUP_WINDOW_MS = 5 * 60 * 1000;

export interface AnalysisHistoryEntry {
  id: string;
  origin: string;
  hostname: string;
  checkedAt: number;
  prediction: AnalysisPrediction;
  score: number;
  modelVersion: string;
}

function isHistoryEntry(value: unknown): value is AnalysisHistoryEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  if (
    typeof entry.id !== 'string' ||
    typeof entry.origin !== 'string' ||
    typeof entry.hostname !== 'string' ||
    typeof entry.checkedAt !== 'number' ||
    !Number.isFinite(entry.checkedAt) ||
    (entry.prediction !== 'not_flagged' && entry.prediction !== 'potential_phishing') ||
    typeof entry.score !== 'number' ||
    !Number.isFinite(entry.score) ||
    entry.score < 0 ||
    entry.score > 1 ||
    typeof entry.modelVersion !== 'string'
  ) {
    return false;
  }
  try {
    const parsed = new URL(entry.origin);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.origin === entry.origin &&
      parsed.hostname === entry.hostname
    );
  } catch {
    return false;
  }
}

export function isRecentHistoryDuplicate(
  candidate: AnalysisHistoryEntry,
  existing: AnalysisHistoryEntry,
): boolean {
  return (
    candidate.origin === existing.origin &&
    candidate.prediction === existing.prediction &&
    candidate.modelVersion === existing.modelVersion &&
    Math.abs(candidate.checkedAt - existing.checkedAt) < HISTORY_DEDUP_WINDOW_MS
  );
}

export function parseHistoryEntries(
  value: unknown,
  retentionDays: HistoryRetentionDays = 0,
  now = Date.now(),
): AnalysisHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  // Keep the most recent record, including for duplicates saved by older versions.
  const valid = value.filter(isHistoryEntry).sort((a, b) => b.checkedAt - a.checkedAt);
  const unique: AnalysisHistoryEntry[] = [];
  for (const entry of valid) {
    if (retentionDays !== 0 && now - entry.checkedAt >= retentionDays * 86_400_000) continue;
    if (unique.some((previous) => isRecentHistoryDuplicate(entry, previous))) continue;
    // Reconstruct from the closed schema. Never expose legacy extra fields.
    unique.push({
      id: entry.id,
      origin: entry.origin,
      hostname: entry.hostname,
      checkedAt: entry.checkedAt,
      prediction: entry.prediction,
      score: entry.score,
      modelVersion: entry.modelVersion,
    });
    if (unique.length >= HISTORY_LIMIT) break;
  }
  return unique;
}

/** Compare persisted data to the parsed canonical records, ignoring property order. */
export function historyNeedsRepair(value: unknown, entries: AnalysisHistoryEntry[]): boolean {
  // Do not create a history key merely because history has never been used.
  if (value === undefined) return false;
  if (!Array.isArray(value) || value.length !== entries.length) return true;
  return entries.some((entry, index) => {
    const raw: unknown = value[index];
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return true;
    const record = raw as Record<string, unknown>;
    const fields = Object.entries(entry);
    return (
      Object.keys(record).length !== fields.length ||
      fields.some(([key, field]) => !Object.hasOwn(record, key) || record[key] !== field)
    );
  });
}

export function toHistoryEntry(result: AnalysisResponse, checkedAt = Date.now()): AnalysisHistoryEntry {
  // Deliberately discard path, query and fragment, even if the API returns them.
  const url = new URL(result.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Unsupported result URL for local history');
  }
  if (
    (result.prediction !== 'not_flagged' && result.prediction !== 'potential_phishing') ||
    !Number.isFinite(result.phishing_score) ||
    result.phishing_score < 0 ||
    result.phishing_score > 1
  ) {
    throw new Error('Invalid analysis result for local history');
  }
  return {
    id: crypto.randomUUID(),
    origin: url.origin,
    hostname: url.hostname,
    checkedAt,
    prediction: result.prediction,
    score: result.phishing_score,
    modelVersion: typeof result.model_version === 'string' ? result.model_version : 'unknown',
  };
}

/** This only reads extension-local storage; it never sends history to an API. */
export async function readHistoryData() {
  const stored = await browser.storage.local.get([HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY, HISTORY_RETENTION_KEY]);
  const rawDays = stored[HISTORY_RETENTION_KEY];
  return {
    enabled: stored[HISTORY_ENABLED_KEY] === true,
    entries: parseHistoryEntries(stored[HISTORY_ENTRIES_KEY], readHistoryRetentionDays(rawDays)),
    ...(isHistoryRetentionDays(rawDays) ? { retentionDays: rawDays } : {}),
  };
}
