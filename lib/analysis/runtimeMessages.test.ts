import { describe, expect, it } from 'vitest';
import { parseRuntimeMessage } from './runtimeMessages';

describe('runtime message validation', () => {
  const malformedMessages: unknown[] = [
    null,
    undefined,
    false,
    42,
    'message',
    [],
    {},
    { type: null },
    { type: 42 },
    { type: true },
    { type: {} },
    { type: [] },
  ];

  it.each(malformedMessages.map((message) => ({ message })))(
    'ignores malformed message %#',
    ({ message }) => {
      expect(parseRuntimeMessage(message)).toBeUndefined();
    },
  );

  it.each([
    { type: 'phishguard:history:enable', enabled: true },
    { type: 'phishguard:history:enable', enabled: false },
    { type: 'phishguard:history:remove', id: 'entry-1' },
    { type: 'phishguard:history:clear' },
  ])('accepts valid history request %#', (message) => {
    expect(parseRuntimeMessage(message)).toEqual({ kind: 'history', request: message });
  });

  it.each([
    { type: 'phishguard:history:enable' },
    { type: 'phishguard:history:enable', enabled: 'true' },
    { type: 'phishguard:history:remove' },
    { type: 'phishguard:history:remove', id: 123 },
    { type: 'phishguard:history:unknown' },
  ])('rejects invalid history request %#', (message) => {
    expect(parseRuntimeMessage(message)).toEqual({ kind: 'history', request: undefined });
  });

  it('accepts a warning dismissal with a string origin', () => {
    expect(
      parseRuntimeMessage({ type: 'phishguard:warning-dismiss', origin: 'https://example.com' }),
    ).toEqual({ kind: 'warning-dismiss', origin: 'https://example.com' });
  });

  it.each([
    { type: 'phishguard:warning-dismiss' },
    { type: 'phishguard:warning-dismiss', origin: {} },
    { type: 'phishguard:warning-show' },
    { type: 'phishguard:warning-hide' },
    { type: 'phishguard:analysis:request' },
    { type: 'unrelated' },
  ])('ignores unsupported or malformed request %#', (message) => {
    expect(parseRuntimeMessage(message)).toBeUndefined();
  });

  it('does not forward unexpected fields to the handler', () => {
    expect(
      parseRuntimeMessage({ type: 'phishguard:history:clear', enabled: true, id: 'extra' }),
    ).toEqual({ kind: 'history', request: { type: 'phishguard:history:clear' } });
  });
});
