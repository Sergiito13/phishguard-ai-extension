import { expect, it } from 'vitest';
import en from './locales/en.json';
import es from './locales/es.json';

it('localizes every diagnostic mode, API and readiness classification in EN and ES', () => {
  function paths(value: Record<string, unknown>, prefix = ''): string[] {
    return Object.entries(value).flatMap(([key, item]) =>
      typeof item === 'string' && item.trim()
        ? [prefix + key]
        : item && typeof item === 'object' && !Array.isArray(item)
          ? paths(item as Record<string, unknown>, prefix + key + '.')
          : [],
    );
  }
  expect(paths(en.diagnostic).sort()).toEqual(paths(es.diagnostic).sort());
  expect(paths(en.diagnostic)).toContain('model.preflight');
  expect(paths(en.diagnostic)).toContain('model.loaded');
  expect(paths(en.diagnostic)).toContain('model.legacy');
  expect(paths(en.diagnostic)).toContain('scope.excluded');
});
