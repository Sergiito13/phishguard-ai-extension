import type { AnalysisReply } from './analysisMessages';
import { normalizeOrigin } from './normalizeOrigin';

const ERROR_KEYS = new Set([
  'errors.timeout',
  'errors.cooldown',
  'errors.invalidUrl',
  'errors.unsupportedUrl',
  'errors.connection',
  'errors.modelUnavailable',
  'errors.http',
  'errors.invalidResponse',
  'errors.unknownPrediction',
  'errors.invalidScore',
  'errors.unexpected',
]);

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function probability(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** Validate the wire reply and return only fields from the trusted schema. */
export function parseAnalysisReply(
  value: unknown,
  expectedOrigin: string,
): AnalysisReply | undefined {
  if (!record(value)) return;
  if (value.ok === true) {
    const { result, source } = value;
    const expected = normalizeOrigin(expectedOrigin);
    if (
      !expected.ok ||
      expected.origin !== expectedOrigin ||
      (source !== 'cache' && source !== 'network' && source !== 'shared') ||
      !record(result) ||
      result.url !== expected.requestUrl ||
      (result.prediction !== 'not_flagged' && result.prediction !== 'potential_phishing') ||
      !probability(result.phishing_score) ||
      !probability(result.threshold) ||
      typeof result.calibrated !== 'boolean' ||
      typeof result.model_version !== 'string' ||
      !result.model_version.trim() ||
      typeof result.features_analyzed !== 'number' ||
      !Number.isSafeInteger(result.features_analyzed) ||
      result.features_analyzed < 0
    )
      return;
    return {
      ok: true,
      source,
      result: {
        url: expected.requestUrl,
        prediction: result.prediction,
        phishing_score: result.phishing_score,
        threshold: result.threshold,
        calibrated: result.calibrated,
        model_version: result.model_version,
        features_analyzed: result.features_analyzed,
      },
    };
  }
  if (value.ok !== false) return;
  const { translationKey, interpolation } = value;
  if (typeof translationKey !== 'string' || !ERROR_KEYS.has(translationKey)) return;
  if (translationKey === 'errors.http') {
    if (!record(interpolation) || Object.keys(interpolation).length !== 1) return;
    const { status } = interpolation;
    if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599)
      return;
    return { ok: false, translationKey, interpolation: { status } };
  }
  if (interpolation !== undefined) return;
  return { ok: false, translationKey };
}
