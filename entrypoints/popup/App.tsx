import { lazy, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { PopupHeader } from './components/PopupHeader';
import { CurrentWebsite } from './components/CurrentWebsite';
import { ScanStatus } from './components/ScanStatus';
import { ScanButton } from './components/ScanButton';
import { AnalysisResult } from './components/AnalysisResult';
import { DeferredView } from './components/DeferredView';
import { resolveHistoryView, type PopupView } from '../../lib/history/historyView';

import { useActiveTab } from './hooks/useActiveTab';
import { useAnalysisPreferences } from './hooks/useAnalysisPreferences';
import { useUrlAnalysis } from './hooks/useUrlAnalysis';
import type { ScanStatusType } from './components/ScanStatus';

// Preserve the existing stylesheet order and outer layout during lazy loading.
import './SettingsPage.css';
import './BackgroundAnalysis.css';
import './HistoryPage.css';
import './App.css';
import './AnalysisResult.css';
import './CompactLayout.css';

const HistoryViews = lazy(() =>
  import('./components/HistoryViews').then((module) => ({ default: module.HistoryViews })),
);

const AnalysisDetails = lazy(() =>
  import('./components/AnalysisDetails').then((module) => ({ default: module.AnalysisDetails })),
);

const ProtectionCenter = lazy(() =>
  import('./components/ProtectionCenter').then((module) => ({ default: module.ProtectionCenter })),
);
const ProtectionDiagnostics = lazy(() =>
  import('./components/ProtectionDiagnostics').then((module) => ({
    default: module.ProtectionDiagnostics,
  })),
);
type ResultView = 'summary' | 'details';

function App() {
  const { t } = useTranslation();
  const website = useActiveTab();
  const { state: analysis, analyze, reset } = useUrlAnalysis(website);
  const preferenceControls = useAnalysisPreferences();
  const preferences = preferenceControls.state;

  const automaticScanDecisionTaken = useRef(false);
  const hasOpenedSettings = useRef(false);

  const [resultView, setResultView] = useState<ResultView>('summary');
  const [popupView, setPopupView] = useState<PopupView | 'protection' | 'diagnostic' | 'lab'>(
    'analysis',
  );

  // Decide once per popup opening, after both the tab and the saved preference load.
  // React StrictMode can re-run effects in development; the ref prevents duplicates.
  useEffect(() => {
    if (
      automaticScanDecisionTaken.current ||
      (preferences.status !== 'ready' && preferences.status !== 'error') ||
      website.status === 'loading'
    ) {
      return;
    }

    automaticScanDecisionTaken.current = true;

    if (
      preferences.status === 'ready' &&
      preferences.autoAnalyzeOnOpen &&
      website.status === 'ready' &&
      website.historyContext !== undefined &&
      analysis.status === 'idle' &&
      !hasOpenedSettings.current
    ) {
      void analyze();
    }
  }, [preferences.status, preferences.autoAnalyzeOnOpen, website, analysis.status, analyze]);

  const isWebsiteAvailable = website.status === 'ready';
  const isScanning = analysis.status === 'scanning';
  const result =
    website.status === 'ready' && analysis.status === 'success' ? analysis.result : null;
  const hasResult = result !== null;
  const isDetailsView = hasResult && resultView === 'details';
  const historyAvailable = website.historyContext !== undefined;
  const historyView = resolveHistoryView(
    popupView === 'protection' || popupView === 'diagnostic' || popupView === 'lab'
      ? 'analysis'
      : popupView,
    website.historyContext,
  );
  const isProtectionView =
    popupView === 'protection' && website.status === 'ready' && !!website.historyContext;
  const isSettingsView = historyView === 'settings';
  const isHistoryView = historyView === 'history';

  let scanStatus: ScanStatusType = 'idle';
  if (website.status === 'loading') scanStatus = 'loading';
  else if (website.status === 'unavailable') scanStatus = 'unavailable';
  else if (analysis.status === 'scanning') scanStatus = 'scanning';
  else if (analysis.status === 'error') scanStatus = 'error';

  let statusDescription: string | undefined;
  if (website.status === 'unavailable' && website.reason !== 'unsupported') {
    statusDescription = t('website.noAccessDescription');
  } else if (analysis.status === 'error') {
    statusDescription = analysis.interpolation
      ? t(analysis.translationKey, analysis.interpolation)
      : t(analysis.translationKey);
  }

  const disabledReason =
    website.status === 'loading'
      ? t('website.loadingReason')
      : website.status === 'unavailable'
        ? t('website.unavailableReason')
        : undefined;

  function handleScan() {
    if (website.status !== 'ready' || isScanning) return;
    setResultView('summary');
    void analyze(true);
  }

  const toggleSettings = useCallback(() => {
    hasOpenedSettings.current = true;
    setPopupView((current) => (current === 'settings' ? 'analysis' : 'settings'));
  }, []);

  const toggleHistory = useCallback(() => {
    if (!historyAvailable) return;
    hasOpenedSettings.current = true;
    setPopupView((current) => (current === 'history' ? 'analysis' : 'history'));
  }, [historyAvailable]);

  const showDetails = useCallback(() => setResultView('details'), []);

  const popupClassName = isHistoryView
    ? 'popup popup--history'
    : isSettingsView
      ? 'popup popup--settings'
      : isDetailsView
        ? 'popup popup--details'
        : hasResult
          ? 'popup popup--result'
          : 'popup';

  return (
    <div className={popupClassName}>
      <PopupHeader
        isSettingsOpen={isSettingsView}
        onSettingsClick={toggleSettings}
        isHistoryOpen={isHistoryView}
        historyAvailable={historyAvailable}
        onHistoryClick={toggleHistory}
      />

      <main className="popup-content">
        {popupView === 'lab' || popupView === 'diagnostic' ? (
          <DeferredView
            key={website.status === 'ready' ? website.revision : website.status}
            onBack={() => setPopupView('analysis')}
          >
            <ProtectionDiagnostics
              lab={popupView === 'lab'}
              context={
                website.status === 'ready' && website.historyContext
                  ? { ...website.historyContext, origin: new URL(website.url).origin }
                  : undefined
              }
              onBack={() => setPopupView('analysis')}
              onSettings={() => setPopupView('settings')}
            />
          </DeferredView>
        ) : isProtectionView && website.status === 'ready' && website.historyContext ? (
          <DeferredView key={website.revision} onBack={() => setPopupView('analysis')}>
            <ProtectionCenter
              context={website.historyContext}
              origin={new URL(website.url).origin}
              onBack={() => setPopupView('analysis')}
              onSettings={() => setPopupView('settings')}
            />
          </DeferredView>
        ) : historyView ? (
          <DeferredView onBack={() => setPopupView('analysis')}>
            <HistoryViews
              view={historyView}
              context={website.historyContext}
              preferences={preferenceControls}
              onResetAnalysis={reset}
              onBack={() => setPopupView('analysis')}
              onOpenSettings={() => setPopupView('settings')}
              onOpenHistory={() => {
                if (!historyAvailable) return;
                hasOpenedSettings.current = true;
                setPopupView('history');
              }}
            />
          </DeferredView>
        ) : (
          <section className="popup-section">
            {result && website.status === 'ready' ? (
              isDetailsView ? (
                <DeferredView key="details" onBack={() => setResultView('summary')}>
                  <AnalysisDetails result={result} onBack={() => setResultView('summary')} />
                </DeferredView>
              ) : (
                <AnalysisResult
                  result={result}
                  hostname={website.hostname}
                  onShowDetails={showDetails}
                />
              )
            ) : (
              <>
                <h2 className="popup-section__title">{t('website.title')}</h2>
                <CurrentWebsite website={website} />
                <ScanStatus status={scanStatus} description={statusDescription} />
              </>
            )}

            {!isDetailsView && website.status === 'ready' && website.historyContext && (
              <button
                type="button"
                className="settings-page__history-open"
                style={{ marginTop: 12, marginBottom: 8 }}
                onClick={() => setPopupView('protection')}
              >
                {t('protection.title')}
              </button>
            )}
            {!isDetailsView && (
              <button
                type="button"
                className="settings-page__history-open"
                style={{ marginBottom: 8 }}
                onClick={() => {
                  hasOpenedSettings.current = true;
                  setPopupView('diagnostic');
                }}
              >
                {t('diagnostic.title')}
              </button>
            )}
            {!isDetailsView && (
              <button
                type="button"
                className="settings-page__history-open"
                style={{ marginBottom: 8 }}
                onClick={() => {
                  hasOpenedSettings.current = true;
                  setPopupView('lab');
                }}
              >
                {t('lab.title')}
              </button>
            )}
            {!isDetailsView && (
              <ScanButton
                onScan={handleScan}
                disabled={!isWebsiteAvailable}
                disabledReason={disabledReason}
                isScanning={isScanning}
                hasResult={hasResult}
                retryableError={analysis.status === 'error' && analysis.retryable}
              />
            )}
          </section>
        )}
      </main>

      <footer className="popup-footer">
        <span>{t('footer.poweredBy')}</span>
        <span>v0.1.0</span>
      </footer>
    </div>
  );
}

export default App;
