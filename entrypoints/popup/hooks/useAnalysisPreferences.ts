import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { CacheClearScope } from '../../../lib/analysis/sessionCache';

import {
  createPreferencesRecovery,
  initialPreferencesState,
  type AnalysisPreferencesState,
} from '../../../lib/preferences/preferencesRecovery';

export type { AnalysisPreferencesState } from '../../../lib/preferences/preferencesRecovery';

export function useAnalysisPreferences() {
  const [state, setState] = useState<AnalysisPreferencesState>(initialPreferencesState);
  const session = useRef<ReturnType<typeof createPreferencesRecovery> | null>(null);

  useEffect(() => {
    const recovery = createPreferencesRecovery(
      {
        read: (keys) => browser.storage.local.get(keys),
        contains: (query) => browser.permissions.contains(query),
        request: (query) => browser.permissions.request(query),
        write: (changes) => browser.storage.local.set(changes),
      },
      setState,
    );
    session.current = recovery;
    void recovery.load();
    return () => {
      session.current = null;
      recovery.dispose();
    };
  }, []);

  const retryPreferences = useCallback(async () => {
    await session.current?.load();
  }, []);
  const setAutoAnalyzeOnOpen = useCallback(async (enabled: boolean) => {
    await session.current?.change('autoAnalyzeOnOpen', enabled);
  }, []);
  const setBackgroundAnalysisEnabled = useCallback(async (enabled: boolean) => {
    await session.current?.change('backgroundAnalysisEnabled', enabled);
  }, []);
  const setThreatNotificationsEnabled = useCallback(async (enabled: boolean) => {
    await session.current?.change('threatNotificationsEnabled', enabled);
  }, []);
  const setInPageWarningsEnabled = useCallback(async (enabled: boolean) => {
    await session.current?.change('inPageWarningsEnabled', enabled);
  }, []);

  const resetAnalysisData = useCallback((operation: () => Promise<CacheClearScope>) => {
    const recovery = session.current;
    return recovery ? recovery.reset(operation) : Promise.reject(new Error('Preferences unavailable'));
  }, []);

  return {
    state,
    resetAnalysisData,
    retryPreferences,
    setAutoAnalyzeOnOpen,
    setBackgroundAnalysisEnabled,
    setThreatNotificationsEnabled,
    setInPageWarningsEnabled,
  };
}
