import { lazy, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { PopupHeader } from './components/PopupHeader';
import { CurrentWebsite } from './components/CurrentWebsite';
import { ScanStatus } from './components/ScanStatus';
import { ScanButton } from './components/ScanButton';
import { AnalysisResult } from './components/AnalysisResult';
import { DeferredView } from './components/DeferredView';

import { useActiveTab } from './hooks/useActiveTab';
import { useAnalysisPreferences } from './hooks/useAnalysisPreferences';
import { useAnalysisHistory } from './hooks/useAnalysisHistory';
import { useUrlAnalysis } from './hooks/useUrlAnalysis';
import type { ScanStatusType } from './components/ScanStatus';

// Preserve the existing stylesheet order and outer layout during lazy loading.
import './SettingsPage.css';
import './BackgroundAnalysis.css';
import './HistoryPage.css';
import './App.css';
import './AnalysisResult.css';
import './CompactLayout.css';

const AnalysisDetails = lazy(() =>
  import('./components/AnalysisDetails').then((module) => ({ default: module.AnalysisDetails })),
);
const SettingsPage = lazy(() =>
  import('./components/SettingsPage').then((module) => ({ default: module.SettingsPage })),
);
const HistoryPage = lazy(() =>
  import('./components/HistoryPage').then((module) => ({ default: module.HistoryPage })),
);

type ResultView = 'summary' | 'details';
type PopupView = 'analysis' | 'settings' | 'history';

function App() {
  const { t } = useTranslation();
  const website = useActiveTab();
  const { state: analysis, analyze } = useUrlAnalysis(website);
  const {
    state: preferences,
    setAutoAnalyzeOnOpen,
    setBackgroundAnalysisEnabled,
    setThreatNotificationsEnabled,
    setInPageWarningsEnabled,
  } = useAnalysisPreferences();
  const {
    state: history,
    setEnabled: setHistoryEnabled,
    removeEntry,
    clearHistory,
  } = useAnalysisHistory(website.historyContext);

  const automaticScanDecisionTaken = useRef(false);
  const hasOpenedSettings = useRef(false);

  const [resultView, setResultView] = useState<ResultView>('summary');
  const [popupView, setPopupView] = useState<PopupView>('analysis');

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
  const isSettingsView = popupView === 'settings';
  const historyAvailable = history.status !== 'unavailable';
  const isHistoryView = popupView === 'history' && historyAvailable;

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

  function toggleSettings() {
    hasOpenedSettings.current = true;
    setPopupView((current) => (current === 'settings' ? 'analysis' : 'settings'));
  }

  function toggleHistory() {
    if (!historyAvailable) return;
    hasOpenedSettings.current = true;
    setPopupView((current) => (current === 'history' ? 'analysis' : 'history'));
  }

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
        {isSettingsView ? (
          <DeferredView key="settings" onBack={() => setPopupView('analysis')}>
            <SettingsPage
              onBack={() => setPopupView('analysis')}
              preferences={preferences}
              onAutomaticAnalysisChange={setAutoAnalyzeOnOpen}
              onBackgroundAnalysisChange={setBackgroundAnalysisEnabled}
              onThreatNotificationsChange={setThreatNotificationsEnabled}
              onInPageWarningsChange={setInPageWarningsEnabled}
              history={history}
              onHistoryChange={setHistoryEnabled}
              onViewHistory={() => {
                if (!historyAvailable) return;
                hasOpenedSettings.current = true;
                setPopupView('history');
              }}
            />
          </DeferredView>
        ) : isHistoryView ? (
          <DeferredView key="history" onBack={() => setPopupView('analysis')}>
            <HistoryPage
              history={history}
              onBack={() => setPopupView('analysis')}
              onOpenSettings={() => setPopupView('settings')}
              onDelete={removeEntry}
              onClear={clearHistory}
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
                  onShowDetails={() => setResultView('details')}
                />
              )
            ) : (
              <>
                <h2 className="popup-section__title">{t('website.title')}</h2>
                <CurrentWebsite website={website} />
                <ScanStatus status={scanStatus} description={statusDescription} />
              </>
            )}

            {!isDetailsView && (
              <ScanButton
                onScan={handleScan}
                disabled={!isWebsiteAvailable}
                disabledReason={disabledReason}
                isScanning={isScanning}
                hasResult={hasResult}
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
