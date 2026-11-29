import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';

const AUTO_ANALYZE_STORAGE_KEY = 'phishguard:autoAnalyzeOnOpen';

export interface AnalysisPreferencesState {
  status: 'loading' | 'ready' | 'saving' | 'error';
  autoAnalyzeOnOpen: boolean;
}

/** Extension-local preference. Default is manual analysis (off). */
export function useAnalysisPreferences() {
  const [state, setState] = useState<AnalysisPreferencesState>({
    status: 'loading',
    autoAnalyzeOnOpen: false,
  });

  useEffect(() => {
    let cancelled = false;

    async function loadPreferences() {
      try {
        const stored = await browser.storage.local.get(AUTO_ANALYZE_STORAGE_KEY);
        if (!cancelled) {
          setState({
            status: 'ready',
            autoAnalyzeOnOpen: stored[AUTO_ANALYZE_STORAGE_KEY] === true,
          });
        }
      } catch (error) {
        console.error('Unable to load PhishGuard analysis preferences', error);
        if (!cancelled) setState({ status: 'error', autoAnalyzeOnOpen: false });
      }
    }

    void loadPreferences();
    return () => {
      cancelled = true;
    };
  }, []);

  const setAutoAnalyzeOnOpen = useCallback(
    async (enabled: boolean) => {
      if (state.status !== 'ready') return;

      setState((previous) => ({ ...previous, status: 'saving' }));
      try {
        await browser.storage.local.set({ [AUTO_ANALYZE_STORAGE_KEY]: enabled });
        setState({ status: 'ready', autoAnalyzeOnOpen: enabled });
      } catch (error) {
        console.error('Unable to save PhishGuard analysis preferences', error);
        setState((previous) => ({ ...previous, status: 'error' }));
      }
    },
    [state.status],
  );

  return { state, setAutoAnalyzeOnOpen };
}
