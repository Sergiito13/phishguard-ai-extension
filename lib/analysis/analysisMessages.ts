import type { AnalysisResponse } from '../../types/analysis';
import type { AnalysisSource } from './analysisCoordinator';
import { normalizeOrigin } from './normalizeOrigin';

export const ANALYSIS_REQUEST = 'phishguard:analysis:request';
export interface AnalysisMessage {
  type: typeof ANALYSIS_REQUEST;
  origin: string;
  forceRefresh: boolean;
}
export type AnalysisReply =
  | { ok: true; result: AnalysisResponse; source: AnalysisSource }
  | { ok: false; translationKey: string; interpolation?: Record<string, string | number> };

export function parseAnalysisMessage(value: unknown): AnalysisMessage | undefined {
  if (!value || typeof value !== 'object') return;
  const data = value as Record<string, unknown>;
  if (
    data.type !== ANALYSIS_REQUEST ||
    typeof data.origin !== 'string' ||
    typeof data.forceRefresh !== 'boolean'
  )
    return;
  const normalized = normalizeOrigin(data.origin);
  if (!normalized.ok || normalized.origin !== data.origin) return;
  return { type: ANALYSIS_REQUEST, origin: normalized.origin, forceRefresh: data.forceRefresh };
}

export function makeAnalysisMessage(
  url: string,
  forceRefresh = false,
): AnalysisMessage | undefined {
  const normalized = normalizeOrigin(url);
  if (!normalized.ok) return;
  return { type: ANALYSIS_REQUEST, origin: normalized.origin, forceRefresh };
}
