import {
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
} from './analysisPreferences';

type StorageChanges = Record<string, { newValue?: unknown } | undefined>;

/** Plan one batch of local storage changes. Disabling monitoring takes precedence. */
export function planBackgroundPreferenceChange(changes: StorageChanges) {
  const background = changes[BACKGROUND_ANALYSIS_ENABLED_KEY];
  const warnings = changes[IN_PAGE_WARNINGS_ENABLED_KEY];
  const notifications = changes[THREAT_NOTIFICATIONS_ENABLED_KEY];
  const stop = background !== undefined && background.newValue !== true;

  return {
    stop,
    hideWarnings: !stop && warnings !== undefined && warnings.newValue !== true,
    clearNotifications: !stop && notifications?.newValue === false,
    inspectActiveTab:
      !stop &&
      (background?.newValue === true ||
        warnings?.newValue === true ||
        notifications?.newValue === true),
  };
}
