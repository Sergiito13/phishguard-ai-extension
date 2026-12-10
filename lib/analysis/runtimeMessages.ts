import { normalizeOrigin } from './normalizeOrigin';
import { isWarningId, type WarningIdentity } from './warningDismissal';

export type HistoryRequest =
  | { type: 'phishguard:history:enable'; enabled: boolean }
  | { type: 'phishguard:history:remove'; id: string }
  | { type: 'phishguard:history:clear' };

export type RuntimeMessage =
  | { kind: 'history'; request: HistoryRequest | undefined }
  | ({ kind: 'warning-dismiss' } & WarningIdentity);

/** Validate untrusted message data before dispatching to any handler. */
export function parseRuntimeMessage(value: unknown): RuntimeMessage | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const data = value as Record<string, unknown>;
  const type = data.type;
  if (typeof type !== 'string') return;

  if (type.startsWith('phishguard:history:')) {
    let request: HistoryRequest | undefined;
    switch (type) {
      case 'phishguard:history:enable':
        if (typeof data.enabled === 'boolean') request = { type, enabled: data.enabled };
        break;
      case 'phishguard:history:remove':
        if (typeof data.id === 'string') request = { type, id: data.id };
        break;
      case 'phishguard:history:clear':
        request = { type };
        break;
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
