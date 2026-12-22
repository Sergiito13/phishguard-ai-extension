import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { parseCacheClearReply } from '../../../lib/analysis/cacheControl';
import { matchesHistoryContext, type HistoryContext } from '../../../lib/history/historyAccess';

type ClearStatus = 'pending' | 'session' | 'memory' | 'error';
type ClearSession = { context: HistoryContext; busy: boolean };

export function CacheClearControl({
  context,
  onResetAnalysis,
}: {
  context: HistoryContext | undefined;
  onResetAnalysis: () => void;
}) {
  const { t } = useTranslation();
  const sessionRef = useRef<ClearSession | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<{ context: HistoryContext; status: ClearStatus }>();
  const status = snapshot?.context === context ? snapshot?.status : undefined;

  useLayoutEffect(() => {
    if (!context) return;
    const session = { context, busy: false };
    sessionRef.current = session;
    return () => {
      if (sessionRef.current === session) sessionRef.current = undefined;
    };
  }, [context]);

  async function clear() {
    const session = sessionRef.current;
    if (!context || session?.context !== context || session.busy) return;
    session.busy = true;
    const current = () => sessionRef.current === session;
    const publish = (next: ClearStatus) => {
      if (current()) setSnapshot({ context, status: next });
    };
    publish('pending');
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!current() || !matchesHistoryContext(context, tab, browser.extension.inIncognitoContext)) {
        throw new Error('Cache context unavailable');
      }
      // Forget the classification shown by this popup as well as aborting its request.
      onResetAnalysis();
      const reply: unknown = await browser.runtime.sendMessage({
        type: 'phishguard:cache:clear',
        context,
      });
      if (!current()) return;
      const [latest] = await browser.tabs.query({ active: true, currentWindow: true });
      const scope = parseCacheClearReply(reply);
      if (!scope || !matchesHistoryContext(context, latest, browser.extension.inIncognitoContext)) {
        throw new Error('Cache clear not confirmed');
      }
      publish(scope);
    } catch {
      publish('error');
    } finally {
      session.busy = false;
    }
  }

  return (
    <div className="settings-page__card">
      <strong>{t('settings.cache.label')}</strong>
      <p className="settings-page__helper">
        {t(context ? 'settings.cache.description' : 'settings.cache.unavailable')}
      </p>
      {context && (
        <>
          <button
            type="button"
            className="settings-page__check-button"
            disabled={status === 'pending'}
            aria-busy={status === 'pending'}
            onClick={() => void clear()}
          >
            {t(status === 'pending' ? 'settings.cache.pending' : 'settings.cache.clear')}
          </button>
          {status && status !== 'pending' && (
            <p className="settings-page__helper" role="status" aria-live="polite">
              {t(`settings.cache.${status}`)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
