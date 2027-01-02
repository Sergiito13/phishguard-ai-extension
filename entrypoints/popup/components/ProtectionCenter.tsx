import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import {
  PROTECTION_READ,
  PROTECTION_LOCATE,
  PROTECTION_FORMS,
  parseFormSnapshot,
  type FormSnapshot,
  parseProtectionSnapshot,
  protectionCounts,
  filterProtectionRows,
  canLocateProtectionRow,
  MODEL_STATES,
  type ProtectionFilter,
  type ProtectionSnapshot,
} from '../../../lib/links/protectionCenter';
import type { HistoryContext } from '../../../lib/history/historyAccess';

import './ProtectionCenter.css';

export function ProtectionCenter({
  context,
  origin,
  onBack,
  onSettings,
}: {
  context: HistoryContext;
  origin: string;
  onBack: () => void;
  onSettings: () => void;
}) {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<ProtectionSnapshot>();
  const [status, setStatus] = useState<'loading' | 'unavailable' | 'ready' | 'changed'>('loading');
  const [filter, setFilter] = useState<ProtectionFilter>('risk');
  const [forms, setForms] = useState<FormSnapshot | 'checking' | 'unavailable'>();
  const revision = useRef(0);
  const tabId = context.tabId;
  const windowId = context.windowId;
  const load = useCallback(async () => {
    const request = ++revision.current;
    try {
      const result = await browser.runtime.sendMessage({
        type: PROTECTION_READ,
        tabId,
        windowId,
        origin,
      });
      if (revision.current !== request) return;
      const parsed = parseProtectionSnapshot(result);
      setSnapshot(parsed);
      setStatus(parsed ? 'ready' : 'unavailable');
    } catch {
      if (revision.current === request) setStatus('unavailable');
    }
  }, [tabId, windowId, origin]);
  async function inspectForms() {
    const request = revision.current;
    setForms('checking');
    try {
      const result = await browser.runtime.sendMessage({
        type: PROTECTION_FORMS,
        tabId,
        windowId,
        origin,
      });
      if (revision.current === request) setForms(parseFormSnapshot(result) ?? 'unavailable');
    } catch {
      if (revision.current === request) setForms('unavailable');
    }
  }
  function refresh() {
    setForms(undefined);
    setSnapshot(undefined);
    setStatus('loading');
    void load();
  }
  useEffect(() => {
    let disposed = false;
    void Promise.resolve().then(() => {
      if (!disposed) return load();
    });
    const invalidate = () => {
      revision.current++;
      setForms(undefined);
      setSnapshot(undefined);
      setStatus('changed');
    };
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (
        area === 'local' &&
        ('phishguard:pageLinkScanEnabled' in changes ||
          'phishguard:pageLinkScanExclusions' in changes ||
          'phishguard:interfaceLanguage' in changes)
      )
        invalidate();
    };
    browser.storage.onChanged.addListener(changed);
    browser.permissions.onRemoved.addListener(invalidate);
    return () => {
      disposed = true;
      // Invalidate all in-flight loads, including manual refreshes.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      revision.current++;
      browser.storage.onChanged.removeListener(changed);
      browser.permissions.onRemoved.removeListener(invalidate);
    };
  }, [load]);
  async function locate(id: number) {
    if (!snapshot) return;
    const request = revision.current;
    try {
      const reply = await browser.runtime.sendMessage({
        type: PROTECTION_LOCATE,
        tabId,
        windowId,
        origin,
        locate: { snapshot: snapshot.snapshot, id },
      });
      if (revision.current !== request) return;
      if (reply?.ok === true) window.close();
      else throw new Error('stale');
    } catch {
      if (revision.current === request) {
        setForms(undefined);
        setSnapshot(undefined);
        setStatus('changed');
      }
    }
  }
  const counts = snapshot && protectionCounts(snapshot.rows);
  const rows = snapshot && filterProtectionRows(snapshot.rows, filter);
  return (
    <section className="protection" aria-label={t('protection.title')}>
      <div className="protection__heading">
        <button type="button" className="protection__button" onClick={onBack}>
          {t('settings.back')}
        </button>
        <button
          type="button"
          className="protection__button"
          onClick={() => void refresh()}
          disabled={status === 'loading'}
        >
          {t('protection.refresh')}
        </button>
      </div>
      <h2>{t('protection.title')}</h2>
      <p className="protection__muted">{t('protection.description')}</p>
      {status === 'loading' && <p role="status">{t('protection.loading')}</p>}
      {status === 'unavailable' && (
        <div className="protection__card">
          <p role="status">{t('protection.unavailable')}</p>
          <button className="protection__button" onClick={onSettings}>
            {t('header.settings')}
          </button>
        </div>
      )}
      {status === 'changed' && <p role="status">{t('protection.changed')}</p>}
      {snapshot && counts && (
        <>
          <div className="protection__heading">
            <h3>{t('protection.forms.title')}</h3>
            <button
              type="button"
              className="protection__button"
              disabled={forms === 'checking'}
              onClick={() => void inspectForms()}
            >
              {t('protection.forms.inspect')}
            </button>
          </div>
          <p className="protection__muted">{t('protection.forms.scope')}</p>
          {forms === 'checking' && <p role="status">{t('protection.loading')}</p>}
          {forms === 'unavailable' && <p role="status">{t('protection.changed')}</p>}
          {typeof forms === 'object' && (
            <p role="status" className="protection__muted">
              {t('protection.forms.result', {
                count: forms.forms,
                http: forms.http,
                crossOrigin: forms.crossOrigin,
                unknown: forms.unknown,
              })}{' '}
              {forms.limited && t('protection.forms.limited')}
            </p>
          )}
          <div className="protection__stats">
            {(
              ['reviewed', 'flagged', 'cautions', 'pending', 'unavailable', 'limited'] as const
            ).map((key) => (
              <div className={'protection__stat protection__stat--' + key} key={key}>
                <strong>{counts[key]}</strong>
                <span>{t('protection.count.' + key)}</span>
              </div>
            ))}
          </div>
          <p className="protection__muted">
            {t('protection.scope', { count: snapshot.rows.length, origins: counts.origins })}
          </p>
          <div className="protection__heading">
            <h3>{t('protection.links')}</h3>
            <select
              className="protection__button protection__filter"
              aria-label={t('protection.links')}
              value={filter}
              onChange={(event) => setFilter(event.target.value as ProtectionFilter)}
            >
              {['risk', 'all', 'cautions', ...MODEL_STATES].map((state) => (
                <option key={state} value={state}>
                  {t(
                    'protection.' +
                      ({ risk: 'reviewOnly', all: 'showAll', cautions: 'count.cautions' }[state] ??
                        'state.' + state),
                  )}
                </option>
              ))}{' '}
            </select>
          </div>
          {rows?.length === 0 && <p role="status">{t('protection.empty')}</p>}
          <div className="protection__list">
            {rows?.map((row) => (
              <article className="protection__card" key={row.id}>
                <div className="protection__heading">
                  <strong className="protection__origin">{row.origin}</strong>
                  {canLocateProtectionRow(row) && (
                    <button
                      className="protection__button"
                      onClick={() => void locate(row.id)}
                      aria-label={t('protection.locateN', { number: row.id + 1 })}
                    >
                      {t('protection.locate')}
                    </button>
                  )}
                </div>
                <span className={'protection__badge protection__badge--' + row.state}>
                  #{row.id + 1} · {t('protection.state.' + row.state)}
                </span>
                {row.signals.length > 0 && (
                  <ul>
                    {row.signals.map((signal) => (
                      <li key={signal}>
                        <span className="protection__signal">
                          {t(
                            signal === 'sharedHosting' ||
                              signal === 'internationalDomain' ||
                              signal === 'hiddenDestination'
                              ? 'protection.context'
                              : 'protection.caution',
                          )}
                        </span>{' '}
                        {t('protection.signals.' + signal)}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>
          <p className="protection__muted">{t('protection.disclaimer')}</p>
        </>
      )}
    </section>
  );
}
