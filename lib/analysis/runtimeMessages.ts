import { normalizeOrigin } from './normalizeOrigin';
import { isWarningId, type WarningIdentity } from './warningDismissal';
import { parseHistoryContext, type HistoryContext, type HistoryRequest } from '../history/historyAccess';
import { isHistoryRetentionDays } from '../history/historyRetention';

export type { HistoryRequest } from '../history/historyAccess';

export type RuntimeMessage =
  | { kind: 'history'; request: HistoryRequest | undefined }
  | { kind: 'cache-clear'; context: HistoryContext | undefined }
  | { kind: 'data-reset'; context: HistoryContext | undefined }
  | ({ kind: 'warning-dismiss' } & WarningIdentity);

/** Validate untrusted message data before dispatching to any handler. */
export function parseRuntimeMessage(value: unknown): RuntimeMessage | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const data = value as Record<string, unknown>;
  const type = data.type;
  if (typeof type !== 'string') return;

  if (type === 'phishguard:data:reset') {
    return { kind: 'data-reset', context: parseHistoryContext(data.context) };
  }

  if (type === 'phishguard:cache:clear') {
    return { kind: 'cache-clear', context: parseHistoryContext(data.context) };
  }

  if (type.startsWith('phishguard:history:')) {
    const context = parseHistoryContext(data.context);
    let request: HistoryRequest | undefined;
    if (context) {
      switch (type) {
        case 'phishguard:history:enable':
          if (typeof data.enabled === 'boolean') request = { type, context, enabled: data.enabled };
          break;
        case 'phishguard:history:retention':
          if (isHistoryRetentionDays(data.days)) request = { type, context, days: data.days };
          break;
        case 'phishguard:history:remove':
          if (typeof data.id === 'string') request = { type, context, id: data.id };
          break;
        case 'phishguard:history:clear':
        case 'phishguard:history:read':
          request = { type, context };
          break;
      }
    }
    // Preserve the history channel's explicit failure reply for invalid requests.
    return { kind: 'history', request };
  }

  if (
    type === 'phishguard:warning-dismiss' &&
    typeof data.origin === 'string' &&
    isWarningId(data.warningId)
  ) {
    const normalized = normalizeOrigin(data.origin);
    if (!normalized.ok || normalized.origin !== data.origin) return;
    return { kind: 'warning-dismiss', origin: normalized.origin, warningId: data.warningId };
  }
}
