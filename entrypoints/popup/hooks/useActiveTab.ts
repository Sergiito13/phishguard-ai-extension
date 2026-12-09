import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { normalizeOrigin } from '../../../lib/analysis/normalizeOrigin';
import { NavigationRevision } from '../../../lib/analysis/analysisContext';

export type ActiveTabState =
  | { status: 'loading' }
  | { status: 'ready'; hostname: string; url: string; tabId: number; revision: number }
  | { status: 'unavailable'; reason: 'unsupported' | 'no-access' | 'error'; message: string };

export function useActiveTab(): ActiveTabState {
  const [website, setWebsite] = useState<ActiveTabState>({ status: 'loading' });

  useEffect(() => {
    const revisions = new NavigationRevision();
    let activeTabId: number | undefined;
    let activeWindowId: number | undefined;

    async function loadActiveTab() {
      const revision = revisions.next();
      try {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (!revisions.isCurrent(revision)) return;
        activeTabId = tab?.id;
        activeWindowId = tab?.windowId;
        if (!tab?.url || tab.id === undefined) {
          setWebsite({ status: 'unavailable', reason: 'no-access', message: 'URL no disponible' });
          return;
        }
        const normalized = normalizeOrigin(tab.url);
        if (!normalized.ok) {
          setWebsite({
            status: 'unavailable',
            reason: 'unsupported',
            message: 'Página no compatible',
          });
          return;
        }
        setWebsite({
          status: 'ready',
          hostname: normalized.hostname,
          url: normalized.requestUrl,
          tabId: tab.id,
          revision,
        });
      } catch {
        if (revisions.isCurrent(revision)) {
          setWebsite({
            status: 'unavailable',
            reason: 'error',
            message: 'No se pudo leer la página',
          });
        }
      }
    }

    function refresh() {
      setWebsite({ status: 'loading' });
      void loadActiveTab();
    }
    function updated(
      tabId: number,
      change: { url?: string; status?: string },
      tab: { active?: boolean; windowId?: number },
    ) {
      if (
        (tabId === activeTabId ||
          (tab.active && (activeWindowId === undefined || tab.windowId === activeWindowId))) &&
        (change.url !== undefined || change.status === 'loading' || change.status === 'complete')
      )
        refresh();
    }
    function activated(info: { tabId: number; windowId: number }) {
      if (activeWindowId === undefined || info.windowId === activeWindowId) {
        activeTabId = info.tabId;
        refresh();
      }
    }
    function removed(tabId: number) {
      if (tabId === activeTabId) {
        activeTabId = undefined;
        refresh();
      }
    }
    browser.tabs.onUpdated.addListener(updated);
    browser.tabs.onActivated.addListener(activated);
    browser.tabs.onRemoved.addListener(removed);
    void loadActiveTab();
    return () => {
      revisions.next();
      browser.tabs.onUpdated.removeListener(updated);
      browser.tabs.onActivated.removeListener(activated);
      browser.tabs.onRemoved.removeListener(removed);
    };
  }, []);
  return website;
}
