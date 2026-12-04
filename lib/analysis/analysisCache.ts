import type { AnalysisResponse } from '../../types/analysis';
import { normalizeOrigin } from './normalizeOrigin';

export const ANALYSIS_CACHE_TTL_MS = 10 * 60 * 1000;
export const ANALYSIS_CACHE_LIMIT = 100;

interface CacheEntry {
  result: AnalysisResponse;
  expiresAt: number;
}

/** Bounded in-memory LRU cache. Only successful classifications belong here. */
export class AnalysisCache {
  private readonly entries = new Map<string, CacheEntry>();

  constructor(
    private readonly ttlMs = ANALYSIS_CACHE_TTL_MS,
    private readonly limit = ANALYSIS_CACHE_LIMIT,
    private readonly now: () => number = Date.now,
  ) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0 || !Number.isInteger(limit) || limit < 1) {
      throw new RangeError('Invalid analysis cache configuration');
    }
  }

  get(url: string): AnalysisResponse | undefined {
    const normalized = normalizeOrigin(url);
    if (!normalized.ok) return undefined;
    const entry = this.entries.get(normalized.origin);
    if (!entry) return undefined;
    this.entries.delete(normalized.origin);
    if (entry.expiresAt <= this.now()) return undefined;
    this.entries.set(normalized.origin, entry);
    return { ...entry.result };
  }

  set(url: string, result: AnalysisResponse): boolean {
    const normalized = normalizeOrigin(url);
    const responseOrigin = normalizeOrigin(result.url);
    if (
      !normalized.ok ||
      !responseOrigin.ok ||
      normalized.origin !== responseOrigin.origin ||
      (result.prediction !== 'not_flagged' && result.prediction !== 'potential_phishing') ||
      !Number.isFinite(result.phishing_score) ||
      result.phishing_score < 0 ||
      result.phishing_score > 1 ||
      !Number.isFinite(result.threshold) ||
      result.threshold < 0 ||
      result.threshold > 1 ||
      typeof result.calibrated !== 'boolean' ||
      typeof result.model_version !== 'string' ||
      !result.model_version.trim() ||
      !Number.isInteger(result.features_analyzed) ||
      result.features_analyzed < 0
    ) {
      return false;
    }

    this.pruneExpired();
    this.entries.delete(normalized.origin);
    this.entries.set(normalized.origin, {
      result: { ...result, url: normalized.requestUrl },
      expiresAt: this.now() + this.ttlMs,
    });
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return true;
  }

  invalidate(url: string): boolean {
    const normalized = normalizeOrigin(url);
    return normalized.ok && this.entries.delete(normalized.origin);
  }

  clear(): void {
    this.entries.clear();
  }

  pruneExpired(): void {
    const now = this.now();
    for (const [origin, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(origin);
    }
  }

  get size(): number {
    this.pruneExpired();
    return this.entries.size;
  }
}
