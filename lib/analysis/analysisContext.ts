import {
  makeAnalysisMessage,
  parseAnalysisMessage,
  type AnalysisMessage,
} from './analysisMessages';
import { normalizeOrigin } from './normalizeOrigin';

export interface NavigationContext {
  tabId: number;
  origin: string;
}

export type BoundAnalysisMessage = AnalysisMessage & { tabId: number };

function validTabId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function makeBoundAnalysisMessage(
  tabId: number,
  url: string,
  forceRefresh = false,
): BoundAnalysisMessage | undefined {
  const message = makeAnalysisMessage(url, forceRefresh);
  return validTabId(tabId) && message ? { ...message, tabId } : undefined;
}

export function parseBoundAnalysisMessage(value: unknown): BoundAnalysisMessage | undefined {
  const message = parseAnalysisMessage(value);
  if (!message) return;
  const { tabId } = value as { tabId?: unknown };
  return validTabId(tabId) ? { ...message, tabId } : undefined;
}

export function matchesNavigation(
  context: NavigationContext,
  tab: { id?: number; url?: string; active?: boolean } | undefined,
): boolean {
  if (!tab || tab.id !== context.tabId || tab.active !== true || !tab.url) return false;
  const normalized = normalizeOrigin(tab.url);
  return normalized.ok && normalized.origin === context.origin;
}

/** Unknown or contradictory browser metadata must never enter the regular scope. */
export function analysisPrivacy(
  tab: { incognito?: boolean } | undefined,
  privateProcess?: boolean,
): boolean | undefined {
  if (tab?.incognito === true) return true;
  if (tab?.incognito === false && privateProcess !== true) return false;
}

/** Bind the recheck to the initially verified window and privacy mode. */
export function matchesScopedNavigation(
  context: NavigationContext,
  tab: {
    id?: number;
    url?: string;
    active?: boolean;
    windowId?: number;
    incognito?: boolean;
  } | undefined,
  windowId: number | undefined,
  incognito: boolean | undefined,
  privateProcess?: boolean,
): boolean {
  return (
    validTabId(windowId) &&
    incognito !== undefined &&
    tab?.windowId === windowId &&
    analysisPrivacy(tab, privateProcess) === incognito &&
    matchesNavigation(context, tab)
  );
}

/** A newer refresh invalidates every earlier asynchronous tab query. */
export class NavigationRevision {
  private revision = 0;
  next(): number {
    return ++this.revision;
  }
  isCurrent(revision: number): boolean {
    return this.revision === revision;
  }
}
