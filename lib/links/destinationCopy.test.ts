import { describe, expect, it } from 'vitest';
import en from '../../i18n/locales/en.json';
import es from '../../i18n/locales/es.json';
import { strings } from './linkWarning';

describe('compact destination warning translations', () => {
  it.each([
    ['en', en],
    ['es', es],
  ] as const)('preserves shared warning copy in %s', (lang, locale) => {
    const { alert, link } = strings(lang);
    for (const [key, value] of Object.entries(alert))
      expect(value).toBe(locale.inPageAlert[key as keyof typeof locale.inPageAlert]);
    for (const key of ['classification', 'badge', 'reason', 'cancel', 'continue'] as const)
      expect(link[key]).toBe(locale.linkScan[key]);
  });
});
