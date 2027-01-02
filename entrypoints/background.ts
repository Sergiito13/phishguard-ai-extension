import { browser } from 'wxt/browser';
import { installLinkBackground } from '../lib/links/linkBackground';

import { createAnalysisClient } from '../lib/api/analysis';
import { toAnalysisErrorReply } from '../lib/api/errorClassification';
import { logAnalysisFailure, logDiagnostic } from '../lib/diagnostics/privacyLogger';
import { AnalysisCoordinator, analyzePrivateOrigin } from '../lib/analysis/analysisCoordinator';
import { RegularCacheControl, handleCacheClearRequest } from '../lib/analysis/cacheControl';
import { AnalysisLifecycle } from '../lib/analysis/analysisLifecycle';
import { SessionCache } from '../lib/analysis/sessionCache';
import {
  createBackgroundPreparation,
  prepareAutomaticAnalysis,
} from '../lib/analysis/backgroundPreparation';
import { planBackgroundPreferenceChange } from '../lib/preferences/backgroundPreferenceEffects';
import {
  applyPermissionRevocation,
  readWarningPreferences,
} from '../lib/preferences/backgroundRequestPlan';
import { normalizeOrigin } from '../lib/analysis/normalizeOrigin';
import type { AnalysisReply } from '../lib/analysis/analysisMessages';
import {
  analysisPrivacy,
  matchesScopedNavigation,
  parseBoundAnalysisMessage,
} from '../lib/analysis/analysisContext';
import { ANALYSIS_PORT, serveAnalysisPort } from '../lib/analysis/analysisPort';
import { parseRuntimeMessage } from '../lib/analysis/runtimeMessages';
import { WarningRegistry, getDismissalTabId } from '../lib/analysis/warningDismissal';
import { AnalysisHistoryService } from '../lib/history/analysisHistoryService';
import { handleHistoryRequest } from '../lib/history/historyAccess';
import {
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
  INTERFACE_LANGUAGE_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
} from '../lib/preferences/analysisPreferences';
// Reuse the packaged dictionary. English remains an offline fallback for alert delivery.
import { bundledLocale } from '../i18n/bundledLocale';
import {
  inPageAlert as enInPageAlert,
  threatAlert as enThreatAlert,
} from '../i18n/locales/en.json';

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
  let session;
  try {
    if (!browser.extension.inIncognitoContext) session = browser.storage.session;
  } catch {
    // Session access can be denied before a storage operation even starts.
  }
  const cache = new SessionCache(session);
  const regular = createAnalysisClient(undefined, undefined, session);
  const history = new AnalysisHistoryService(browser.storage.local);
  const coordinator = new AnalysisCoordinator(cache, regular, history);
  const prepareCache = createBackgroundPreparation(() => cache.initialize());
  const notifiedOrigins = new Map<string, number>();
  const notifyingOrigins = new Set<string>();
  const lifecycle = new AnalysisLifecycle();
  let stopLinkScan: () => void = () => undefined;
  const cacheControl = new RegularCacheControl(() => {
    stopLinkScan();
    lifecycle.cancelAll();
    coordinator.cancelAll();
    return cache.clearForPrivacy();
  });
  stopLinkScan = installLinkBackground(
    new AnalysisCoordinator(cache, regular),
    prepareCache,
    () => cacheControl.capture(),
    (ticket) => cacheControl.isCurrent(ticket),
    async (language) => (await bundledLocale(language)).destinationCopy,
  );
  const badgeTabIds = new Set<number>();
  const activeWarnings = new WarningRegistry();
  const dismissedOnTab = new Map<number, string>();

  const privacy = (tab?: { incognito?: boolean }) =>
    analysisPrivacy(tab, browser.extension.inIncognitoContext);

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
          title: `PhishGuard AI ├óÔé¼ÔÇØ posible phishing (experimental): ${hostname ?? ''}`,
        });
      } else {
        badgeTabIds.delete(tabId);
        await action.setTitle({ tabId, title: 'PhishGuard AI' });
      }
    } catch {
      // A tab may have closed while its badge was being updated.
      logDiagnostic('background.badge-update-failed');
    }
  }

  async function clearAllBadges() {
    const tabIds = [...badgeTabIds];
    badgeTabIds.clear();
    await Promise.all(tabIds.map((tabId) => setTabBadge(tabId, false)));
  }

  async function hideWarning(tabId: number) {
    activeWarnings.revoke(tabId);
    try {
      await browser.tabs.sendMessage(tabId, { type: 'phishguard:warning-hide' }, { frameId: 0 });
    } catch {
      // The script may be absent, or the tab may have navigated away.
    }
  }

  function hideAllWarnings() {
    void Promise.all(activeWarnings.tabIds().map((id) => hideWarning(id)));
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

    if (signal.aborted || dismissedOnTab.get(tabId) === origin) return;
    // Script is built by WXT but not registered globally. Only flagged tabs receive it.
    try {
      await browser.scripting.executeScript({
        target: { tabId, allFrames: false },
        files: ['/content-scripts/phishguard-warning.js'],
      });
      if (!(await isStillCurrent(tabId, origin))) return;
      if (signal.aborted || dismissedOnTab.get(tabId) === origin) return;
      // Read the latest opt-ins and preferred language together after injection.
      const latest = await readWarningPreferences((keys) => browser.storage.local.get(keys));
      if (!latest.enabled) return;
      const code = latest.language ?? browser.i18n.getUILanguage();
      const texts = await bundledLocale(code).then(
        (locale) => locale.inPageAlert,
        () => enInPageAlert,
      );

      if (
        signal.aborted ||
        !(await isStillCurrent(tabId, origin)) ||
        signal.aborted ||
        dismissedOnTab.get(tabId) === origin
      )
        return;
      // Register before sending: the user may dismiss before sendMessage settles.
      const warning = activeWarnings.issue(tabId, origin);
      try {
        await browser.tabs.sendMessage(
          tabId,
          {
            type: 'phishguard:warning-show',
            payload: {
              ...warning,
              hostname: new URL(origin).hostname,
              score: cached.score ?? null,
              threshold: cached.threshold ?? null,
              modelVersion: cached.modelVersion ?? null,
              calibrated: cached.calibrated ?? false,
              texts,
              language: browser.i18n.getUILanguage(),
            },
          },
          { frameId: 0 },
        );
      } catch (error) {
        // A late failure must not revoke a replacement warning.
        activeWarnings.revoke(tabId, warning);
        throw error;
      }
    } catch {
      // E.g. DNS error pages, browser internal pages, sites where injection is blocked.
      logDiagnostic('background.warning-unavailable');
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
      if (!tab.active || privacy(tab) !== false || !tab.url || tab.status === 'loading')
        return false;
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
    const messages = await bundledLocale(language).then(
      (locale) => locale.threatAlert,
      () => enThreatAlert,
    );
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
    } catch {
      logDiagnostic('background.notification-failed');
    }
  }

  // Never analyze pages unless background analysis was explicitly enabled.
  async function analyzeActiveOrigin(rawUrl: string, tabId: number, ticket: number | undefined) {
    if (!cacheControl.isCurrent(ticket)) return;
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
      const permitted = await prepareAutomaticAnalysis(
        () => lifecycle.isCurrent(context) && cacheControl.isCurrent(ticket),
        async () => {
          const [stored, hasTabsPermission] = await Promise.all([
            browser.storage.local.get(BACKGROUND_ANALYSIS_ENABLED_KEY),
            browser.permissions.contains({ permissions: ['tabs'] }),
          ]);
          return (
            !context.signal.aborted &&
            stored[BACKGROUND_ANALYSIS_ENABLED_KEY] === true &&
            hasTabsPermission &&
            (await isStillCurrent(tabId, origin))
          );
        },
        prepareCache,
      );
      if (!permitted || !lifecycle.isCurrent(context) || !cacheControl.isCurrent(ticket)) return;
      const { result } = await coordinator.analyze(origin, { signal: context.signal });
      await cache.flush();
      const latest = await browser.storage.local.get(BACKGROUND_ANALYSIS_ENABLED_KEY);
      if (context.signal.aborted || latest[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true) return;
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
      if (!context.signal.aborted) {
        logAnalysisFailure(error);
      }
      // A failure is not a classification: never cache or display it as safe.
    } finally {
      lifecycle.finish(context);
    }
  }

  async function analyzePopup(message: unknown, signal: AbortSignal): Promise<AnalysisReply> {
    const ticket = cacheControl.capture();
    const request = parseBoundAnalysisMessage(message);
    if (!request) return { ok: false, translationKey: 'errors.invalidUrl' };
    const controller = new AbortController();
    const cancel = () => controller.abort();
    let windowId: number | undefined;
    let incognito: boolean | undefined;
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
      return (
        !controller.signal.aborted &&
        matchesScopedNavigation(
          request,
          tab,
          windowId,
          incognito,
          browser.extension.inIncognitoContext,
        )
      );
    };
    signal.addEventListener('abort', cancel, { once: true });
    browser.tabs.onUpdated.addListener(updated);
    browser.tabs.onRemoved.addListener(removed);
    browser.tabs.onActivated.addListener(activated);
    if (signal.aborted) cancel();
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      windowId = tab?.windowId;
      incognito = privacy(tab);
      if (
        controller.signal.aborted ||
        !matchesScopedNavigation(
          request,
          tab,
          windowId,
          incognito,
          browser.extension.inIncognitoContext,
        )
      ) {
        return { ok: false, translationKey: 'errors.invalidUrl' };
      }
      // Private requests never prepare or flush the regular cache or record history.
      if (incognito === true) {
        const { result, source } = await analyzePrivateOrigin(request.origin, controller.signal);
        if (!(await current())) return { ok: false, translationKey: 'errors.unexpected' };
        return { ok: true, result, source };
      }
      if (!cacheControl.isCurrent(ticket))
        return { ok: false, translationKey: 'errors.unexpected' };
      await prepareCache();
      if (!(await current()) || !cacheControl.isCurrent(ticket)) {
        return { ok: false, translationKey: 'errors.unexpected' };
      }
      const { result, source } = await coordinator.analyze(request.origin, {
        forceRefresh: request.forceRefresh,
        signal: controller.signal,
      });
      await cache.flush();
      if (!(await current()) || !cacheControl.isCurrent(ticket)) {
        return { ok: false, translationKey: 'errors.unexpected' };
      }
      return { ok: true, result, source };
    } catch (error) {
      return toAnalysisErrorReply(error);
    } finally {
      signal.removeEventListener('abort', cancel);
      browser.tabs.onUpdated.removeListener(updated);
      browser.tabs.onRemoved.removeListener(removed);
      browser.tabs.onActivated.removeListener(activated);
    }
  }
  // Event listeners must be registered synchronously for Chrome MV3.
  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (privacy(tab) !== false) {
      lifecycle.cancel(tabId);
      return;
    }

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
      if (tab.active && tab.status !== 'loading')
        void analyzeActiveOrigin(changeInfo.url, tabId, cacheControl.capture());
    } else if (changeInfo.status === 'loading') {
      // Reloads can replace a document without changing its URL.
      lifecycle.cancel(tabId);
      void hideWarning(tabId);
      void setTabBadge(tabId, false);
    } else if (changeInfo.status === 'complete' && tab.active && tab.url) {
      void analyzeActiveOrigin(tab.url, tabId, cacheControl.capture());
    }
  });

  browser.tabs.onActivated.addListener(({ tabId }) => {
    const ticket = cacheControl.capture();
    if (ticket === undefined) return;
    void (async () => {
      try {
        const tab = await browser.tabs.get(tabId);
        if (!tab.url || privacy(tab) !== false) return;
        const [stored, permitted] = await Promise.all([
          browser.storage.local.get(BACKGROUND_ANALYSIS_ENABLED_KEY),
          browser.permissions.contains({ permissions: ['tabs'] }),
        ]);
        if (stored[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true || !permitted) return;
        await analyzeActiveOrigin(tab.url, tabId, ticket);
      } catch {
        logDiagnostic('background.tab-inspection-failed');
      }
    })();
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    lifecycle.cancel(tabId);
    badgeTabIds.delete(tabId);
    activeWarnings.revoke(tabId);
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

  async function activeRegularTab() {
    if (browser.extension.inIncognitoContext) return undefined;
    const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    return tab;
  }

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const data = parseRuntimeMessage(message);
    if (!data) return;

    if (data.kind === 'cache-clear' || data.kind === 'data-reset') {
      void handleCacheClearRequest(
        data.context,
        sender,
        browser.runtime.id,
        browser.runtime.getURL('/popup.html'),
        activeRegularTab,
        () =>
          cacheControl.clear(
            data.kind === 'data-reset'
              ? async () => {
                  stopBackgroundAnalysis();
                  coordinator.cancelAll();
                  dismissedOnTab.clear();
                  await history.resetAnalysisData();
                }
              : undefined,
          ),
      ).then(sendResponse);
      return true;
    }

    // Authorize both reads and mutations against the current regular tab.
    if (data.kind === 'history') {
      if (!data.request) {
        sendResponse({ ok: false });
        return false;
      }
      void handleHistoryRequest(
        data.request,
        sender,
        browser.runtime.id,
        browser.runtime.getURL('/popup.html'),
        activeRegularTab,
        {
          read: () => history.readSnapshot(),
          setEnabled: (enabled) => history.setEnabled(enabled),
          remove: (id) => history.remove(id),
          clear: () => history.clear(),
          setRetentionDays: (days) => history.setRetentionDays(days),
        },
      ).then(sendResponse);
      // Keep the native response channel open in Chrome MV3 and Firefox MV2.
      return true;
    }

    const tabId = getDismissalTabId(sender, browser.runtime.id);
    if (tabId === undefined) return;
    void browser.tabs.get(tabId).then(
      (tab) => {
        // Check the latest registration after the asynchronous browser lookup.
        if (!activeWarnings.consume(data, sender, browser.runtime.id, tab)) return;
        dismissedOnTab.set(tabId, data.origin);
        // The content script already closed this exact warning. Do not send an
        // unscoped hide command that could close a newer warning.
      },
      () => undefined,
    );
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const effects = planBackgroundPreferenceChange(changes);
    if (effects.stop) {
      stopBackgroundAnalysis();
    } else {
      if (effects.hideWarnings) hideAllWarnings();
      if (effects.clearNotifications) notifiedOrigins.clear();
    }
    if (!effects.inspectActiveTab) return;
    const ticket = cacheControl.capture();
    if (ticket === undefined) return;

    // One inspection for the whole storage event, even when multiple opt-ins changed.
    void browser.tabs
      .query({ active: true, currentWindow: true })
      .then((tabs) => {
        const tab = tabs[0];
        if (tab?.id !== undefined && tab.url && privacy(tab) === false) {
          void analyzeActiveOrigin(tab.url, tab.id, ticket);
        }
      })
      .catch(() => logDiagnostic('background.tab-read-failed'));
  });

  browser.permissions.onRemoved.addListener((removed) => {
    void applyPermissionRevocation(removed, {
      stop: stopBackgroundAnalysis,
      hideWarnings: hideAllWarnings,
      clearNotifications: () => notifiedOrigins.clear(),
      write: (changes) => browser.storage.local.set(changes),
    }).catch(() => logDiagnostic('preferences.permission-repair-failed'));
  });
});
