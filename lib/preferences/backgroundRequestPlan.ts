import {
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
  INTERFACE_LANGUAGE_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
} from './analysisPreferences';

type RemovedPermissions = { permissions?: readonly string[]; origins?: readonly string[] };
type RevocationEffects = {
  stop: () => void;
  hideWarnings: () => void;
  clearNotifications: () => void;
  write: (changes: Record<string, false>) => Promise<void>;
};

/** Stop affected services immediately and persist all revoked opt-ins in one operation. */
export async function applyPermissionRevocation(
  removed: RemovedPermissions,
  effects: RevocationEffects,
): Promise<void> {
  const stop = removed.permissions?.includes('tabs') === true;
  const hide =
    removed.permissions?.includes('scripting') === true ||
    removed.origins?.some((pattern) => pattern === 'http://*/*' || pattern === 'https://*/*') ===
      true;
  const clear = removed.permissions?.includes('notifications') === true;
  const changes: Record<string, false> = {};
  if (stop) {
    // The full stop already hides warnings and clears notification tracking.
    effects.stop();
    changes[BACKGROUND_ANALYSIS_ENABLED_KEY] = false;
  }
  if (hide) {
    if (!stop) effects.hideWarnings();
    changes[IN_PAGE_WARNINGS_ENABLED_KEY] = false;
  }
  if (clear) {
    if (!stop) effects.clearNotifications();
    changes[THREAT_NOTIFICATIONS_ENABLED_KEY] = false;
  }
  if (Object.keys(changes).length > 0) await effects.write(changes);
}

type WarningPreferences = { enabled: false } | { enabled: true; language: string | undefined };

/** Read current consent and localization from the same storage operation. */
export async function readWarningPreferences(
  read: (keys: string[]) => Promise<Record<string, unknown>>,
): Promise<WarningPreferences> {
  const stored = await read([
    BACKGROUND_ANALYSIS_ENABLED_KEY,
    IN_PAGE_WARNINGS_ENABLED_KEY,
    INTERFACE_LANGUAGE_KEY,
  ]);
  if (
    stored[BACKGROUND_ANALYSIS_ENABLED_KEY] !== true ||
    stored[IN_PAGE_WARNINGS_ENABLED_KEY] !== true
  ) {
    return { enabled: false };
  }
  const language = stored[INTERFACE_LANGUAGE_KEY];
  return { enabled: true, language: typeof language === 'string' ? language : undefined };
}
