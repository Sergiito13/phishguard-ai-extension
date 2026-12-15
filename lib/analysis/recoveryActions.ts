import { classifyAnalysisError, type AnalysisErrorKind } from '../api/errorClassification';

export type PopupRecoveryState =
  | { status: 'idle' }
  | {
      status: 'error';
      translationKey: string;
      interpolation?: Record<string, string | number>;
      retryable: boolean;
    };

// These are local presentation keys, never part of the background wire contract.
const guidance: Partial<Record<AnalysisErrorKind, string>> = {
  cooldown: 'recovery.cooldown',
  rate_limited: 'recovery.rateLimited',
  model_unavailable: 'recovery.modelUnavailable',
  authorization: 'recovery.authorization',
  server: 'recovery.server',
  http_client: 'recovery.httpClient',
  invalid_response: 'recovery.invalidResponse',
};

/** Explain the next manual action without scheduling work or bypassing the breaker. */
export function planPopupRecovery(error: unknown): PopupRecoveryState {
  const failure = classifyAnalysisError(error);
  if (failure.kind === 'cancelled') return { status: 'idle' };

  const translationKey = guidance[failure.kind] ?? failure.translationKey;
  const state = {
    status: 'error' as const,
    translationKey,
    retryable: failure.retryable,
  };
  // Model-unavailable guidance is shared by HTTP 503 and the status-free error.
  return failure.status !== undefined && failure.kind !== 'model_unavailable'
    ? { ...state, interpolation: { status: failure.status } }
    : state;
}

/** Reject a repeated start for the same live navigation before React renders again. */
export function shouldStartAnalysis<T>(
  context: T,
  pending: { context: T; controller: AbortController } | null,
): boolean {
  return !pending || pending.context !== context || pending.controller.signal.aborted;
}
