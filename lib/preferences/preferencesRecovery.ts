import {
  AUTO_ANALYZE_ON_OPEN_KEY,
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
} from './analysisPreferences';
import { loadAnalysisPreferences, type PreferenceLoadIO } from './loadAnalysisPreferences';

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

export const initialPreferencesState: AnalysisPreferencesState = {
  status: 'loading',
  autoAnalyzeOnOpen: false,
  backgroundAnalysisEnabled: false,
  threatNotificationsEnabled: false,
  inPageWarningsEnabled: false,
  permissionDenied: false,
  notificationsPermissionDenied: false,
  inPagePermissionDenied: false,
};

type PermissionQuery = Parameters<PreferenceLoadIO['contains']>[0];
type PreferenceName =
  | 'autoAnalyzeOnOpen'
  | 'backgroundAnalysisEnabled'
  | 'threatNotificationsEnabled'
  | 'inPageWarningsEnabled';
type DenialFlag = 'permissionDenied' | 'notificationsPermissionDenied' | 'inPagePermissionDenied';

type PreferenceRecoveryIO = PreferenceLoadIO & {
  request: (query: PermissionQuery) => Promise<boolean>;
};

const options: Record<
  PreferenceName,
  { key: string; permission?: PermissionQuery; denied?: DenialFlag }
> = {
  autoAnalyzeOnOpen: { key: AUTO_ANALYZE_ON_OPEN_KEY },
  backgroundAnalysisEnabled: {
    key: BACKGROUND_ANALYSIS_ENABLED_KEY,
    permission: { permissions: ['tabs'] },
    denied: 'permissionDenied',
  },
  threatNotificationsEnabled: {
    key: THREAT_NOTIFICATIONS_ENABLED_KEY,
    permission: { permissions: ['notifications'] },
    denied: 'notificationsPermissionDenied',
  },
  inPageWarningsEnabled: {
    key: IN_PAGE_WARNINGS_ENABLED_KEY,
    permission: { permissions: ['scripting'], origins: ['http://*/*', 'https://*/*'] },
    denied: 'inPagePermissionDenied',
  },
};

/** A single popup owns one operation at a time; errors require a fresh read, never a replay. */
export function createPreferencesRecovery(
  io: PreferenceRecoveryIO,
  publish: (state: AnalysisPreferencesState) => void,
) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let state = initialPreferencesState;
  let busy = false;

  function update(changes: Partial<AnalysisPreferencesState>) {
    if (signal.aborted) return;
    state = { ...state, ...changes };
    publish(state);
  }

  async function load() {
    if (signal.aborted || busy || (state.status !== 'loading' && state.status !== 'error')) return;
    busy = true;
    update({ status: 'loading' });
    try {
      const verified = await loadAnalysisPreferences(io, signal);
      if (verified) update({ ...initialPreferencesState, ...verified, status: 'ready' });
    } catch {
      // Preserve the last confirmed snapshot, but do not authorize actions from it.
      update({ status: 'error' });
    } finally {
      busy = false;
    }
  }

  async function change(name: PreferenceName, enabled: boolean) {
    if (signal.aborted || busy || state.status !== 'ready') return;
    busy = true;
    const { key, permission, denied } = options[name];
    update({ status: 'saving', ...(denied ? { [denied]: false } : {}) });
    try {
      // Keep the permission request in the synchronous user-click call chain.
      if (enabled && permission) {
        const granted = await io.request(permission);
        if (signal.aborted) return;
        if (granted !== true) {
          update({ status: 'ready', [name]: false, ...(denied ? { [denied]: true } : {}) });
          return;
        }
      }
      if (signal.aborted) return;
      await io.write({ [key]: enabled });
      update({ status: 'ready', [name]: enabled });
    } catch {
      // A rejected write may already have taken effect. Never guess or replay it.
      update({ status: 'error' });
    } finally {
      busy = false;
    }
  }

  /** Serialize the explicit reset with local opt-in changes. Never guess on failure. */
  async function reset<T>(operation: () => Promise<T>): Promise<T> {
    if (signal.aborted || busy || (state.status !== 'ready' && state.status !== 'error')) {
      throw new Error('Preferences busy');
    }
    busy = true;
    update({ status: 'saving' });
    try {
      const result = await operation();
      update({ ...initialPreferencesState, status: 'ready' });
      return result;
    } catch (error) {
      update({ status: 'error' });
      throw error;
    } finally {
      busy = false;
    }
  }

  return { load, change, reset, dispose: () => lifetime.abort() };
}
