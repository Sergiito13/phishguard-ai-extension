import { isSafeLanguageCode, type LanguageDetectorModule } from 'i18next';

export const POPUP_LANGUAGE_STORAGE_KEY = 'phishguard-extension-language';

type LanguageStorage = Pick<Storage, 'getItem' | 'setItem'>;
type BrowserLanguages = Pick<Navigator, 'languages' | 'language'> & { userLanguage?: string };

interface LanguageSources {
  storage: () => LanguageStorage | undefined;
  navigator: () => BrowserLanguages | undefined;
}

const browserSources: LanguageSources = {
  storage: () => globalThis.localStorage,
  navigator: () => globalThis.navigator,
};

/** Only the two detection sources used by the popup. i18next still chooses the language. */
export function createPopupLanguageDetector(
  sources: LanguageSources = browserSources,
): LanguageDetectorModule {
  return {
    type: 'languageDetector',
    detect() {
      let stored: string | null | undefined;
      try {
        stored = sources.storage()?.getItem(POPUP_LANGUAGE_STORAGE_KEY);
      } catch {
        // Storage can be blocked; browser preferences remain usable.
      }

      const browser = sources.navigator();
      const candidates = [
        stored,
        ...(browser?.languages ?? []),
        browser?.userLanguage,
        browser?.language,
      ];
      return candidates.filter(
        (code): code is string => typeof code === 'string' && isSafeLanguageCode(code),
      );
    },
    cacheUserLanguage(language) {
      if (language === 'cimode' || !isSafeLanguageCode(language)) return;
      try {
        sources.storage()?.setItem(POPUP_LANGUAGE_STORAGE_KEY, language);
      } catch {
        // An unavailable or full store must not prevent a language change.
      }
    },
  };
}
