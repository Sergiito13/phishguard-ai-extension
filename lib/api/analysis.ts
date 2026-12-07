import type { AnalysisRequest, AnalysisResponse } from '../../types/analysis';
import { normalizeOrigin } from '../analysis/normalizeOrigin';

export const API_BASE_URL = 'http://127.0.0.1:8000/api/v1';
export const ANALYSIS_TIMEOUT_MS = 15_000;
export const FAILURE_COOLDOWN_MS = 15_000;
const FAILURE_LIMIT = 3;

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

function cancelled(): DOMException {
  return new DOMException('Analysis cancelled', 'AbortError');
}

function probability(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function validateResponse(value: unknown, origin: string, requestUrl: string): AnalysisResponse {
  if (!value || typeof value !== 'object') throw new AnalysisApiError('errors.invalidResponse');
  const result = value as Record<string, unknown>;
  if (result.prediction !== 'not_flagged' && result.prediction !== 'potential_phishing') {
    throw new AnalysisApiError('errors.unknownPrediction');
  }
  if (!probability(result.phishing_score)) throw new AnalysisApiError('errors.invalidScore');
  const returnedOrigin = typeof result.url === 'string' ? normalizeOrigin(result.url) : undefined;
  if (
    !returnedOrigin?.ok ||
    returnedOrigin.origin !== origin ||
    !probability(result.threshold) ||
    typeof result.calibrated !== 'boolean' ||
    typeof result.model_version !== 'string' ||
    !result.model_version.trim() ||
    typeof result.features_analyzed !== 'number' ||
    !Number.isSafeInteger(result.features_analyzed) ||
    result.features_analyzed < 0
  )
    throw new AnalysisApiError('errors.invalidResponse');
  return {
    url: requestUrl,
    prediction: result.prediction,
    phishing_score: result.phishing_score,
    threshold: result.threshold,
    calibrated: result.calibrated,
    model_version: result.model_version,
    features_analyzed: result.features_analyzed,
  };
}

function isTransient(error: unknown): boolean {
  if (!(error instanceof AnalysisApiError)) return false;
  const status = error.interpolation?.status;
  return (
    ['errors.connection', 'errors.timeout', 'errors.modelUnavailable'].includes(
      error.translationKey,
    ) ||
    (error.translationKey === 'errors.http' &&
      typeof status === 'number' &&
      (status === 429 || status >= 500))
  );
}

/** Shared, memory-only backend protection. Cache hits bypass this client. */
export function createAnalysisClient(now: () => number = Date.now) {
  let failures = 0;
  let blockedUntil = 0;
  let probing = false;
  let generation = 0;

  return async function analyze(url: string, signal?: AbortSignal): Promise<AnalysisResponse> {
    if (signal?.aborted) throw cancelled();
    const normalized = normalizeOrigin(url);
    if (!normalized.ok) {
      throw new AnalysisApiError(
        normalized.reason === 'invalid_url' ? 'errors.invalidUrl' : 'errors.unsupportedUrl',
      );
    }
    if (now() < blockedUntil || probing) throw new AnalysisApiError('errors.cooldown');
    const isProbe = blockedUntil !== 0;
    if (isProbe) probing = true;
    const currentGeneration = generation;
    const controller = new AbortController();
    let rejectStop: (reason: unknown) => void = () => undefined;
    const stop = new Promise<never>((_, reject) => {
      rejectStop = reject;
    });
    const onAbort = () => {
      rejectStop(cancelled());
      controller.abort();
    };
    const timer = setTimeout(() => {
      rejectStop(new AnalysisApiError('errors.timeout'));
      controller.abort();
    }, ANALYSIS_TIMEOUT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();

    const request = async (): Promise<AnalysisResponse> => {
      const body: AnalysisRequest = { url: normalized.requestUrl };
      let response: Response;
      try {
        response = await fetch(`${API_BASE_URL}/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted) throw cancelled();
        throw new AnalysisApiError('errors.connection', undefined, { cause: error });
      }
      if (!response.ok) {
        if (response.status === 422) throw new AnalysisApiError('errors.invalidUrl');
        if (response.status === 503) throw new AnalysisApiError('errors.modelUnavailable');
        throw new AnalysisApiError('errors.http', { status: response.status });
      }
      let value: unknown;
      try {
        value = await response.json();
      } catch {
        if (controller.signal.aborted) throw cancelled();
        throw new AnalysisApiError('errors.invalidResponse');
      }
      return validateResponse(value, normalized.origin, normalized.requestUrl);
    };
    try {
      const result = await Promise.race([stop, request()]);
      if (signal?.aborted) throw cancelled();
      if (generation === currentGeneration) {
        failures = 0;
        blockedUntil = 0;
      }
      return result;
    } catch (error) {
      if (!signal?.aborted && generation === currentGeneration) {
        if (isTransient(error)) {
          failures++;
          if (
            isProbe ||
            failures >= FAILURE_LIMIT ||
            (error instanceof AnalysisApiError &&
              (error.translationKey === 'errors.modelUnavailable' ||
                error.interpolation?.status === 429))
          ) {
            blockedUntil = now() + FAILURE_COOLDOWN_MS;
            generation++;
          }
        } else if (isProbe) {
          // A malformed response must not reopen the circuit as healthy.
          blockedUntil = now() + FAILURE_COOLDOWN_MS;
          generation++;
        }
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (isProbe) probing = false;
    }
  };
}

export const analyzeUrl = createAnalysisClient();
