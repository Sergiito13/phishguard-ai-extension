import { memo } from 'react';
import { Clock, Settings } from 'iconoir-react';
import { useTranslation } from 'react-i18next';

import { LanguageSwitcher } from './LanguageSwitcher';

interface PopupHeaderProps {
  isSettingsOpen: boolean;
  onSettingsClick: () => void;
  isHistoryOpen: boolean;
  historyAvailable: boolean;
  onHistoryClick: () => void;
}

export const PopupHeader = memo(function PopupHeader({
  isSettingsOpen,
  onSettingsClick,
  isHistoryOpen,
  historyAvailable,
  onHistoryClick,
}: PopupHeaderProps) {
  const { t } = useTranslation();
  const settingsLabel = isSettingsOpen ? t('settings.back') : t('header.settings');

  return (
    <header className="popup-header">
      <div className="popup-header__brand">
        <img
          src="/brand/phishguard-logo-dark.svg"
          alt="PhishGuard AI"
          className="popup-header__logo"
        />
        <p className="popup-header__subtitle">{t('header.subtitle')}</p>
      </div>
      <div className="popup-header__actions">
        <LanguageSwitcher />
        {historyAvailable && (
          <button
            type="button"
            className="popup-header__settings popup-header__history"
            aria-label={t('history.title')}
            title={t('history.title')}
            aria-pressed={isHistoryOpen}
            onClick={onHistoryClick}
          >
            <Clock width={19} height={19} strokeWidth={1.8} />
          </button>
        )}
        <button
          type="button"
          className="popup-header__settings"
          aria-label={settingsLabel}
          title={settingsLabel}
          aria-pressed={isSettingsOpen}
          onClick={onSettingsClick}
        >
          <Settings width={20} height={20} strokeWidth={1.8} />
        </button>
      </div>
    </header>
  );
});
