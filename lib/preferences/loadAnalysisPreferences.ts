import {
  AUTO_ANALYZE_ON_OPEN_KEY,
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
} from './analysisPreferences';

export interface PreferenceLoadIO {
  read: (keys: string[]) => Promise<Record<string, unknown>>;
  contains: (query: {
    permissions: ('tabs' | 'notifications' | 'scripting')[];
    origins?: string[];
  }) => Promise<boolean>;
  write: (changes: Record<string, boolean>) => Promise<void>;
}

/** Read independent opt-ins once, verify only enabled permissions, and repair revoked opt-ins. */
export async function loadAnalysisPreferences(io: PreferenceLoadIO, signal: AbortSignal) {
  if (signal.aborted) return;
  const stored = await io.read([
    AUTO_ANALYZE_ON_OPEN_KEY,
    BACKGROUND_ANALYSIS_ENABLED_KEY,
    THREAT_NOTIFICATIONS_ENABLED_KEY,
    IN_PAGE_WARNINGS_ENABLED_KEY,
  ]);
  if (signal.aborted) return;

  const background = stored[BACKGROUND_ANALYSIS_ENABLED_KEY] === true;
  const notifications = stored[THREAT_NOTIFICATIONS_ENABLED_KEY] === true;
  const warnings = stored[IN_PAGE_WARNINGS_ENABLED_KEY] === true;

  async function check(enabled: boolean, query: Parameters<PreferenceLoadIO['contains']>[0]) {
    return enabled && (await io.contains(query)) === true;
  }

  // Independent, read-only browser IPC calls. Never prompt for permissions here.
  const [backgroundGranted, notificationsGranted, warningsGranted] = await Promise.all([
    check(background, { permissions: ['tabs'] }),
    check(notifications, { permissions: ['notifications'] }),
    check(warnings, {
      permissions: ['scripting'],
      origins: ['http://*/*', 'https://*/*'],
    }),
  ]);
  if (signal.aborted) return;

  // No writes if a permission query failed. Only explicit revocation disables an opt-in.
  const changes: Record<string, boolean> = {};
  if (background && !backgroundGranted) changes[BACKGROUND_ANALYSIS_ENABLED_KEY] = false;
  if (notifications && !notificationsGranted) changes[THREAT_NOTIFICATIONS_ENABLED_KEY] = false;
  if (warnings && !warningsGranted) changes[IN_PAGE_WARNINGS_ENABLED_KEY] = false;

  if (Object.keys(changes).length > 0) await io.write(changes);
  if (signal.aborted) return;

  return {
    autoAnalyzeOnOpen: stored[AUTO_ANALYZE_ON_OPEN_KEY] === true,
    backgroundAnalysisEnabled: backgroundGranted,
    threatNotificationsEnabled: notificationsGranted,
    inPageWarningsEnabled: warningsGranted,
  };
}
