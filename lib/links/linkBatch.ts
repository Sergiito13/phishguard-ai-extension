import { normalizeOrigin } from '../analysis/normalizeOrigin';
import type { AnalysisReply } from '../analysis/analysisMessages';
import type { CoordinatedAnalysis } from '../analysis/analysisCoordinator';
import { toAnalysisErrorReply } from '../api/errorClassification';

export const LINK_SCAN_ENABLED = 'phishguard:pageLinkScanEnabled';
export const LINK_SCAN_EXCLUSIONS = 'phishguard:pageLinkScanExclusions';
export const MAX_PAGE_ORIGINS = 20;
export const MAX_PAGE_LINKS = 150;
export const MAX_EXCLUSIONS = 100;
export const LINK_PERMISSIONS = {
  permissions: ['tabs', 'scripting'] as ('tabs' | 'scripting')[],
  origins: ['http://*/*', 'https://*/*'],
};
export const LINK_BATCH_REQUEST = 'phishguard:links:batch';
export const LINK_START = 'phishguard:links:start';
export const LINK_STOP = 'phishguard:links:stop';
export interface LinkBatchRequest {
  type: typeof LINK_BATCH_REQUEST;
  token: string;
  origins: string[];
}
export interface LinkResult {
  origin: string;
  reply: AnalysisReply;
}
export type LinkBatchReply =
  { ok: true; items: LinkResult[] } | Extract<AnalysisReply, { ok: false }>;

export function normalizedOrigins(values: Iterable<string>, limit = MAX_PAGE_ORIGINS): string[] {
  const origins = new Set<string>();
  for (const value of values) {
    const parsed = normalizeOrigin(value);
    if (parsed.ok) origins.add(parsed.origin);
    if (origins.size >= limit) break;
  }
  return [...origins];
}

export function exclusionsFromStorage(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return normalizedOrigins(
    value.slice(0, MAX_EXCLUSIONS).filter((entry): entry is string => typeof entry === 'string'),
    MAX_EXCLUSIONS,
  );
}

export function parseLinkBatch(value: unknown): LinkBatchRequest | undefined {
  if (!value || typeof value !== 'object') return;
  const data = value as Record<string, unknown>;
  if (
    data.type !== LINK_BATCH_REQUEST ||
    typeof data.token !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(data.token) ||
    !Array.isArray(data.origins) ||
    data.origins.length > MAX_PAGE_ORIGINS
  )
    return;
  const origins: string[] = [];
  for (const candidate of data.origins) {
    if (typeof candidate !== 'string' || candidate.length > 2048) return;
    const parsed = normalizeOrigin(candidate);
    // The background must NEVER receive paths, credentials, query or fragment.
    if (!parsed.ok || parsed.origin !== candidate) return;
    if (!origins.includes(candidate)) origins.push(candidate);
  }
  return { type: LINK_BATCH_REQUEST, token: data.token, origins };
}

export async function analyzeLinkBatch(
  origins: readonly string[],
  analyze: (origin: string, signal: AbortSignal) => Promise<CoordinatedAnalysis>,
  signal: AbortSignal,
  permitted: () => Promise<boolean>,
): Promise<LinkBatchReply> {
  const items: LinkResult[] = [];
  for (const origin of normalizedOrigins(origins)) {
    if (signal.aborted || !(await permitted()) || signal.aborted)
      return { ok: false, translationKey: 'errors.unexpected' };
    try {
      const { result, source } = await analyze(origin, signal);
      if (signal.aborted) return { ok: false, translationKey: 'errors.unexpected' };
      items.push({ origin, reply: { ok: true, result, source } });
    } catch (error) {
      if (signal.aborted) return { ok: false, translationKey: 'errors.unexpected' };
      items.push({ origin, reply: toAnalysisErrorReply(error) });
      // Do not hammer an unavailable API; unprocessed links have no verdict.
      break;
    }
  }
  return { ok: true, items };
}
