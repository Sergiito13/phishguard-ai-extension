export const API_BASE_URL = 'http://127.0.0.1:8000/api/v1';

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
