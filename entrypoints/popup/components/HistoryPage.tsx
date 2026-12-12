import { memo, useState } from 'react';
import { Clock, ShieldCheck, Trash, WarningTriangle } from 'iconoir-react';
import { useTranslation } from 'react-i18next';

import type { AnalysisHistoryEntry } from '../../../lib/history/analysisHistory';
import { createHistoryFormatters } from '../../../lib/history/historyFormatters';
import type { AnalysisHistoryState } from '../hooks/useAnalysisHistory';
import '../HistoryPage.css';

interface HistoryPageProps {
  history: AnalysisHistoryState;
  onBack: () => void;
  onOpenSettings: () => void;
  onDelete: (id: string) => Promise<void>;
  onClear: () => Promise<void>;
}

export function HistoryPage({
  history,
  onBack,
  onOpenSettings,
  onDelete,
  onClear,
}: HistoryPageProps) {
  const { t } = useTranslation();
  const [confirmClear, setConfirmClear] = useState(false);

  return (
    <section className="history-page" aria-labelledby="history-title">
      <div className="history-page__top">
        <button
          type="button"
          className="history-page__back"
          onClick={onBack}
          title={t('history.back')}
          aria-label={t('history.back')}
        >
          <span aria-hidden="true">←</span>
        </button>
        <div className="history-page__heading">
          <h1 id="history-title">{t('history.title')}</h1>
          <p>{t('history.subtitle')}</p>
        </div>
      </div>

      {history.status === 'loading' && (
        <p className="history-page__notice" role="status">
          {t('history.loading')}
        </p>
      )}

      {!history.enabled && history.status === 'ready' && (
        <div className="history-page__notice">
          <span>{t('history.disabled')}</span>
          <button type="button" onClick={onOpenSettings}>
            {t('history.enableSettings')}
          </button>
        </div>
      )}

      {history.error && (
        <p className="history-page__error" role="alert">
          {t('history.storageError')}
        </p>
      )}

      {history.status === 'ready' && history.entries.length === 0 && (
        <div className="history-page__empty">
          <Clock width={25} height={25} strokeWidth={1.5} aria-hidden="true" />
          <strong>{t('history.emptyTitle')}</strong>
          <p>{t('history.emptyDescription')}</p>
        </div>
      )}

      {history.entries.length > 0 && (
        <>
          <div className="history-page__toolbar">
            <span>{t('history.count', { count: history.entries.length })}</span>
            {!confirmClear && (
              <button
                type="button"
                className="history-page__clear"
                disabled={history.busy}
                onClick={() => setConfirmClear(true)}
              >
                {t('history.clear')}
              </button>
            )}
          </div>

          {confirmClear && (
            <div
              className="history-page__confirm"
              role="group"
              aria-label={t('history.confirmClear')}
            >
              <span>{t('history.confirmClear')}</span>
              <div>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  disabled={history.busy}
                >
                  {t('history.cancel')}
                </button>
                <button
                  type="button"
                  className="history-page__confirm-delete"
                  disabled={history.busy}
                  onClick={() => {
                    void onClear().then(() => setConfirmClear(false));
                  }}
                >
                  {t('history.deleteAll')}
                </button>
              </div>
            </div>
          )}

          <HistoryList entries={history.entries} busy={history.busy} onDelete={onDelete} />
          <p className="history-page__disclaimer">{t('history.disclaimer')}</p>
        </>
      )}
    </section>
  );
}

interface HistoryListProps {
  entries: readonly AnalysisHistoryEntry[];
  busy: boolean;
  onDelete: (id: string) => Promise<void>;
}

// Keep toolbar-only updates outside the list. Locale changes still update this
// component through its own translation subscription.
const HistoryList = memo(function HistoryList({ entries, busy, onDelete }: HistoryListProps) {
  const { t, i18n } = useTranslation();
  const { formatDate, formatFullDate, formatScore } = createHistoryFormatters(
    i18n.resolvedLanguage,
  );

  return (
    <ul className="history-page__list">
      {entries.map((entry) => {
        const flagged = entry.prediction === 'potential_phishing';
        const StatusIcon = flagged ? WarningTriangle : ShieldCheck;
        const score = formatScore(entry.score);

        return (
          <li className="history-page__item" key={entry.id}>
            <div className="history-page__item-top">
              <span
                className={`history-page__status-icon ${flagged ? 'history-page__icon--danger' : 'history-page__icon--safe'}`}
                aria-hidden="true"
              >
                <StatusIcon width={18} height={18} strokeWidth={1.8} />
              </span>
              <div className="history-page__item-main">
                <strong title={entry.origin}>{entry.hostname}</strong>
                <span
                  className={
                    flagged ? 'history-page__status--danger' : 'history-page__status--safe'
                  }
                >
                  {t(flagged ? 'result.phishingTitle' : 'result.safeTitle')}
                </span>
              </div>
              <span
                className="history-page__score"
                aria-label={`${t('history.score')}: ${score}`}
                title={t('history.score')}
              >
                <small aria-hidden="true">{t('history.scoreShort')}</small>
                <strong aria-hidden="true">{score}</strong>
              </span>
              <button
                className="history-page__delete"
                type="button"
                disabled={busy}
                aria-label={t('history.deleteOne', { hostname: entry.hostname })}
                title={t('history.deleteOne', { hostname: entry.hostname })}
                onClick={() => void onDelete(entry.id)}
              >
                <Trash width={17} height={17} strokeWidth={1.8} />
              </button>
            </div>
            <div className="history-page__item-meta">
              <time
                dateTime={new Date(entry.checkedAt).toISOString()}
                title={formatFullDate(entry.checkedAt)}
              >
                {formatDate(entry.checkedAt)}
              </time>
              <span className="history-page__model" title={entry.modelVersion}>
                {t('history.model')}: {entry.modelVersion}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
});
