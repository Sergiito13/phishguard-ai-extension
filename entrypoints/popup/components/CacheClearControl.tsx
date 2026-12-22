import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { parseCacheClearReply } from '../../../lib/analysis/cacheControl';
import type { CacheClearScope } from '../../../lib/analysis/sessionCache';
import { matchesHistoryContext, type HistoryContext } from '../../../lib/history/historyAccess';

type ClearStatus = 'pending' | CacheClearScope | 'error';
type ClearSession = { context: HistoryContext; busy: boolean };

export function CacheClearControl({
  context, onResetAnalysis, onResetData, disabled,
}: {
  context: HistoryContext | undefined;
  onResetAnalysis: () => void;
  onResetData: (operation: () => Promise<CacheClearScope>) => Promise<CacheClearScope>;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const sessionRef = useRef<ClearSession | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<{ context: HistoryContext; status: ClearStatus; reset: boolean }>();
  const [confirmation, setConfirmation] = useState<HistoryContext>();
  const status = snapshot?.context === context ? snapshot?.status : undefined;
  const confirming = context !== undefined && confirmation === context;

  useLayoutEffect(() => {
    if (!context) return;
    const session = { context, busy: false };
    sessionRef.current = session;
    return () => {
      if (sessionRef.current === session) sessionRef.current = undefined;
    };
  }, [context]);

  async function clear(reset: boolean) {
    const session = sessionRef.current;
    if (disabled || !context || session?.context !== context || session.busy || (reset && !confirming)) return;
    session.busy = true;
    setConfirmation(undefined);
    const current = () => sessionRef.current === session;
    const publish = (next: ClearStatus) => {
      if (current()) setSnapshot({ context, status: next, reset });
    };
    publish('pending');
    try {
      const operation = async () => {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (!current() || !matchesHistoryContext(context, tab, browser.extension.inIncognitoContext)) {
          throw new Error('Local data context unavailable');
        }
        onResetAnalysis();
        const reply: unknown = await browser.runtime.sendMessage({
          type: reset ? 'phishguard:data:reset' : 'phishguard:cache:clear',
          context,
        });
        if (!current()) throw new Error('Local data operation ended');
        const [latest] = await browser.tabs.query({ active: true, currentWindow: true });
        const scope = parseCacheClearReply(reply);
        if (!current() || !scope || !matchesHistoryContext(context, latest, browser.extension.inIncognitoContext)) {
          throw new Error('Local data operation not confirmed');
        }
        return scope;
      };
      publish(reset ? await onResetData(operation) : await operation());
    } catch {
      publish('error');
    } finally {
      session.busy = false;
    }
  }

  const busy = disabled || status === 'pending';

  return (
    <>
      <div className="settings-page__card">
        <strong>{t('settings.cache.label')}</strong>
        <p className="settings-page__helper">
          {t(context ? 'settings.cache.description' : 'settings.cache.unavailable')}
        </p>
        {context && (
          <>
            <button type="button" className="settings-page__check-button" disabled={busy}
              aria-busy={status === 'pending' && !snapshot?.reset} onClick={() => void clear(false)}>
              {t(status === 'pending' && !snapshot?.reset ? 'settings.cache.pending' : 'settings.cache.clear')}
            </button>
            {status && status !== 'pending' && !snapshot?.reset && (
              <p className="settings-page__helper" role="status" aria-live="polite">
                {t(`settings.cache.${status}`)}
              </p>
            )}
          </>
        )}
      </div>
      {context && (
        <div className="settings-page__card">
          <strong>{t('settings.dataReset.label')}</strong>
          <p className="settings-page__helper">{t('settings.dataReset.description')}</p>
          <button type="button" className="settings-page__check-button" disabled={busy}
            aria-busy={status === 'pending' && snapshot?.reset}
            onClick={() => confirming ? void clear(true) : setConfirmation(context)}>
            {t(status === 'pending' && snapshot?.reset ? 'settings.cache.pending'
              : confirming ? 'settings.dataReset.confirm' : 'settings.dataReset.clear')}
          </button>
          {confirming && (
            <button type="button" className="settings-page__check-button"
              onClick={() => setConfirmation(undefined)}>
              {t('settings.dataReset.cancel')}
            </button>
          )}
          {status && status !== 'pending' && snapshot?.reset && (
            <p className="settings-page__helper" role="status" aria-live="polite">
              {t(`settings.dataReset.${status}`)}
            </p>
          )}
        </div>
      )}
    </>
  );
}
