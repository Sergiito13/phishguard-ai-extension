import { browser } from 'wxt/browser';

import { analyzeUrl } from '../lib/api/analysis';
import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  HISTORY_LIMIT,
  parseHistoryEntries,
  toHistoryEntry,
} from '../lib/history/analysisHistory';
import { BACKGROUND_ANALYSIS_ENABLED_KEY } from '../lib/preferences/analysisPreferences';

// Memory-only cache: no persistent browsing log is stored when history is disabled.
// This cache may reset when Chrome suspends the MV3 service worker.
const SUCCESS_TTL_MS = 10 * 60 * 1000;
const ERROR_TTL_MS = 60 * 1000;
const MAX_CACHED_ORIGINS = 100;

export default defineBackground(() => {
  const checkedUntil = new Map<string, number>();
  const inflight = new Map<string, AbortController>();

  function stopBackgroundAnalysis() {
    for (const controller of inflight.values()) controller.abort();
    inflight.clear();
    checkedUntil.clear();
  }

  function cache(origin: string, milliseconds: number) {
    checkedUntil.delete(origin);
    checkedUntil.set(origin, Date.now() + milliseconds);

    while (checkedUntil.size > MAX_CACHED_ORIGINS) {
      const oldest = checkedUntil.keys().next().value;
      if (oldest === undefined) break;
      checkedUntil.delete(oldest);
    }
  }

  // Only process a navigation after the user's explicit opt-in AND the
  // optional 'tabs' permission have been verified.
  async function analyzeActiveOrigin(rawUrl: string) {
    let origin: string;
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      origin = url.origin;
    } catch {
      return;
    }

    try {
      const [stored, hasTabsPermission] = await Promise.all([
        browser.storage.local.get(BACKGROUND_ANALYSIS_ENABLED_KEY),
        browser.permissions.contains({ permissions: ['tabs'] }),
      ]);
      if (stored[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true || !hasTabsPermission) return;

      const expiry = checkedUntil.get(origin);
      if ((expiry !== undefined && expiry > Date.now()) || inflight.has(origin)) return;

      const controller = new AbortController();
      inflight.set(origin, controller);

      try {
        // analyzeUrl() sends only `${origin}/`; never the path, query or fragment.
        const result = await analyzeUrl(origin, controller.signal);
        if (controller.signal.aborted) return;

        // The user can disable background analysis or history while a request is running.
        const latest = await browser.storage.local.get([
          BACKGROUND_ANALYSIS_ENABLED_KEY,
          HISTORY_ENABLED_KEY,
          HISTORY_ENTRIES_KEY,
        ]);
        if (controller.signal.aborted || latest[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true) {
          return;
        }

        cache(origin, SUCCESS_TTL_MS);
        console.info('[PhishGuard] Background analysis completed:', origin, result.prediction);

        // History is a SEPARATE opt-in and remains off by default.
        if (latest[HISTORY_ENABLED_KEY] !== true) return;

        const existing = parseHistoryEntries(latest[HISTORY_ENTRIES_KEY]);
        const updated = [toHistoryEntry(result), ...existing].slice(0, HISTORY_LIMIT);
        await browser.storage.local.set({ [HISTORY_ENTRIES_KEY]: updated });
      } catch (error) {
        if (controller.signal.aborted) return;
        cache(origin, ERROR_TTL_MS);
        console.warn('[PhishGuard] Background analysis failed:', error);
      } finally {
        if (inflight.get(origin) === controller) inflight.delete(origin);
      }
    } catch (error) {
      console.warn('[PhishGuard] Unable to check background analysis consent:', error);
    }
  }

  // Registered synchronously, as required for Chrome MV3 background workers.
  // Only active tabs are considered: we don't crawl or scan all open tabs.
  browser.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (!tab.active || tab.incognito) return;
    if (changeInfo.url) {
      void analyzeActiveOrigin(changeInfo.url);
    } else if (changeInfo.status === 'complete' && tab.url) {
      void analyzeActiveOrigin(tab.url);
    }
  });

  browser.tabs.onActivated.addListener(({ tabId }) => {
    void (async () => {
      try {
        // The URL is only accessible after the optional tabs permission is granted.
        const [stored, allowed] = await Promise.all([
          browser.storage.local.get(BACKGROUND_ANALYSIS_ENABLED_KEY),
          browser.permissions.contains({ permissions: ['tabs'] }),
        ]);
        if (stored[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true || !allowed) return;
        const tab = await browser.tabs.get(tabId);
        if (tab.url && !tab.incognito) await analyzeActiveOrigin(tab.url);
      } catch (error) {
        console.warn('[PhishGuard] Cannot inspect active tab:', error);
      }
    })();
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const preference = changes[BACKGROUND_ANALYSIS_ENABLED_KEY];
    if (preference && preference.newValue !== true) stopBackgroundAnalysis();
  });

  // If the user revokes the optional permission in the browser, disable the feature.
  browser.permissions.onRemoved.addListener(({ permissions }) => {
    if (!permissions?.includes('tabs')) return;
    stopBackgroundAnalysis();
    void browser.storage.local.set({ [BACKGROUND_ANALYSIS_ENABLED_KEY]: false });
  });
});
