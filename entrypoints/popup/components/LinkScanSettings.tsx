import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { matchesHistoryContext, type HistoryContext } from '../../../lib/history/historyAccess';
import { normalizeOrigin } from '../../../lib/analysis/normalizeOrigin';
import {
  exclusionsFromStorage,
  LINK_PERMISSIONS,
  LINK_SCAN_ENABLED,
  LINK_SCAN_EXCLUSIONS,
  MAX_EXCLUSIONS,
} from '../../../lib/preferences/linkScanPreferences';

export function LinkScanSettings({
  context,
  disabled,
}: {
  context: HistoryContext | undefined;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(false);
  const [excluded, setExcluded] = useState('');
  const [loadedContext, setLoadedContext] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const operation = useRef(false);
  const tabId = context?.tabId;
  const windowId = context?.windowId;
  const ready =
    loadedContext === `${tabId}:${windowId}` &&
    tabId !== undefined &&
    windowId !== undefined &&
    !browser.extension.inIncognitoContext;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    if (tabId === undefined || windowId === undefined || browser.extension.inIncognitoContext) {
      return;
    }
    async function read() {
      try {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (
          signal.aborted ||
          tabId === undefined ||
          windowId === undefined ||
          !matchesHistoryContext({ tabId, windowId }, tab, browser.extension.inIncognitoContext)
        )
          return;
        const stored = await browser.storage.local.get([LINK_SCAN_ENABLED, LINK_SCAN_EXCLUSIONS]);
        const granted =
          stored[LINK_SCAN_ENABLED] === true &&
          (await browser.permissions.contains(LINK_PERMISSIONS));
        if (signal.aborted) return;
        setEnabled(granted);
        setExcluded(exclusionsFromStorage(stored[LINK_SCAN_EXCLUSIONS]).join('\n'));
        setLoadedContext(`${tabId}:${windowId}`);
      } catch {
        if (!signal.aborted) {
          setLoadedContext(undefined);
          setMessage('linkScan.error');
        }
      }
    }
    void read();
    const change = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && (LINK_SCAN_ENABLED in changes || LINK_SCAN_EXCLUSIONS in changes))
        void read();
    };
    browser.storage.onChanged.addListener(change);
    return () => {
      controller.abort();
      browser.storage.onChanged.removeListener(change);
    };
  }, [tabId, windowId]);
  const blocked = disabled || !ready || busy || !context;
  async function current() {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    return context && matchesHistoryContext(context, tab, browser.extension.inIncognitoContext);
  }
  async function toggle() {
    if (blocked || operation.current) return;
    operation.current = true;
    setBusy(true);
    setMessage('');
    try {
      const next = !enabled;
      // Permission request starts directly from this explicit user gesture.
      if (next && !(await browser.permissions.request(LINK_PERMISSIONS)))
        throw new Error('Permission not granted');
      if (!(await current())) throw new Error('Context changed');
      await browser.storage.local.set({ [LINK_SCAN_ENABLED]: next });
      setEnabled(next);
    } catch {
      setMessage('linkScan.error');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }
  async function save() {
    if (blocked || operation.current) return;
    const lines = excluded
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const values = lines.map(normalizeOrigin);
    if (lines.length > MAX_EXCLUSIONS || values.some((value) => !value.ok)) {
      setMessage('linkScan.invalid');
      return;
    }
    operation.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (!(await current())) throw new Error('Context changed');
      const origins = exclusionsFromStorage(lines);
      await browser.storage.local.set({ [LINK_SCAN_EXCLUSIONS]: origins });
      setExcluded(origins.join('\n'));
      setMessage('linkScan.saved');
    } catch {
      setMessage('linkScan.error');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="settings-page__preference settings-page__preference--divider">
      <div className="settings-page__preference-copy">
        <strong>{t('linkScan.label')}</strong>
        <p id="settings-link-scan-description">{t('linkScan.description')}</p>
        {context && ready && (
          <div className="link-scan-exclusions">
            <label htmlFor="link-scan-exclusions">{t('linkScan.exclusions')}</label>
            <textarea
              id="link-scan-exclusions"
              rows={3}
              value={excluded}
              placeholder={t('linkScan.placeholder')}
              disabled={blocked}
              onChange={(event) => setExcluded(event.target.value)}
            />
            <button
              type="button"
              className="settings-page__history-open"
              disabled={blocked}
              onClick={() => void save()}
            >
              {t('linkScan.save')}
            </button>
          </div>
        )}
        {message && <p role="status">{t(message)}</p>}
      </div>
      <button
        type="button"
        role="switch"
        className="settings-page__switch"
        aria-label={t('linkScan.label')}
        aria-describedby="settings-link-scan-description"
        aria-checked={enabled}
        disabled={blocked}
        aria-busy={busy}
        onClick={() => void toggle()}
      >
        <span className="settings-page__switch-knob" aria-hidden="true" />
      </button>
    </div>
  );
}
