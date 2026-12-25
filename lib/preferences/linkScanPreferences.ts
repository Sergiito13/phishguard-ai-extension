import { normalizeOrigin } from '../analysis/normalizeOrigin';

export const LINK_SCAN_ENABLED = 'phishguard:pageLinkScanEnabled';
export const LINK_SCAN_EXCLUSIONS = 'phishguard:pageLinkScanExclusions';
export const MAX_PAGE_ORIGINS = 20;
export const MAX_PAGE_LINKS = 150;
export const MAX_EXCLUSIONS = 100;
export const LINK_PERMISSIONS = {
  permissions: ['tabs', 'scripting'] as ('tabs' | 'scripting')[],
  origins: ['http://*/*', 'https://*/*'],
};
export function normalizedOrigins(values: Iterable<string>, limit = MAX_PAGE_ORIGINS): string[] {
  if (limit <= 0) return [];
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
