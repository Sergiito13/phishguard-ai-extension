import { InfoCircle, OpenNewWindow, ShieldCheck, WarningTriangle } from 'iconoir-react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';

import { API_BASE_URL } from '../../../lib/api/analysisContract';
import { HISTORY_RETENTION_CHOICES, isHistoryRetentionDays, type HistoryRetentionDays } from '../../../lib/history/historyRetention';
import { useApiHealth } from '../hooks/useApiHealth';
import type { AnalysisPreferencesState } from '../hooks/useAnalysisPreferences';
import type { AnalysisHistoryState } from '../hooks/useAnalysisHistory';
import type { HistoryContext } from '../../../lib/history/historyAccess';
import { CacheClearControl } from './CacheClearControl';
import { LinkScanSettings } from './LinkScanSettings';
import type { CacheClearScope } from '../../../lib/analysis/sessionCache';
import { LocalDataExportControl } from './LocalDataExportControl';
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
  onRetentionChange: (days: HistoryRetentionDays) => Promise<void>;
  onViewHistory: () => void;
  context: HistoryContext | undefined;
  onResetAnalysis: () => void;
  onResetData: (operation: () => Promise<CacheClearScope>) => Promise<CacheClearScope>;
}

const API_ORIGIN = new URL(API_BASE_URL).origin;
const REPOSITORY_URL = 'https://github.com/Sergiito13/phishguard-ai-extension';

interface PreferenceToggleProps {
  label: string;
  descriptionId: string;
  checked: boolean;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}

function PreferenceToggle({ label, descriptionId, checked, busy, disabled, onClick }: PreferenceToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      className="settings-page__switch"
      aria-label={label}
      aria-describedby={descriptionId}
      aria-checked={checked}
      aria-busy={busy}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="settings-page__switch-knob" aria-hidden="true" />
    </button>
  );
}

interface PreferenceRowProps extends PreferenceToggleProps {
  description: string;
  divider?: boolean;
  note?: string | undefined;
}

function PreferenceRow({ description, divider, note, ...toggle }: PreferenceRowProps) {
  return (
    <div className={divider ? 'settings-page__preference settings-page__preference--divider' : 'settings-page__preference'}>
      <div className="settings-page__preference-copy">
        <strong>{toggle.label}</strong>
        <p id={toggle.descriptionId}>{description}</p>
        {note && <p className="settings-page__muted">{note}</p>}
      </div>
      <PreferenceToggle {...toggle} />
    </div>
  );
}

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
  onRetentionChange,
  onViewHistory,
  context,
  onResetAnalysis,
  onResetData,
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
          <PreferenceRow
            label={t('settings.preferences.autoAnalyzeLabel')}
            description={t('settings.preferences.autoAnalyzeDescription')}
            descriptionId="settings-auto-analyze-description"
            checked={preferences.autoAnalyzeOnOpen}
            busy={preferences.status === 'saving'}
            disabled={preferences.status !== 'ready'}
            onClick={() => void onAutomaticAnalysisChange(!preferences.autoAnalyzeOnOpen)}
          />
          <PreferenceRow
            divider
            label={t('settings.preferences.backgroundLabel')}
            description={t('settings.preferences.backgroundDescription')}
            descriptionId="settings-background-analysis-description"
            checked={preferences.backgroundAnalysisEnabled}
            busy={preferences.status === 'saving'}
            disabled={preferences.status !== 'ready'}
            onClick={() => void onBackgroundAnalysisChange(!preferences.backgroundAnalysisEnabled)}
          />
          <PreferenceRow
            divider
            label={t('settings.preferences.threatNotificationsLabel')}
            description={t('settings.preferences.threatNotificationsDescription')}
            descriptionId="settings-threat-notifications-description"
            checked={preferences.threatNotificationsEnabled}
            busy={preferences.status === 'saving'}
            disabled={
              preferences.status !== 'ready' ||
              (!preferences.backgroundAnalysisEnabled && !preferences.threatNotificationsEnabled)
            }
            onClick={() => void onThreatNotificationsChange(!preferences.threatNotificationsEnabled)}
          />
          <PreferenceRow
            divider
            label={t('settings.preferences.inPageLabel')}
            description={t('settings.preferences.inPageDescription')}
            descriptionId="settings-inpage-warning-description"
            checked={preferences.inPageWarningsEnabled}
            busy={preferences.status === 'saving'}
            disabled={preferences.status !== 'ready'}
            note={!preferences.backgroundAnalysisEnabled ? t('settings.preferences.inPageRequiresBackground') : undefined}
            onClick={() => void onInPageWarningsChange(!preferences.inPageWarningsEnabled)}
          />
          <LinkScanSettings context={context} disabled={preferences.status !== 'ready'} />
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
              <PreferenceToggle
                label={t('settings.history.label')}
                descriptionId="settings-history-description"
                checked={history.enabled}
                busy={history.busy}
                disabled={history.status !== 'ready' || history.busy || preferences.status === 'saving'}
                onClick={() => void onHistoryChange(!history.enabled)}
              />
            )}
          </div>
          {history.status !== 'unavailable' && (
            <form
              key={history.retentionDays ?? 0}
              className="settings-page__retention settings-page__preference--divider"
              onSubmit={(event) => {
                event.preventDefault();
                const value = new FormData(event.currentTarget).get('days');
                const days = value === null ? NaN : Number(value);
                if (history.status === 'ready' && !history.busy && preferences.status !== 'saving' && isHistoryRetentionDays(days)) {
                  void onRetentionChange(days);
                }
              }}
            >
              <label htmlFor="history-retention">{t('settings.history.retention')}</label>
              <p id="history-retention-description">{t('settings.history.retentionNote')}</p>
              <div>
                <select
                  id="history-retention"
                  name="days"
                  defaultValue={history.retentionDays ?? 0}
                  aria-describedby="history-retention-description"
                  disabled={history.status !== 'ready' || history.busy || preferences.status === 'saving'}
                >
                  {HISTORY_RETENTION_CHOICES.map((days) => (
                    <option key={days} value={days}>
                      {days === 0 ? t('settings.history.noAgeLimit') : t('settings.history.days', { days })}
                    </option>
                  ))}
                </select>
                <button type="submit" className="settings-page__check-button" disabled={history.status !== 'ready' || history.busy || preferences.status === 'saving'}>
                  {t('settings.history.applyRetention')}
                </button>
              </div>
            </form>
          )}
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
        <CacheClearControl
          context={context}
          onResetAnalysis={onResetAnalysis}
          onResetData={onResetData}
          disabled={history.busy || preferences.status === 'saving' || preferences.status === 'loading'}
        />
        <LocalDataExportControl
          context={context}
          disabled={history.busy || preferences.status === 'saving'}
        />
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
