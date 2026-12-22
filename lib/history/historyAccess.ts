import type { HistorySnapshot } from './analysisHistorySync';
import { isHistoryRetentionDays, type HistoryRetentionDays } from './historyRetention';

export interface HistoryContext {
  tabId: number;
  windowId: number;
}

export type HistoryCommand =
  | { type: 'phishguard:history:read' }
  | { type: 'phishguard:history:enable'; enabled: boolean }
  | { type: 'phishguard:history:remove'; id: string }
  | { type: 'phishguard:history:clear' }
  | { type: 'phishguard:history:retention'; days: HistoryRetentionDays };
export type HistoryRequest = HistoryCommand & { context: HistoryContext };

export type HistoryTab = { id?: number; windowId?: number; active?: boolean; incognito?: boolean };
export type HistorySender = { id?: string; url?: string; tab?: unknown };

type HistoryOperations = {
  read: () => Promise<HistorySnapshot>;
  setEnabled: (enabled: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
  clear: () => Promise<void>;
  setRetentionDays?: (days: HistoryRetentionDays) => Promise<void>;
};

export type HistoryReply = { ok: false } | { ok: true } | { ok: true; history: HistorySnapshot };

function validId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function parseHistoryContext(value: unknown): HistoryContext | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { tabId, windowId } = value as Record<string, unknown>;
  if (!validId(tabId) || !validId(windowId)) return;
  return { tabId, windowId };
}

/** A spanning extension can report a normal process even for a private tab. */
export function regularHistoryContext(
  tab: HistoryTab | undefined,
  privateProcess?: boolean,
): HistoryContext | undefined {
  if (privateProcess === true || tab?.incognito !== false || tab.active !== true) return;
  if (!validId(tab.id) || !validId(tab.windowId)) return;
  return { tabId: tab.id, windowId: tab.windowId };
}

export function matchesHistoryContext(
  context: HistoryContext,
  tab: HistoryTab | undefined,
  privateProcess?: boolean,
): boolean {
  const current = regularHistoryContext(tab, privateProcess);
  return current?.tabId === context.tabId && current.windowId === context.windowId;
}

export function isPopupSender(
  sender: HistorySender,
  extensionId: string,
  popupUrl: string,
): boolean {
  return !!extensionId && sender.id === extensionId &&
    sender.tab === undefined && sender.url === popupUrl;
}

/** Guard every history operation at the background boundary, not just in the UI. */
export async function handleHistoryRequest(
  request: HistoryRequest,
  sender: HistorySender,
  extensionId: string,
  popupUrl: string,
  activeTab: () => Promise<HistoryTab | undefined>,
  operations: HistoryOperations,
): Promise<HistoryReply> {
  if (!isPopupSender(sender, extensionId, popupUrl)) return { ok: false };
  try {
    if (!matchesHistoryContext(request.context, await activeTab())) return { ok: false };
    switch (request.type) {
      case 'phishguard:history:read': {
        const history = await operations.read();
        // Never return a snapshot after the active context has changed.
        if (!matchesHistoryContext(request.context, await activeTab())) return { ok: false };
        return { ok: true, history };
      }
      case 'phishguard:history:enable':
        await operations.setEnabled(request.enabled);
        break;
      case 'phishguard:history:retention':
        if (!isHistoryRetentionDays(request.days) || !operations.setRetentionDays) return { ok: false };
        await operations.setRetentionDays(request.days);
        break;
      case 'phishguard:history:remove':
        await operations.remove(request.id);
        break;
      case 'phishguard:history:clear':
        await operations.clear();
        break;
    }
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
