import { lazy } from 'react';
import type { HistoryContext } from '../../../lib/history/historyAccess';
import type { HistoryView } from '../../../lib/history/historyView';
import { useAnalysisHistory } from '../hooks/useAnalysisHistory';
import type { useAnalysisPreferences } from '../hooks/useAnalysisPreferences';
import { DeferredView } from './DeferredView';

const SettingsPage = lazy(() =>
  import('./SettingsPage').then((module) => ({ default: module.SettingsPage })),
);
const HistoryPage = lazy(() =>
  import('./HistoryPage').then((module) => ({ default: module.HistoryPage })),
);

interface HistoryViewsProps {
  view: HistoryView;
  context: HistoryContext | undefined;
  preferences: ReturnType<typeof useAnalysisPreferences>;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenHistory: () => void;
  onResetAnalysis: () => void;
}

/** Mounted only on demand; both secondary views share the same history session. */
export function HistoryViews({
  view,
  context,
  preferences,
  onBack,
  onOpenSettings,
  onOpenHistory,
  onResetAnalysis,
}: HistoryViewsProps) {
  const { state: history, setEnabled, removeEntry, clearHistory, setRetentionDays } = useAnalysisHistory(context);

  return view === 'settings' ? (
    <DeferredView key="settings" onBack={onBack}>
      <SettingsPage
        onBack={onBack}
        preferences={preferences.state}
        onRetryPreferences={preferences.retryPreferences}
        onAutomaticAnalysisChange={preferences.setAutoAnalyzeOnOpen}
        onBackgroundAnalysisChange={preferences.setBackgroundAnalysisEnabled}
        onThreatNotificationsChange={preferences.setThreatNotificationsEnabled}
        onInPageWarningsChange={preferences.setInPageWarningsEnabled}
        history={history}
        onHistoryChange={setEnabled}
        onRetentionChange={setRetentionDays}
        onViewHistory={onOpenHistory}
        context={context}
        onResetAnalysis={onResetAnalysis}
        onResetData={preferences.resetAnalysisData}
      />
    </DeferredView>
  ) : (
    <DeferredView key="history" onBack={onBack}>
      <HistoryPage
        history={{ ...history, busy: history.busy || preferences.state.status === 'saving' }}
        onBack={onBack}
        onOpenSettings={onOpenSettings}
        onDelete={removeEntry}
        onClear={clearHistory}
      />
    </DeferredView>
  );
}
