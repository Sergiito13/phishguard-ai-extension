import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';

import {
  AUTO_ANALYZE_ON_OPEN_KEY,
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
} from '../../../lib/preferences/analysisPreferences';

export interface AnalysisPreferencesState {
  status: 'loading' | 'ready' | 'saving' | 'error';
  autoAnalyzeOnOpen: boolean;
  backgroundAnalysisEnabled: boolean;
  threatNotificationsEnabled: boolean;
  inPageWarningsEnabled: boolean;
  permissionDenied: boolean;
  notificationsPermissionDenied: boolean;
  inPagePermissionDenied: boolean;
}

const initialState: AnalysisPreferencesState = {
  status: 'loading',
  autoAnalyzeOnOpen: false,
  backgroundAnalysisEnabled: false,
  threatNotificationsEnabled: false,
  inPageWarningsEnabled: false,
  permissionDenied: false,
  notificationsPermissionDenied: false,
  inPagePermissionDenied: false,
};

export function useAnalysisPreferences() {
  const [state, setState] = useState<AnalysisPreferencesState>(initialState);

  useEffect(() => {
    let cancelled = false;

    async function loadPreferences() {
      try {
        const stored = await browser.storage.local.get([
          AUTO_ANALYZE_ON_OPEN_KEY,
          BACKGROUND_ANALYSIS_ENABLED_KEY,
          THREAT_NOTIFICATIONS_ENABLED_KEY,
          IN_PAGE_WARNINGS_ENABLED_KEY,
          IN_PAGE_WARNINGS_ENABLED_KEY,
        ]);
        const storedBackgroundEnabled = stored[BACKGROUND_ANALYSIS_ENABLED_KEY] === true;
        const permissionGranted = storedBackgroundEnabled
          ? await browser.permissions.contains({ permissions: ['tabs'] })
          : false;

        const alertsStored = stored[THREAT_NOTIFICATIONS_ENABLED_KEY] === true;
        const notificationsGranted = alertsStored
          ? await browser.permissions.contains({ permissions: ['notifications'] })
          : false;

        const inPageStored = stored[IN_PAGE_WARNINGS_ENABLED_KEY] === true;
        const inPageGranted = inPageStored
          ? await browser.permissions.contains({
              permissions: ['scripting'],
              origins: ['http://*/*', 'https://*/*'],
            })
          : false;

        if (inPageStored && !inPageGranted) {
          await browser.storage.local.set({ [IN_PAGE_WARNINGS_ENABLED_KEY]: false });
        }

        if (alertsStored && !notificationsGranted) {
          await browser.storage.local.set({ [THREAT_NOTIFICATIONS_ENABLED_KEY]: false });
        }

        // Permission might have been revoked from the browser settings.
        if (storedBackgroundEnabled && !permissionGranted) {
          await browser.storage.local.set({ [BACKGROUND_ANALYSIS_ENABLED_KEY]: false });
        }

        if (!cancelled) {
          setState({
            status: 'ready',
            autoAnalyzeOnOpen: stored[AUTO_ANALYZE_ON_OPEN_KEY] === true,
            backgroundAnalysisEnabled: storedBackgroundEnabled && permissionGranted,
            threatNotificationsEnabled: alertsStored && notificationsGranted,
            inPageWarningsEnabled: inPageStored && inPageGranted,
            permissionDenied: false,
            notificationsPermissionDenied: false,
            inPagePermissionDenied: false,
          });
        }
      } catch (error) {
        console.error('Unable to load PhishGuard analysis preferences', error);
        if (!cancelled) setState({ ...initialState, status: 'error' });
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
        await browser.storage.local.set({ [AUTO_ANALYZE_ON_OPEN_KEY]: enabled });
        setState((previous) => ({ ...previous, status: 'ready', autoAnalyzeOnOpen: enabled }));
      } catch (error) {
        console.error('Unable to save PhishGuard analysis preferences', error);
        setState((previous) => ({ ...previous, status: 'error' }));
      }
    },
    [state.status],
  );

  const setBackgroundAnalysisEnabled = useCallback(
    async (enabled: boolean) => {
      if (state.status !== 'ready') return;
      setState((previous) => ({ ...previous, status: 'saving', permissionDenied: false }));

      try {
        if (enabled) {
          // Called directly from the switch click handler, before any await.
          // The browser may display a permission prompt.
          const granted = await browser.permissions.request({ permissions: ['tabs'] });
          if (!granted) {
            setState((previous) => ({
              ...previous,
              status: 'ready',
              backgroundAnalysisEnabled: false,
              permissionDenied: true,
            }));
            return;
          }
        }

        await browser.storage.local.set({ [BACKGROUND_ANALYSIS_ENABLED_KEY]: enabled });
        setState((previous) => ({
          ...previous,
          status: 'ready',
          backgroundAnalysisEnabled: enabled,
          permissionDenied: false,
        }));
      } catch (error) {
        console.error('Unable to update PhishGuard background analysis preference', error);
        setState((previous) => ({ ...previous, status: 'error' }));
      }
    },
    [state.status],
  );

  const setThreatNotificationsEnabled = useCallback(
    async (enabled: boolean) => {
      if (state.status !== 'ready') return;
      setState((previous) => ({
        ...previous,
        status: 'saving',
        notificationsPermissionDenied: false,
      }));

      try {
        if (enabled) {
          // Must be called directly from the user-click handler.
          const granted = await browser.permissions.request({ permissions: ['notifications'] });
          if (!granted) {
            setState((previous) => ({
              ...previous,
              status: 'ready',
              threatNotificationsEnabled: false,
              notificationsPermissionDenied: true,
            }));
            return;
          }
        }
        await browser.storage.local.set({ [THREAT_NOTIFICATIONS_ENABLED_KEY]: enabled });
        setState((previous) => ({
          ...previous,
          status: 'ready',
          threatNotificationsEnabled: enabled,
          notificationsPermissionDenied: false,
        }));
      } catch (error) {
        console.error('Unable to change PhishGuard threat notifications', error);
        setState((previous) => ({ ...previous, status: 'error' }));
      }
    },
    [state.status],
  );

  const setInPageWarningsEnabled = useCallback(
    async (enabled: boolean) => {
      if (state.status !== 'ready') return;
      setState((previous) => ({
        ...previous,
        status: 'saving',
        inPagePermissionDenied: false,
      }));
      try {
        if (enabled) {
          // Must be requested directly from the user's click: wide host access is optional.
          const granted = await browser.permissions.request({
            permissions: ['scripting'],
            origins: ['http://*/*', 'https://*/*'],
          });
          if (!granted) {
            setState((previous) => ({
              ...previous,
              status: 'ready',
              inPageWarningsEnabled: false,
              inPagePermissionDenied: true,
            }));
            return;
          }
        }

        await browser.storage.local.set({ [IN_PAGE_WARNINGS_ENABLED_KEY]: enabled });
        setState((previous) => ({
          ...previous,
          status: 'ready',
          inPageWarningsEnabled: enabled,
          inPagePermissionDenied: false,
        }));
      } catch (error) {
        console.error('Unable to update PhishGuard in-page warnings preference', error);
        setState((previous) => ({ ...previous, status: 'error' }));
      }
    },
    [state.status],
  );

  return {
    state,
    setAutoAnalyzeOnOpen,
    setBackgroundAnalysisEnabled,
    setThreatNotificationsEnabled,
    setInPageWarningsEnabled,
  };
}
