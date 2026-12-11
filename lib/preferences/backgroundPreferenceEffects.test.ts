import { describe, expect, it } from 'vitest';
import {
  BACKGROUND_ANALYSIS_ENABLED_KEY as background,
  IN_PAGE_WARNINGS_ENABLED_KEY as warnings,
  THREAT_NOTIFICATIONS_ENABLED_KEY as notifications,
} from './analysisPreferences';
import { planBackgroundPreferenceChange as plan } from './backgroundPreferenceEffects';

const idle = {
  stop: false,
  hideWarnings: false,
  clearNotifications: false,
  inspectActiveTab: false,
};

describe('background preference event batching', () => {
  it('ignores unrelated changes', () => {
    expect(plan({ 'phishguard:interfaceLanguage': { newValue: 'es' } })).toEqual(idle);
  });

  it('requests one inspection for all three opt-ins', () => {
    expect(
      plan({
        [background]: { newValue: true },
        [warnings]: { newValue: true },
        [notifications]: { newValue: true },
      }),
    ).toEqual({ ...idle, inspectActiveTab: true });
  });

  it('prioritizes background disable over other enables', () => {
    expect(plan({ [background]: { newValue: false }, [warnings]: { newValue: true } })).toEqual({
      ...idle,
      stop: true,
    });
  });

  it('does not duplicate cleanup already performed by stop', () => {
    expect(
      plan({
        [background]: { newValue: false },
        [warnings]: { newValue: false },
        [notifications]: { newValue: false },
      }),
    ).toEqual({ ...idle, stop: true });
  });

  it('preserves independent warning and notification cleanup', () => {
    expect(plan({ [warnings]: { newValue: false }, [notifications]: { newValue: false } })).toEqual(
      {
        ...idle,
        hideWarnings: true,
        clearNotifications: true,
      },
    );
  });

  it('preserves inspection when one feature is enabled and another disabled', () => {
    expect(plan({ [warnings]: { newValue: true }, [notifications]: { newValue: false } })).toEqual({
      ...idle,
      inspectActiveTab: true,
      clearNotifications: true,
    });
  });

  it('treats a removed background preference as disabled', () => {
    expect(plan({ [background]: {} })).toEqual({ ...idle, stop: true });
  });

  it('does not enable monitoring for a malformed stored value', () => {
    expect(plan({ [background]: { newValue: 'true' } })).toEqual({ ...idle, stop: true });
  });

  it('preserves independent warning enable and notification enable', () => {
    for (const key of [warnings, notifications, background]) {
      expect(plan({ [key]: { newValue: true } })).toEqual({ ...idle, inspectActiveTab: true });
    }
  });
});
