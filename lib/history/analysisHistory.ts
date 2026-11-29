import { browser } from 'wxt/browser';
import type { AnalysisPrediction, AnalysisResponse } from '../../types/analysis';

export const HISTORY_ENABLED_KEY = 'phishguard:saveAnalysisHistory';
export const HISTORY_ENTRIES_KEY = 'phishguard:analysisHistory';
export const HISTORY_LIMIT = 50;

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

export function parseHistoryEntries(value: unknown): AnalysisHistoryEntry[] {
  return Array.isArray(value) ? value.filter(isHistoryEntry).slice(0, HISTORY_LIMIT) : [];
}

export function toHistoryEntry(result: AnalysisResponse): AnalysisHistoryEntry {
  // Deliberately discard path, query and fragment, even if the API returns them.
  const url = new URL(result.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Unsupported result URL for local history');
  }
  return {
    id: crypto.randomUUID(),
    origin: url.origin,
    hostname: url.hostname,
    checkedAt: Date.now(),
    prediction: result.prediction,
    score: result.phishing_score,
    modelVersion: typeof result.model_version === 'string' ? result.model_version : 'unknown',
  };
}

/** This only reads extension-local storage; it never sends history to an API. */
export async function readHistoryData() {
  const stored = await browser.storage.local.get([HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY]);
  return {
    enabled: stored[HISTORY_ENABLED_KEY] === true,
    entries: parseHistoryEntries(stored[HISTORY_ENTRIES_KEY]),
  };
}
