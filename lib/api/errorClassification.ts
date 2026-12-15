import { StorageDeadlineError } from '../storage/storageDeadline';
import type { AnalysisReply } from '../analysis/analysisMessages';
import { AnalysisApiError } from './analysisContract';

export type AnalysisErrorKind =
  | 'cancelled'
  | 'connection'
  | 'timeout'
  | 'cooldown'
  | 'rate_limited'
  | 'model_unavailable'
  | 'server'
  | 'authorization'
  | 'http_client'
  | 'http_other'
  | 'invalid_url'
  | 'unsupported_url'
  | 'invalid_response'
  | 'storage'
  | 'unknown';

export type BreakerAction = 'ignore' | 'count' | 'open';

type ErrorKey =
  | 'errors.connection'
  | 'errors.timeout'
  | 'errors.cooldown'
  | 'errors.modelUnavailable'
  | 'errors.http'
  | 'errors.invalidUrl'
  | 'errors.unsupportedUrl'
  | 'errors.invalidResponse'
  | 'errors.unknownPrediction'
  | 'errors.invalidScore'
  | 'errors.unexpected';

export interface ClassifiedAnalysisError {
  readonly kind: AnalysisErrorKind;
  readonly translationKey: ErrorKey;
  readonly breakerAction: BreakerAction;
  /** A later caller may recover; this never schedules or authorizes an automatic retry. */
  readonly retryable: boolean;
  readonly status?: number;
}

function failure(
  kind: AnalysisErrorKind,
  translationKey: ErrorKey,
  breakerAction: BreakerAction = 'ignore',
  retryable = false,
  status?: number,
): ClassifiedAnalysisError {
  return { kind, translationKey, breakerAction, retryable, status };
}

/** Classify trusted local error types, not raw server messages or arbitrary objects. */
export function classifyAnalysisError(error: unknown): ClassifiedAnalysisError {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return failure('cancelled', 'errors.unexpected');
  }
  if (error instanceof StorageDeadlineError) return failure('storage', 'errors.unexpected');
  if (!(error instanceof AnalysisApiError)) return failure('unknown', 'errors.unexpected');

  switch (error.translationKey) {
    case 'errors.connection':
      return failure('connection', 'errors.connection', 'count', true);
    case 'errors.timeout':
      return failure('timeout', 'errors.timeout', 'count', true);
    case 'errors.cooldown':
      return failure('cooldown', 'errors.cooldown', 'ignore', true);
    case 'errors.modelUnavailable':
      return failure('model_unavailable', 'errors.modelUnavailable', 'open', true);
    case 'errors.invalidUrl':
      return failure('invalid_url', 'errors.invalidUrl');
    case 'errors.unsupportedUrl':
      return failure('unsupported_url', 'errors.unsupportedUrl');
    case 'errors.invalidResponse':
    case 'errors.unknownPrediction':
    case 'errors.invalidScore':
      return failure('invalid_response', error.translationKey);
    case 'errors.http': {
      const status = error.interpolation?.status;
      if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599) {
        return failure('unknown', 'errors.unexpected');
      }
      if (status === 429) return failure('rate_limited', 'errors.http', 'open', true, status);
      if (status === 503) return failure('model_unavailable', 'errors.http', 'open', true, status);
      if (status >= 500) return failure('server', 'errors.http', 'count', true, status);
      if (status === 401 || status === 403) {
        return failure('authorization', 'errors.http', 'ignore', false, status);
      }
      return failure(
        status >= 400 ? 'http_client' : 'http_other',
        'errors.http',
        'ignore',
        false,
        status,
      );
    }
    default:
      return failure('unknown', 'errors.unexpected');
  }
}

/** Keep the existing IPC schema. Never forward causes, arbitrary keys or interpolation fields. */
export function toAnalysisErrorReply(error: unknown): Extract<AnalysisReply, { ok: false }> {
  const { translationKey, status } = classifyAnalysisError(error);
  return translationKey === 'errors.http' && status !== undefined
    ? { ok: false, translationKey, interpolation: { status } }
    : { ok: false, translationKey };
}
