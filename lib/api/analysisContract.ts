export const API_BASE_URL = 'http://127.0.0.1:8000/api/v1';

/** Fixed transport policy for local API requests, separate from application caches. */
export const API_PRIVACY_OPTIONS = {
  credentials: 'omit',
  cache: 'no-store',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
} as const;

/** A stable error key allows UI messages to be translated after the request fails. */
export class AnalysisApiError extends Error {
  constructor(
    public readonly translationKey: string,
    public readonly interpolation?: Record<string, string | number>,
    options?: ErrorOptions,
  ) {
    super(translationKey, options);
    this.name = 'AnalysisApiError';
  }
}
