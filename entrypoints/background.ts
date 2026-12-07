import { browser } from 'wxt/browser';

import { AnalysisApiError } from '../lib/api/analysis';
import { AnalysisCoordinator } from '../lib/analysis/analysisCoordinator';
import { AnalysisLifecycle } from '../lib/analysis/analysisLifecycle';
import { SessionCache } from '../lib/analysis/sessionCache';
import { normalizeOrigin } from '../lib/analysis/normalizeOrigin';
import type { AnalysisReply } from '../lib/analysis/analysisMessages';
import { matchesNavigation, parseBoundAnalysisMessage } from '../lib/analysis/analysisContext';
import { ANALYSIS_PORT, serveAnalysisPort } from '../lib/analysis/analysisPort';
import type { AnalysisResponse } from '../types/analysis';
import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  HISTORY_LIMIT,
  parseHistoryEntries,
  toHistoryEntry,
  isRecentHistoryDuplicate,
} from '../lib/history/analysisHistory';
import {
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
  INTERFACE_LANGUAGE_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
} from '../lib/preferences/analysisPreferences';
import es from '../i18n/locales/es.json';
import en from '../i18n/locales/en.json';

// A badge is scoped to a browser TAB, not globally to all websites.
// This bridge supports Chrome MV3 (action) and Firefox MV2 (browserAction).
type BadgeAction = {
  setBadgeText(details: { text: string; tabId?: number }): Promise<void>;
  setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void>;
  setTitle(details: { title: string; tabId?: number }): Promise<void>;
};

function getBadgeAction(): BadgeAction | undefined {
  const api = browser as unknown as { action?: BadgeAction; browserAction?: BadgeAction };
  return api.action ?? api.browserAction;
}

interface CachedClassification {
  threat: boolean;
  score?: number;
  threshold?: number;
  modelVersion?: string;
  calibrated?: boolean;
}

// In-memory only; MV3 may clear these when the service worker sleeps.
const SUCCESS_TTL_MS = 10 * 60 * 1000;

const MAX_ALERTED_ORIGINS = 100;

export default defineBackground(() => {
  const cache = new SessionCache(browser.storage.session);
  const coordinator = new AnalysisCoordinator(cache);
  const ready = cache.initialize();
  const notifiedOrigins = new Map<string, number>();
  const notifyingOrigins = new Set<string>();
  const lifecycle = new AnalysisLifecycle();
  const badgeTabIds = new Set<number>();
  const inPageTabIds = new Set<number>();
  const dismissedOnTab = new Map<number, string>();

  // Popup and background share ONE serialized writer for local history.
  // Without this queue, concurrent read-modify-write cycles can race.
  let historyQueue: Promise<void> = Promise.resolve();

  function queueHistoryMutation(operation: () => Promise<void>): Promise<void> {
    const next = historyQueue.then(operation);
    historyQueue = next.catch((error: unknown) => {
      console.error('[PhishGuard] History mutation failed:', error);
    });
    return next;
  }

  async function recordLocalHistory(result: AnalysisResponse): Promise<void> {
    const stored = await browser.storage.local.get([HISTORY_ENABLED_KEY, HISTORY_ENTRIES_KEY]);
    // Do not store anything if the user did not explicitly enable local history.
    if (stored[HISTORY_ENABLED_KEY] !== true) return;

    const entries = parseHistoryEntries(stored[HISTORY_ENTRIES_KEY]);
    const candidate = toHistoryEntry(result);
    if (entries.some((entry) => isRecentHistoryDuplicate(candidate, entry))) {
      // Also compact any duplicates saved before this update.
      if (
        Array.isArray(stored[HISTORY_ENTRIES_KEY]) &&
        stored[HISTORY_ENTRIES_KEY].length !== entries.length
      ) {
        await browser.storage.local.set({ [HISTORY_ENTRIES_KEY]: entries });
      }
      return;
    }

    await browser.storage.local.set({
      [HISTORY_ENTRIES_KEY]: [candidate, ...entries].slice(0, HISTORY_LIMIT),
    });
  }

  async function removeLocalHistoryEntry(id: string): Promise<void> {
    const stored = await browser.storage.local.get(HISTORY_ENTRIES_KEY);
    const entries = parseHistoryEntries(stored[HISTORY_ENTRIES_KEY]);
    await browser.storage.local.set({
      [HISTORY_ENTRIES_KEY]: entries.filter((entry) => entry.id !== id),
    });
  }

  function replyToHistoryMutation(operation: () => Promise<void>) {
    return queueHistoryMutation(operation).then(
      () => ({ ok: true }),
      (error: unknown) => {
        console.error('[PhishGuard] History request failed:', error);
        return { ok: false };
      },
    );
  }

  function wasRecentlyNotified(origin: string) {
    const expiry = notifiedOrigins.get(origin);
    return expiry !== undefined && expiry > Date.now();
  }

  function rememberNotification(origin: string) {
    notifiedOrigins.delete(origin);
    notifiedOrigins.set(origin, Date.now() + SUCCESS_TTL_MS);
    while (notifiedOrigins.size > MAX_ALERTED_ORIGINS) {
      const oldest = notifiedOrigins.keys().next().value;
      if (oldest === undefined) break;
      notifiedOrigins.delete(oldest);
    }
  }

  async function setTabBadge(tabId: number, threat: boolean, hostname?: string) {
    const action = getBadgeAction();
    if (!action) return;

    try {
      await action.setBadgeText({ tabId, text: threat ? '!' : '' });
      if (threat) {
        badgeTabIds.add(tabId);
        await action.setBadgeBackgroundColor({ tabId, color: '#D74B60' });
        await action.setTitle({
          tabId,
          title: `PhishGuard AI â€” posible phishing (experimental): ${hostname ?? ''}`,
        });
      } else {
        badgeTabIds.delete(tabId);
        await action.setTitle({ tabId, title: 'PhishGuard AI' });
      }
    } catch (error) {
      // A tab may have closed while its badge was being updated.
      console.debug('[PhishGuard] Could not update tab badge:', error);
    }
  }

  async function clearAllBadges() {
    const tabIds = [...badgeTabIds];
    badgeTabIds.clear();
    await Promise.all(tabIds.map((tabId) => setTabBadge(tabId, false)));
  }

  async function hideWarning(tabId: number) {
    inPageTabIds.delete(tabId);
    try {
      await browser.tabs.sendMessage(tabId, { type: 'phishguard:warning-hide' });
    } catch {
      // The script may be absent, or the tab may have navigated away.
    }
  }

  function hideAllWarnings() {
    const tabIds = [...inPageTabIds];
    inPageTabIds.clear();
    void Promise.all(tabIds.map((id) => hideWarning(id)));
  }

  function currentWarningMessages() {
    return browser.storage.local.get(INTERFACE_LANGUAGE_KEY).then((stored) => {
      const preferred = stored[INTERFACE_LANGUAGE_KEY];
      const code = typeof preferred === 'string' ? preferred : browser.i18n.getUILanguage();
      return code.toLowerCase().startsWith('es') ? es.inPageAlert : en.inPageAlert;
    });
  }

  async function showInPageWarning(
    tabId: number,
    origin: string,
    cached: CachedClassification,
    signal: AbortSignal,
  ) {
    if (signal.aborted || !cached.threat || dismissedOnTab.get(tabId) === origin) return;
    if (!(await isStillCurrent(tabId, origin))) return;

    const [stored, granted] = await Promise.all([
      browser.storage.local.get([BACKGROUND_ANALYSIS_ENABLED_KEY, IN_PAGE_WARNINGS_ENABLED_KEY]),
      browser.permissions.contains({
        permissions: ['scripting'],
        origins: ['http://*/*', 'https://*/*'],
      }),
    ]);
    if (
      !granted ||
      stored[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true ||
      stored[IN_PAGE_WARNINGS_ENABLED_KEY] !== true ||
      !(await isStillCurrent(tabId, origin))
    )
      return;

    // Script is built by WXT but not registered globally. Only flagged tabs receive it.
    try {
      await browser.scripting.executeScript({
        target: { tabId, allFrames: false },
        files: ['/content-scripts/phishguard-warning.js'],
      });
      if (!(await isStillCurrent(tabId, origin))) return;
      const texts = await currentWarningMessages();
      if (dismissedOnTab.get(tabId) === origin) return;
      // Recheck opt-in so a rapid switch-off cannot result in a new warning.
      const latest = await browser.storage.local.get([
        BACKGROUND_ANALYSIS_ENABLED_KEY,
        IN_PAGE_WARNINGS_ENABLED_KEY,
      ]);
      if (
        latest[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true ||
        latest[IN_PAGE_WARNINGS_ENABLED_KEY] !== true
      )
        return;

      if (
        signal.aborted ||
        !(await isStillCurrent(tabId, origin)) ||
        signal.aborted ||
        dismissedOnTab.get(tabId) === origin
      )
        return;
      await browser.tabs.sendMessage(tabId, {
        type: 'phishguard:warning-show',
        payload: {
          origin,
          hostname: new URL(origin).hostname,
          score: cached.score ?? null,
          threshold: cached.threshold ?? null,
          modelVersion: cached.modelVersion ?? null,
          calibrated: cached.calibrated ?? false,
          texts,
          language: browser.i18n.getUILanguage(),
        },
      });
      inPageTabIds.add(tabId);
    } catch (error) {
      // E.g. DNS error pages, browser internal pages, sites where injection is blocked.
      console.debug('[PhishGuard] In-page warning not available:', error);
    }
  }

  function stopBackgroundAnalysis() {
    lifecycle.cancelAll();
    notifiedOrigins.clear();
    void clearAllBadges();
    hideAllWarnings();
  }

  async function isStillCurrent(tabId: number, origin: string) {
    try {
      const tab = await browser.tabs.get(tabId);
      if (!tab.active || tab.incognito || !tab.url) return false;
      const current = new URL(tab.url);
      return current.origin === origin;
    } catch {
      return false;
    }
  }

  async function updateCurrentTabBadge(
    tabId: number,
    origin: string,
    threat: boolean,
    signal: AbortSignal,
  ) {
    if (signal.aborted || !(await isStillCurrent(tabId, origin)) || signal.aborted) return;
    await setTabBadge(tabId, threat, new URL(origin).hostname);
  }

  async function notifyThreat(tabId: number, origin: string, signal: AbortSignal) {
    if (wasRecentlyNotified(origin) || notifyingOrigins.has(origin)) return;
    notifyingOrigins.add(origin);
    try {
      await deliverThreatNotification(tabId, origin, signal);
    } finally {
      notifyingOrigins.delete(origin);
    }
  }

  async function deliverThreatNotification(tabId: number, origin: string, signal: AbortSignal) {
    if (!(await isStillCurrent(tabId, origin))) return;

    const [stored, hasPermission] = await Promise.all([
      browser.storage.local.get([
        BACKGROUND_ANALYSIS_ENABLED_KEY,
        THREAT_NOTIFICATIONS_ENABLED_KEY,
        INTERFACE_LANGUAGE_KEY,
      ]),
      browser.permissions.contains({ permissions: ['notifications'] }),
    ]);

    if (
      !hasPermission ||
      stored[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true ||
      stored[THREAT_NOTIFICATIONS_ENABLED_KEY] !== true ||
      !(await isStillCurrent(tabId, origin))
    ) {
      return;
    }

    const chosenLanguage = stored[INTERFACE_LANGUAGE_KEY];
    const browserLanguage = browser.i18n.getUILanguage();
    const language = typeof chosenLanguage === 'string' ? chosenLanguage : browserLanguage;
    const messages = language.toLowerCase().startsWith('es') ? es.threatAlert : en.threatAlert;
    const hostname = new URL(origin).hostname.slice(0, 60);

    try {
      if (signal.aborted || !(await isStillCurrent(tabId, origin)) || signal.aborted) return;
      await browser.notifications.create(`phishguard-threat-tab-${tabId}`, {
        type: 'basic',
        iconUrl: browser.runtime.getURL('/icons/128.png'),
        title: messages.title,
        message: messages.message.replace('{{hostname}}', hostname),
      });
      rememberNotification(origin);
    } catch (error) {
      console.warn('[PhishGuard] Could not display threat notification:', error);
    }
  }

  async function recordFresh(result: AnalysisResponse, source: string): Promise<void> {
    if (source !== 'network') return;
    await queueHistoryMutation(() => recordLocalHistory(result)).catch((error: unknown) => {
      console.warn('[PhishGuard] History write failed:', error);
    });
  }

  // Never analyze pages unless background analysis was explicitly enabled.
  async function analyzeActiveOrigin(rawUrl: string, tabId: number) {
    const normalized = normalizeOrigin(rawUrl);
    if (!normalized.ok) {
      lifecycle.cancel(tabId);
      await setTabBadge(tabId, false);
      return;
    }
    const { origin } = normalized;
    const context = lifecycle.begin(tabId, origin);
    if (!context) return;
    try {
      await ready;
      const [stored, hasTabsPermission] = await Promise.all([
        browser.storage.local.get(BACKGROUND_ANALYSIS_ENABLED_KEY),
        browser.permissions.contains({ permissions: ['tabs'] }),
      ]);
      if (
        context.signal.aborted ||
        stored[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true ||
        !hasTabsPermission ||
        !(await isStillCurrent(tabId, origin))
      )
        return;
      const { result, source } = await coordinator.analyze(origin, { signal: context.signal });
      await cache.flush();
      const latest = await browser.storage.local.get(BACKGROUND_ANALYSIS_ENABLED_KEY);
      if (context.signal.aborted || latest[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true) return;
      await recordFresh(result, source);
      if (
        !lifecycle.isCurrent(context) ||
        !(await isStillCurrent(tabId, origin)) ||
        !lifecycle.isCurrent(context)
      )
        return;
      const threat = result.prediction === 'potential_phishing';
      await updateCurrentTabBadge(tabId, origin, threat, context.signal);
      if (!lifecycle.isCurrent(context)) return;
      if (threat) {
        await notifyThreat(tabId, origin, context.signal);
        if (!lifecycle.isCurrent(context)) return;
        await showInPageWarning(
          tabId,
          origin,
          {
            threat,
            score: result.phishing_score,
            threshold: result.threshold,
            modelVersion: result.model_version,
            calibrated: result.calibrated,
          },
          context.signal,
        );
      } else if ((await isStillCurrent(tabId, origin)) && lifecycle.isCurrent(context)) {
        await hideWarning(tabId);
      }
    } catch (error) {
      if (!context.signal.aborted) console.warn('[PhishGuard] Background analysis failed:', error);
      // A failure is not a classification: never cache or display it as safe.
    } finally {
      lifecycle.finish(context);
    }
  }

  async function analyzePopup(message: unknown, signal: AbortSignal): Promise<AnalysisReply> {
    const request = parseBoundAnalysisMessage(message);
    if (!request) return { ok: false, translationKey: 'errors.invalidUrl' };
    const controller = new AbortController();
    const cancel = () => controller.abort();
    let windowId: number | undefined;
    const updated = (tabId: number, change: { url?: string; status?: string }) => {
      if (tabId === request.tabId && (change.url !== undefined || change.status === 'loading'))
        cancel();
    };
    const removed = (tabId: number) => {
      if (tabId === request.tabId) cancel();
    };
    const activated = (info: { tabId: number; windowId: number }) => {
      if (info.tabId !== request.tabId && (windowId === undefined || windowId === info.windowId))
        cancel();
    };
    const current = async () => {
      if (controller.signal.aborted) return false;
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      return !controller.signal.aborted && matchesNavigation(request, tab);
    };
    signal.addEventListener('abort', cancel, { once: true });
    browser.tabs.onUpdated.addListener(updated);
    browser.tabs.onRemoved.addListener(removed);
    browser.tabs.onActivated.addListener(activated);
    if (signal.aborted) cancel();
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!tab || !matchesNavigation(request, tab) || controller.signal.aborted) {
        return { ok: false, translationKey: 'errors.invalidUrl' };
      }
      windowId = tab.windowId;
      // Keep private-window requests out of shared cache and history.
      if (tab.incognito) {
        const { result, source } = await new AnalysisCoordinator().analyze(request.origin, {
          forceRefresh: true,
          signal: controller.signal,
        });
        if (!(await current())) return { ok: false, translationKey: 'errors.unexpected' };
        return { ok: true, result, source };
      }
      await ready;
      if (!(await current())) return { ok: false, translationKey: 'errors.unexpected' };
      const { result, source } = await coordinator.analyze(request.origin, {
        forceRefresh: request.forceRefresh,
        signal: controller.signal,
      });
      await cache.flush();
      if (!(await current())) return { ok: false, translationKey: 'errors.unexpected' };
      await recordFresh(result, source);
      if (!(await current())) return { ok: false, translationKey: 'errors.unexpected' };
      return { ok: true, result, source };
    } catch (error) {
      if (error instanceof AnalysisApiError) {
        return {
          ok: false,
          translationKey: error.translationKey,
          interpolation: error.interpolation,
        };
      }
      return { ok: false, translationKey: 'errors.unexpected' };
    } finally {
      signal.removeEventListener('abort', cancel);
      browser.tabs.onUpdated.removeListener(updated);
      browser.tabs.onRemoved.removeListener(removed);
      browser.tabs.onActivated.removeListener(activated);
    }
  }
  // Event listeners must be registered synchronously for Chrome MV3.
  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (tab.incognito) return;

    if (changeInfo.url) {
      lifecycle.cancel(tabId);
      const originalOrigin = dismissedOnTab.get(tabId);
      if (originalOrigin) {
        try {
          if (new URL(changeInfo.url).origin !== originalOrigin) dismissedOnTab.delete(tabId);
        } catch {
          dismissedOnTab.delete(tabId);
        }
      }
      void hideWarning(tabId);
      void setTabBadge(tabId, false);
      if (tab.active) void analyzeActiveOrigin(changeInfo.url, tabId);
    } else if (changeInfo.status === 'complete' && tab.active && tab.url) {
      void analyzeActiveOrigin(tab.url, tabId);
    }
  });

  browser.tabs.onActivated.addListener(({ tabId }) => {
    void (async () => {
      try {
        const [stored, permitted] = await Promise.all([
          browser.storage.local.get(BACKGROUND_ANALYSIS_ENABLED_KEY),
          browser.permissions.contains({ permissions: ['tabs'] }),
        ]);
        if (stored[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true || !permitted) return;
        const tab = await browser.tabs.get(tabId);
        if (tab.url && !tab.incognito) await analyzeActiveOrigin(tab.url, tabId);
      } catch (error) {
        console.debug('[PhishGuard] Could not inspect active tab:', error);
      }
    })();
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    lifecycle.cancel(tabId);
    badgeTabIds.delete(tabId);
    inPageTabIds.delete(tabId);
    dismissedOnTab.delete(tabId);
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== ANALYSIS_PORT) return;
    if (
      port.sender?.tab !== undefined ||
      port.sender?.url !== browser.runtime.getURL('/popup.html')
    ) {
      port.disconnect();
      return;
    }
    serveAnalysisPort(port, analyzePopup);
  });

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return;
    const data = message as {
      type?: string;
      origin?: unknown;
      result?: AnalysisResponse;
      enabled?: unknown;
      id?: unknown;
    };

    // Only the extension popup may request history writes, never content scripts.
    if (data.type?.startsWith('phishguard:history:')) {
      if (sender.tab !== undefined) {
        sendResponse({ ok: false });
        return false;
      }

      let mutation: (() => Promise<void>) | undefined;
      switch (data.type) {
        case 'phishguard:history:record': {
          const result = data.result;
          if (result && typeof result === 'object') {
            mutation = () => recordLocalHistory(result);
          }
          break;
        }
        case 'phishguard:history:enable':
          if (typeof data.enabled === 'boolean') {
            mutation = () => browser.storage.local.set({ [HISTORY_ENABLED_KEY]: data.enabled });
          }
          break;
        case 'phishguard:history:remove': {
          const id = data.id;
          if (typeof id === 'string') {
            mutation = () => removeLocalHistoryEntry(id);
          }
          break;
        }
        case 'phishguard:history:clear':
          mutation = () => browser.storage.local.set({ [HISTORY_ENTRIES_KEY]: [] });
          break;
      }
      if (!mutation) {
        sendResponse({ ok: false });
        return false;
      }

      // WXT's browser API uses native Chrome APIs (no Promise-based message
      // polyfill). Returning true keeps the response channel open in Chrome MV3
      // and Firefox MV2 until sendResponse is called.
      void replyToHistoryMutation(mutation).then(sendResponse);
      return true;
    }

    if (data.type !== 'phishguard:warning-dismiss') return;
    if (sender.tab?.id === undefined || typeof data.origin !== 'string') return;
    const tabId = sender.tab.id;
    // Do not accept dismissal requests for another origin or another tab.
    if (sender.tab.url) {
      try {
        if (new URL(sender.tab.url).origin !== data.origin) return;
      } catch {
        return;
      }
    }
    dismissedOnTab.set(tabId, data.origin);
    void hideWarning(tabId);
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const backgroundChanged = changes[BACKGROUND_ANALYSIS_ENABLED_KEY];
    if (backgroundChanged) {
      if (backgroundChanged.newValue !== true) {
        stopBackgroundAnalysis();
      } else {
        // Analyze the current active tab after the user enables monitoring.
        void browser.tabs
          .query({ active: true, currentWindow: true })
          .then((tabs) => {
            const tab = tabs[0];
            if (tab?.id !== undefined && tab.url && !tab.incognito) {
              void analyzeActiveOrigin(tab.url, tab.id);
            }
          })
          .catch((error: unknown) => console.debug('[PhishGuard] Could not read tab:', error));
      }
    }
    const inPageChange = changes[IN_PAGE_WARNINGS_ENABLED_KEY];
    if (inPageChange) {
      if (inPageChange.newValue !== true) {
        hideAllWarnings();
      } else {
        // If the current domain is already cached, show its warning immediately.
        void browser.tabs
          .query({ active: true, currentWindow: true })
          .then((tabs) => {
            const tab = tabs[0];
            if (tab?.id !== undefined && tab.url && !tab.incognito) {
              void analyzeActiveOrigin(tab.url, tab.id);
            }
          })
          .catch(() => undefined);
      }
    }
    const notificationChange = changes[THREAT_NOTIFICATIONS_ENABLED_KEY];
    if (notificationChange?.newValue === false) {
      notifiedOrigins.clear();
    } else if (notificationChange?.newValue === true) {
      // A suspicious classification might already be in the in-memory cache.
      void browser.tabs
        .query({ active: true, currentWindow: true })
        .then((tabs) => {
          const tab = tabs[0];
          if (tab?.id !== undefined && tab.url && !tab.incognito) {
            void analyzeActiveOrigin(tab.url, tab.id);
          }
        })
        .catch((error: unknown) => console.debug('[PhishGuard] Could not read tab:', error));
    }
  });

  browser.permissions.onRemoved.addListener(({ permissions, origins }) => {
    if (origins?.some((pattern) => pattern === 'http://*/*' || pattern === 'https://*/*')) {
      hideAllWarnings();
      void browser.storage.local.set({ [IN_PAGE_WARNINGS_ENABLED_KEY]: false });
    }
    if (permissions?.includes('tabs')) {
      stopBackgroundAnalysis();
      void browser.storage.local.set({ [BACKGROUND_ANALYSIS_ENABLED_KEY]: false });
    }
    if (permissions?.includes('scripting')) {
      hideAllWarnings();
      void browser.storage.local.set({ [IN_PAGE_WARNINGS_ENABLED_KEY]: false });
    }
    if (permissions?.includes('notifications')) {
      notifiedOrigins.clear();
      void browser.storage.local.set({ [THREAT_NOTIFICATIONS_ENABLED_KEY]: false });
    }
  });
});
