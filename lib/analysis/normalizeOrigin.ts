export type OriginNormalizationResult =
  | { ok: true; origin: string; hostname: string; requestUrl: string }
  | { ok: false; reason: 'invalid_url' | 'unsupported_protocol' };

/** Strip credentials, paths, queries and fragments before analysis. */
export function normalizeOrigin(rawUrl: string): OriginNormalizationResult {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { ok: false, reason: 'unsupported_protocol' };
  }
  return {
    ok: true,
    origin: parsedUrl.origin,
    hostname: parsedUrl.hostname,
    requestUrl: `${parsedUrl.origin}/`,
  };
}
