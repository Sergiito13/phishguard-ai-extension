import { InfoCircle, OpenNewWindow, ShieldCheck, WarningTriangle } from 'iconoir-react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';

import { API_BASE_URL } from '../../../lib/api/analysisContract';
import { useApiHealth } from '../hooks/useApiHealth';
import type { AnalysisPreferencesState } from '../hooks/useAnalysisPreferences';
import type { AnalysisHistoryState } from '../hooks/useAnalysisHistory';
import '../SettingsPage.css';
import '../BackgroundAnalysis.css';

interface SettingsPageProps {
  onBack: () => void;
  preferences: AnalysisPreferencesState;
  onRetryPreferences: () => Promise<void>;
  onAutomaticAnalysisChange: (enabled: boolean) => Promise<void>;
  onBackgroundAnalysisChange: (enabled: boolean) => Promise<void>;
  onThreatNotificationsChange: (enabled: boolean) => Promise<void>;
  onInPageWarningsChange: (enabled: boolean) => Promise<void>;
  history: AnalysisHistoryState;
  onHistoryChange: (enabled: boolean) => Promise<void>;
  onViewHistory: () => void;
}

const API_ORIGIN = new URL(API_BASE_URL).origin;
const REPOSITORY_URL = 'https://github.com/Sergiito13/phishguard-ai-extension';

export function SettingsPage({
  onBack,
  preferences,
  onRetryPreferences,
  onAutomaticAnalysisChange,
  onBackgroundAnalysisChange,
  onThreatNotificationsChange,
  onInPageWarningsChange,
  history,
  onHistoryChange,
  onViewHistory,
}: SettingsPageProps) {
  const { t } = useTranslation();
  const { state, checkConnection } = useApiHealth();
  const extensionVersion = browser.runtime.getManifest().version;

  const isConnected = state.status === 'connected';
  const isChecking = state.status === 'checking';
  const StatusIcon = isConnected ? ShieldCheck : isChecking ? InfoCircle : WarningTriangle;

  return (
    <section className="settings-page" aria-labelledby="settings-page-title">
      <div className="settings-page__top">
        <button
          type="button"
          className="settings-page__back"
          onClick={onBack}
          aria-label={t('settings.back')}
          title={t('settings.back')}
        >
          <span aria-hidden="true">←</span>
        </button>
        <h1 id="settings-page-title">{t('settings.title')}</h1>
      </div>

      <section className="settings-page__section" aria-labelledby="settings-preferences-title">
        <h2 id="settings-preferences-title" className="settings-page__section-title">
          {t('settings.preferences.title')}
        </h2>
        <div
          className="settings-page__card settings-page__preference-group"
          aria-busy={preferences.status === 'loading' || preferences.status === 'saving'}
        >
          <div className="settings-page__preference">
            <div className="settings-page__preference-copy">
              <strong>{t('settings.preferences.autoAnalyzeLabel')}</strong>
              <p id="settings-auto-analyze-description">
                {t('settings.preferences.autoAnalyzeDescription')}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              className="settings-page__switch"
              aria-label={t('settings.preferences.autoAnalyzeLabel')}
              aria-describedby="settings-auto-analyze-description"
              aria-checked={preferences.autoAnalyzeOnOpen}
              aria-busy={preferences.status === 'saving'}
              disabled={preferences.status !== 'ready'}
              onClick={() => void onAutomaticAnalysisChange(!preferences.autoAnalyzeOnOpen)}
            >
              <span className="settings-page__switch-knob" aria-hidden="true" />
            </button>
          </div>
          <div className="settings-page__preference settings-page__preference--divider">
            <div className="settings-page__preference-copy">
              <strong>{t('settings.preferences.backgroundLabel')}</strong>
              <p id="settings-background-analysis-description">
                {t('settings.preferences.backgroundDescription')}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              className="settings-page__switch"
              aria-label={t('settings.preferences.backgroundLabel')}
              aria-describedby="settings-background-analysis-description"
              aria-checked={preferences.backgroundAnalysisEnabled}
              aria-busy={preferences.status === 'saving'}
              disabled={preferences.status !== 'ready'}
              onClick={() =>
                void onBackgroundAnalysisChange(!preferences.backgroundAnalysisEnabled)
              }
            >
              <span className="settings-page__switch-knob" aria-hidden="true" />
            </button>
          </div>
          <div className="settings-page__preference settings-page__preference--divider">
            <div className="settings-page__preference-copy">
              <strong>{t('settings.preferences.threatNotificationsLabel')}</strong>
              <p id="settings-threat-notifications-description">
                {t('settings.preferences.threatNotificationsDescription')}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              className="settings-page__switch"
              aria-label={t('settings.preferences.threatNotificationsLabel')}
              aria-describedby="settings-threat-notifications-description"
              aria-checked={preferences.threatNotificationsEnabled}
              aria-busy={preferences.status === 'saving'}
              disabled={
                preferences.status !== 'ready' ||
                (!preferences.backgroundAnalysisEnabled && !preferences.threatNotificationsEnabled)
              }
              onClick={() =>
                void onThreatNotificationsChange(!preferences.threatNotificationsEnabled)
              }
            >
              <span className="settings-page__switch-knob" aria-hidden="true" />
            </button>
          </div>
          <div className="settings-page__preference settings-page__preference--divider">
            <div className="settings-page__preference-copy">
              <strong>{t('settings.preferences.inPageLabel')}</strong>
              <p id="settings-inpage-warning-description">
                {t('settings.preferences.inPageDescription')}
              </p>
              {!preferences.backgroundAnalysisEnabled && (
                <p className="settings-page__muted">
                  {t('settings.preferences.inPageRequiresBackground')}
                </p>
              )}
            </div>
            <button
              type="button"
              role="switch"
              className="settings-page__switch"
              aria-label={t('settings.preferences.inPageLabel')}
              aria-describedby="settings-inpage-warning-description"
              aria-checked={preferences.inPageWarningsEnabled}
              aria-busy={preferences.status === 'saving'}
              disabled={preferences.status !== 'ready'}
              onClick={() => void onInPageWarningsChange(!preferences.inPageWarningsEnabled)}
            >
              <span className="settings-page__switch-knob" aria-hidden="true" />
            </button>
          </div>
          <div className="settings-page__preference settings-page__preference--divider">
            <div className="settings-page__preference-copy">
              <strong>{t('settings.history.label')}</strong>
              <p id="settings-history-description">
                {t(
                  history.status === 'unavailable'
                    ? 'settings.history.unavailable'
                    : 'settings.history.description',
                )}
              </p>
              {history.status !== 'unavailable' && (
                <button
                  type="button"
                  className="settings-page__history-open"
                  onClick={onViewHistory}
                >
                  {t('settings.history.open')}
                  <span aria-hidden="true"> ↗</span>
                </button>
              )}
            </div>
            {history.status !== 'unavailable' && (
              <button
                type="button"
                role="switch"
                className="settings-page__switch"
                aria-label={t('settings.history.label')}
                aria-describedby="settings-history-description"
                aria-checked={history.enabled}
                aria-busy={history.busy}
                disabled={history.status !== 'ready' || history.busy}
                onClick={() => void onHistoryChange(!history.enabled)}
              >
                <span className="settings-page__switch-knob" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        {preferences.inPagePermissionDenied && (
          <p className="settings-page__permission-note" role="alert">
            {t('settings.preferences.inPagePermissionDenied')}
          </p>
        )}
        {preferences.permissionDenied && (
          <p className="settings-page__permission-note" role="alert">
            {t('settings.preferences.backgroundPermissionDenied')}
          </p>
        )}
        {preferences.notificationsPermissionDenied && (
          <p className="settings-page__permission-note" role="alert">
            {t('settings.preferences.notificationsPermissionDenied')}
          </p>
        )}
        {history.error && (
          <p className="settings-page__preference-error" role="alert">
            {t('history.storageError')}
          </p>
        )}
        {preferences.status === 'error' && (
          <div>
            <p className="settings-page__preference-error" role="alert">
              {t('settings.preferences.storageError')}
            </p>
            <button
              type="button"
              className="settings-page__check-button"
              onClick={() => void onRetryPreferences()}
            >
              {t('settings.preferences.retry')}
            </button>
          </div>
        )}
      </section>

      <section className="settings-page__section" aria-labelledby="settings-api-title">
        <h2 id="settings-api-title" className="settings-page__section-title">
          {t('settings.api.title')}
        </h2>
        <div className="settings-page__card">
          <div className={`settings-page__health settings-page__health--${state.status}`}>
            <span className="settings-page__health-icon" aria-hidden="true">
              <StatusIcon width={17} height={17} strokeWidth={1.8} />
            </span>
            <div className="settings-page__health-text" role="status" aria-live="polite">
              <strong>{t(`settings.api.${state.status}`)}</strong>
              {isConnected && state.version && (
                <span>{t('settings.api.version', { version: state.version })}</span>
              )}
            </div>
            <button
              type="button"
              className="settings-page__check-button"
              onClick={() => void checkConnection()}
              disabled={isChecking}
              aria-busy={isChecking}
            >
              <span className="settings-page__refresh-icon" aria-hidden="true">
                ↻
              </span>
              {t(isChecking ? 'settings.api.checkingButton' : 'settings.api.checkButton')}
            </button>
          </div>

          <div className="settings-page__endpoint">
            <span>{t('settings.api.address')}</span>
            <code title={API_ORIGIN}>{API_ORIGIN}</code>
          </div>

          <p className="settings-page__helper">{t('settings.api.healthNote')}</p>
        </div>
      </section>

      <section className="settings-page__section" aria-labelledby="settings-privacy-title">
        <h2 id="settings-privacy-title" className="settings-page__section-title">
          {t('settings.privacy.title')}
        </h2>
        <details className="settings-page__card settings-page__privacy-disclosure">
          <summary className="settings-page__privacy-summary">
            <ShieldCheck width={18} height={18} strokeWidth={1.8} aria-hidden="true" />
            <span className="settings-page__privacy-summary-copy">
              <strong>{t('settings.privacy.manualTitle')}</strong>
              <span>{t('settings.privacy.shortDescription')}</span>
            </span>
            <span className="settings-page__privacy-chevron" aria-hidden="true" />
          </summary>
          <div className="settings-page__privacy-body">
            <p>{t('settings.privacy.description')}</p>
            <p className="settings-page__muted">{t('settings.privacy.disclaimer')}</p>
          </div>
        </details>
      </section>

      <section className="settings-page__section" aria-labelledby="settings-about-title">
        <h2 id="settings-about-title" className="settings-page__section-title">
          {t('settings.about.title')}
        </h2>
        <div className="settings-page__card settings-page__about">
          <div className="settings-page__about-heading">
            <strong>PhishGuard AI Extension</strong>
            <span>v{extensionVersion}</span>
          </div>
          <p>{t('settings.about.description')}</p>
          <a
            href={REPOSITORY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="settings-page__link"
          >
            {t('settings.about.github')}
            <OpenNewWindow width={14} height={14} strokeWidth={1.8} aria-hidden="true" />
          </a>
        </div>
      </section>
    </section>
  );
}
