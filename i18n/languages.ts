import britishFlag from 'flag-icons/flags/4x3/gb.svg?url';

// Generated from the original flag-icons SVG; served locally by the extension.
const spanishFlag = '/flags/es.webp';

export const SUPPORTED_LANGUAGES = [
  { code: 'es', name: 'Español', shortName: 'ES', flag: spanishFlag },
  { code: 'en', name: 'English', shortName: 'EN', flag: britishFlag },
] as const;

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]['code'];
