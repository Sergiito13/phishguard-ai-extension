import { describe, expect, it } from 'vitest';
import { createHistoryFormatters } from './historyFormatters';

const timestamps = [0, Date.UTC(2026, 11, 11, 14, 19), Date.UTC(2026, 6, 1, 23, 59)];
const scores = [0, 0.1, 0.125, 0.999, 1];

describe('history formatters', () => {
  for (const [language, locale] of [
    ['es', 'es-ES'],
    ['es-MX', 'es-ES'],
    ['en', 'en-GB'],
    ['en-US', 'en-GB'],
    [undefined, 'en-GB'],
  ] as const) {
    it(`preserves the previous date and score output for ${language ?? 'fallback'}`, () => {
      const formatters = createHistoryFormatters(language);
      for (const timestamp of timestamps) {
        expect(formatters.formatDate(timestamp)).toBe(
          new Intl.DateTimeFormat(locale, {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date(timestamp)),
        );
        expect(formatters.formatFullDate(timestamp)).toBe(
          new Intl.DateTimeFormat(locale, {
            dateStyle: 'full',
            timeStyle: 'short',
          }).format(new Date(timestamp)),
        );
      }
      for (const score of scores) {
        expect(formatters.formatScore(score)).toBe(
          score.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        );
      }
    });
  }

  it('keeps independent locale instances when the interface language changes', () => {
    const spanish = createHistoryFormatters('es');
    const english = createHistoryFormatters('en');
    expect(spanish.formatScore(0.5)).toBe('0,50');
    expect(english.formatScore(0.5)).toBe('0.50');
    expect(spanish.formatScore(0.5)).toBe('0,50');
  });
});
