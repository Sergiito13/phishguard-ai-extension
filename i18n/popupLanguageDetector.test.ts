import { createInstance } from 'i18next';
import { describe, expect, it, vi } from 'vitest';
import { createPopupLanguageDetector, POPUP_LANGUAGE_STORAGE_KEY } from './popupLanguageDetector';

function fixture(saved: string | null = null, languages: string[] = ['en-GB']) {
  const storage = {
    getItem: vi.fn(() => saved),
    setItem: vi.fn((_key: string, value: string) => {
      saved = value;
    }),
  };
  const detector = createPopupLanguageDetector({
    storage: () => storage,
    navigator: () => ({ languages, language: 'en-GB' }),
  });
  return { detector, storage };
}

async function initialize(detector: ReturnType<typeof createPopupLanguageDetector>) {
  const instance = createInstance();
  await instance.use(detector).init({
    resources: {
      es: { translation: { label: 'Español' } },
      en: { translation: { label: 'English' } },
    },
    supportedLngs: ['es', 'en'],
    fallbackLng: 'en',
    load: 'languageOnly',
    initAsync: false,
  });
  return instance;
}

describe('popup language detection', () => {
  it('preserves stored and browser candidate order, including regional variants', () => {
    const detector = createPopupLanguageDetector({
      storage: () => ({ getItem: () => 'es-ES', setItem: vi.fn() }),
      navigator: () => ({
        languages: ['fr-FR', 'en-GB'],
        userLanguage: 'es',
        language: 'en-US',
      }),
    });
    expect(detector.detect()).toEqual(['es-ES', 'fr-FR', 'en-GB', 'es', 'en-US']);
  });

  it('rejects unsafe candidate codes using i18next validation', () => {
    const { detector } = fixture('<script>', ['constructor', 'en..US', 'es-MX']);
    expect(detector.detect()).toEqual(['es-MX', 'en-GB']);
  });

  it('uses the browser language when the storage getter throws', () => {
    const detector = createPopupLanguageDetector({
      storage: () => {
        throw new Error('Storage unavailable');
      },
      navigator: () => ({ languages: ['es-ES'], language: 'en' }),
    });
    expect(detector.detect()).toEqual(['es-ES', 'en']);
  });

  it('returns no candidates when both sources are unavailable', () => {
    const detector = createPopupLanguageDetector({
      storage: () => undefined,
      navigator: () => undefined,
    });
    expect(detector.detect()).toEqual([]);
  });

  it('uses the existing persisted preference key', () => {
    const { detector, storage } = fixture('es');
    expect(detector.detect()).toEqual(['es', 'en-GB', 'en-GB']);
    expect(storage.getItem).toHaveBeenCalledWith(POPUP_LANGUAGE_STORAGE_KEY);
    detector.cacheUserLanguage?.('en');
    expect(storage.setItem).toHaveBeenCalledWith('phishguard-extension-language', 'en');
  });

  it('does not persist unsafe codes or cimode', () => {
    const { detector, storage } = fixture();
    for (const language of ['cimode', '__proto__', '<img>', 'en US', '']) {
      detector.cacheUserLanguage?.(language);
    }
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('tolerates failing storage reads and writes', () => {
    const detector = createPopupLanguageDetector({
      storage: () => ({
        getItem: () => {
          throw new Error('Read failed');
        },
        setItem: () => {
          throw new Error('Write failed');
        },
      }),
      navigator: () => ({ languages: ['en'], language: 'en' }),
    });
    expect(detector.detect()).toEqual(['en', 'en']);
    expect(() => detector.cacheUserLanguage?.('es')).not.toThrow();
  });

  it('keeps the saved preference and persists explicit i18next language changes', async () => {
    const { detector, storage } = fixture('es-ES', ['en-GB']);
    const instance = await initialize(detector);
    expect(instance.t('label')).toBe('Español');
    await instance.changeLanguage('en');
    expect(instance.t('label')).toBe('English');
    expect(storage.setItem).toHaveBeenLastCalledWith(POPUP_LANGUAGE_STORAGE_KEY, 'en');
    const reopened = await initialize(detector);
    expect(reopened.t('label')).toBe('English');
  });

  it('lets i18next choose a supported browser language after an unsupported preference', async () => {
    const { detector } = fixture('fr-FR', ['de-DE', 'es-MX']);
    const instance = await initialize(detector);
    expect(instance.t('label')).toBe('Español');
  });

  it('retains the English fallback when there are no supported browser preferences', async () => {
    const detector = createPopupLanguageDetector({
      storage: () => undefined,
      navigator: () => ({ languages: ['fr-FR'], language: 'fr-FR' }),
    });
    const instance = await initialize(detector);
    expect(instance.t('label')).toBe('English');
  });
});
