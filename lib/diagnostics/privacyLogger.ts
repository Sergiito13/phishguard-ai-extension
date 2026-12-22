import { classifyAnalysisError, type AnalysisErrorKind } from '../api/errorClassification';

const levels = {
  'background.badge-update-failed': 'debug',
  'background.warning-unavailable': 'debug',
  'background.notification-failed': 'warn',
  'background.analysis-failed': 'warn',
  'background.tab-inspection-failed': 'debug',
  'background.tab-read-failed': 'debug',
  'preferences.permission-repair-failed': 'warn',
  'history.write-failed': 'warn',
  'history.consent-read-failed': 'warn',
  'preferences.language-sync-failed': 'warn',
} as const;

export type DiagnosticEvent = keyof typeof levels;

/** Only this module owns the application console. A failed sink must not affect recovery. */
function emit(event: DiagnosticEvent, kind?: AnalysisErrorKind): void {
  try {
    const message = `[PhishGuard] ${event}${kind ? ` (${kind})` : ''}`;
    if (levels[event] === 'debug') console.debug(message);
    else console.warn(message);
  } catch {
    // Diagnostics are best effort and must never fail an operation.
  }
}

/** Fixed event codes only; no error, arbitrary message, or context parameter. */
export function logDiagnostic(event: DiagnosticEvent): void {
  // Check runtime callers too, without coercing an object or accessing its properties.
  if (typeof event !== 'string' || !Object.hasOwn(levels, event)) return;
  emit(event);
}

/** The classifier produces a closed local category, never an exception message or URL. */
export function logAnalysisFailure(error: unknown): void {
  let kind: AnalysisErrorKind = 'unknown';
  try {
    kind = classifyAnalysisError(error).kind;
  } catch {
    // An unexpected error object may throw during classification.
  }
  emit('background.analysis-failed', kind);
}
