import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import {
  DIAGNOSTIC_KEYS,
  type DiagnosticContext,
  type DiagnosticState,
  createProtectionDiagnosticSession,
} from '../../../lib/diagnostics/protectionDiagnostics';
import './ProtectionCenter.css';
import { ProtectionLab } from './ProtectionLab';

export function ProtectionDiagnostics(props: {
  context: DiagnosticContext | undefined;
  onBack: () => void;
  onSettings: () => void;
  lab?: boolean;
}) {
  return props.lab ? <ProtectionLab onBack={props.onBack} /> : <LiveDiagnostics {...props} />;
}
function LiveDiagnostics({
  context,
  onBack,
  onSettings,
}: {
  context: DiagnosticContext | undefined;
  onBack: () => void;
  onSettings: () => void;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<DiagnosticState>({ status: 'idle' });
  const session = useRef<ReturnType<typeof createProtectionDiagnosticSession> | null>(null);
  const tabId = context?.tabId;
  const windowId = context?.windowId;
  const busy = state.status === 'checking';
  const changed = state.status === 'changed';
  const result = state.status === 'done' ? state.result : undefined;
  useEffect(() => {
    const current = createProtectionDiagnosticSession(
      {
        tab: async () => (await browser.tabs.query({ active: true, currentWindow: true }))[0],
        privateProcess: () => browser.extension.inIncognitoContext,
        read: (keys) => browser.storage.local.get(keys),
        contains: (query) => browser.permissions.contains(query),
        request: (url, init) => fetch(url, init),
      },
      setState,
    );
    session.current = current;
    const invalidate = current.invalidate;
    function updated(id: number, change: { url?: string; status?: string }) {
      if (
        id === tabId &&
        (change.url !== undefined || change.status === 'loading' || change.status === 'complete')
      )
        invalidate();
    }
    function activated(info: { windowId: number }) {
      if (info.windowId === windowId) invalidate();
    }
    function removed(id: number) {
      if (id === tabId) invalidate();
    }
    function storage(changes: Record<string, unknown>, area: string) {
      if (area === 'local' && DIAGNOSTIC_KEYS.some((key) => Object.hasOwn(changes, key)))
        invalidate();
    }
    browser.tabs.onUpdated.addListener(updated);
    browser.tabs.onActivated.addListener(activated);
    browser.tabs.onRemoved.addListener(removed);
    browser.storage.onChanged.addListener(storage);
    browser.permissions.onRemoved.addListener(invalidate);
    browser.permissions.onAdded.addListener(invalidate);
    return () => {
      // Closing, routing away or a new tab revision cancels the sole request.
      current.dispose();
      session.current = null;
      browser.tabs.onUpdated.removeListener(updated);
      browser.tabs.onActivated.removeListener(activated);
      browser.tabs.onRemoved.removeListener(removed);
      browser.storage.onChanged.removeListener(storage);
      browser.permissions.onRemoved.removeListener(invalidate);
      browser.permissions.onAdded.removeListener(invalidate);
    };
  }, [tabId, windowId]);
  return (
    <section className="protection" aria-label={t('diagnostic.title')}>
      <div className="protection__heading">
        <button type="button" className="protection__button" onClick={onBack}>
          {t('settings.back')}
        </button>
        <button
          type="button"
          className="protection__button"
          disabled={!context || busy}
          aria-busy={busy}
          onClick={() => void session.current?.check(context)}
        >
          {t(busy ? 'diagnostic.checking' : 'diagnostic.check')}
        </button>
      </div>
      <h2>{t('diagnostic.title')}</h2>
      <p className="protection__muted">{t('diagnostic.description')}</p>
      {!context && <p role="status">{t('diagnostic.scope.unavailable')}</p>}
      {changed && !busy && !result && <p role="status">{t('diagnostic.changed')}</p>}
      {!result && !busy && context && !changed && <p role="status">{t('diagnostic.idle')}</p>}
      {busy && <p role="status">{t('diagnostic.checking')}</p>}
      {result && (
        <div role="status" aria-live="polite">
          <article className="protection__card">
            <h3>{t('diagnostic.local')}</h3>
            <dl className="diagnostic-rows">
              {(['background', 'automatic', 'links', 'warnings', 'notifications'] as const).map(
                (key) => (
                  <div key={key}>
                    <dt>{t('diagnostic.features.' + key)}</dt>
                    <dd>{t('diagnostic.mode.' + result.local[key])}</dd>
                  </div>
                ),
              )}
            </dl>
          </article>
          <article className="protection__card diagnostic-service">
            <h3>{t('diagnostic.service')}</h3>
            <dl className="diagnostic-rows">
              <div>
                <dt>{t('diagnostic.livenessLabel')}</dt>
                <dd>{t('diagnostic.liveness.' + result.liveness)}</dd>
              </div>
              <div>
                <dt>{t('diagnostic.modelLabel')}</dt>
                <dd>{t('diagnostic.model.' + result.model)}</dd>
              </div>
            </dl>
            <p className="protection__muted">{t('diagnostic.scope.' + result.scope)}</p>
          </article>
        </div>
      )}
      <p className="protection__muted">{t('diagnostic.note')}</p>
      <button className="protection__button" type="button" onClick={onSettings}>
        {t('diagnostic.reviewSettings')}
      </button>
    </section>
  );
}
