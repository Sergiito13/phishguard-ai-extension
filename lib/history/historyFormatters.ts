/** Reuse Intl instances within a list render; no global locale or timezone cache. */
export function createHistoryFormatters(language: string | undefined) {
  const locale = language?.startsWith('es') ? 'es-ES' : 'en-GB';
  const date = new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const fullDate = new Intl.DateTimeFormat(locale, {
    dateStyle: 'full',
    timeStyle: 'short',
  });
  const score = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return {
    formatDate: (timestamp: number) => date.format(new Date(timestamp)),
    formatFullDate: (timestamp: number) => fullDate.format(new Date(timestamp)),
    formatScore: (value: number) => score.format(value),
  };
}
