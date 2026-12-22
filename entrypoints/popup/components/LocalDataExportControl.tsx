import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import type { HistoryContext } from '../../../lib/history/historyAccess';
import { exportLocalData } from '../../../lib/privacy/localDataExport';
import { StorageDeadline } from '../../../lib/storage/storageDeadline';
import { POPUP_LANGUAGE_STORAGE_KEY } from '../../../i18n/popupLanguageDetector';

type ExportStatus = 'pending' | 'requested' | 'error';
type ExportSession = { context: HistoryContext; busy: boolean };

function requestDownload(filename: string, json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Allow the browser to consume the URL before releasing it. Closing the
    // popup also disposes its document-owned object URLs.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export function LocalDataExportControl({
  context, disabled,
}: {
  context: HistoryContext | undefined;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const sessionRef = useRef<ExportSession | undefined>(undefined);
  const deadlineRef = useRef(new StorageDeadline());
  const [snapshot, setSnapshot] = useState<{ context: HistoryContext; status: ExportStatus }>();
  const status = snapshot?.context === context ? snapshot?.status : undefined;

  useLayoutEffect(() => {
    if (!context) return;
    const session = { context, busy: false };
    sessionRef.current = session;
    return () => {
      if (sessionRef.current === session) sessionRef.current = undefined;
    };
  }, [context]);

  async function download() {
    const session = sessionRef.current;
    if (disabled || !context || session?.context !== context || session.busy) return;
    session.busy = true;
    const current = () => sessionRef.current === session;
    const publish = (next: ExportStatus) => {
      if (current()) setSnapshot({ context, status: next });
    };
    publish('pending');
    try {
      await exportLocalData(context, {
        activeTab: async () => (await browser.tabs.query({ active: true, currentWindow: true }))[0],
        privateProcess: () => browser.extension.inIncognitoContext,
        readPreferences: (keys) => browser.storage.local.get(keys),
        readLanguage: () => globalThis.localStorage.getItem(POPUP_LANGUAGE_STORAGE_KEY),
        readHistory: (requestContext) => browser.runtime.sendMessage({
          type: 'phishguard:history:read', context: requestContext,
        }),
        download: requestDownload,
      }, current, deadlineRef.current);
      publish('requested');
    } catch {
      publish('error');
    } finally {
      session.busy = false;
    }
  }

  return (
    <div className="settings-page__card">
      <strong>{t('settings.dataExport.label')}</strong>
      <p className="settings-page__helper">
        {t(context ? 'settings.dataExport.description' : 'settings.dataExport.unavailable')}
      </p>
      {context && (
        <>
          <button
            type="button"
            className="settings-page__check-button"
            disabled={disabled || status === 'pending'}
            aria-busy={status === 'pending'}
            onClick={() => void download()}
          >
            {t(status === 'pending' ? 'settings.dataExport.pending' : 'settings.dataExport.download')}
          </button>
          {status && status !== 'pending' && (
            <p className="settings-page__helper" role="status" aria-live="polite">
              {t(`settings.dataExport.${status}`)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
