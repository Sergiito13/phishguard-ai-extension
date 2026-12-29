import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { createPopupLanguageDetector } from './popupLanguageDetector';

// Bundled extension resource only; no external request or runtime dependency.
export async function initializeTranslations() {
  const response = await fetch('/locales/popup.json.gz', {
    credentials: 'omit',
    redirect: 'error',
  });
  if (!response.ok || !response.body) throw new Error('Missing local translations');
  const resources = await new Response(
    response.body.pipeThrough(new DecompressionStream('gzip')),
  ).json();
  i18n.on('languageChanged', (language) => {
    document.documentElement.lang = language.split('-')[0] ?? 'en';
  });
  await i18n
    .use(createPopupLanguageDetector())
    .use(initReactI18next)
    .init({
      resources,
      supportedLngs: ['es', 'en'],
      fallbackLng: 'en',
      load: 'languageOnly',
      initAsync: false,
      interpolation: { escapeValue: false },
      react: { useSuspense: false },
    });
}
export default i18n;
