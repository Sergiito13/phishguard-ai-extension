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

  const context = { tabId: 1, windowId: 2 };
  it.each([
    { type: 'phishguard:history:enable', enabled: true },
    { type: 'phishguard:history:enable', enabled: false },
    { type: 'phishguard:history:remove', id: 'entry-1' },
    { type: 'phishguard:history:clear' },
    { type: 'phishguard:history:read' },
  ])('accepts valid history request %#', (message) => {
    const bound = { ...message, context };
    expect(parseRuntimeMessage(bound)).toEqual({ kind: 'history', request: bound });
  });

  it.each([
    { type: 'phishguard:history:enable' },
    { type: 'phishguard:history:enable', enabled: 'true' },
    { type: 'phishguard:history:remove' },
    { type: 'phishguard:history:remove', id: 123 },
    { type: 'phishguard:history:unknown' },
  ])('rejects invalid history request %#', (message) => {
    expect(parseRuntimeMessage({ ...message, context })).toEqual({
      kind: 'history',
      request: undefined,
    });
  });

  it.each([
    undefined,
    null,
    {},
    { tabId: 1 },
    { tabId: -1, windowId: 2 },
    { tabId: 1, windowId: '2' },
  ])('rejects a history read without a valid context %#', (invalid) => {
    expect(parseRuntimeMessage({ type: 'phishguard:history:read', context: invalid })).toEqual({
      kind: 'history',
      request: undefined,
    });
  });

  const warningId = '01234567-89ab-4cde-8f01-23456789abcd';
  it('accepts a warning dismissal with a canonical origin and valid ID', () => {
    expect(
      parseRuntimeMessage({
        type: 'phishguard:warning-dismiss',
        origin: 'https://example.com',
        warningId,
      }),
    ).toEqual({ kind: 'warning-dismiss', origin: 'https://example.com', warningId });
  });

  it.each([
    { type: 'phishguard:warning-dismiss' },
    { type: 'phishguard:warning-dismiss', origin: {}, warningId },
    { type: 'phishguard:warning-dismiss', origin: 'https://example.com' },
    { type: 'phishguard:warning-dismiss', origin: 'https://example.com', warningId: 'bad' },
    { type: 'phishguard:warning-dismiss', origin: 'https://example.com/path', warningId },
    { type: 'phishguard:warning-dismiss', origin: 'file:///tmp/test', warningId },
    { type: 'phishguard:warning-show' },
    { type: 'phishguard:warning-hide' },
    { type: 'phishguard:analysis:request' },
    { type: 'unrelated' },
  ])('ignores unsupported or malformed request %#', (message) => {
    expect(parseRuntimeMessage(message)).toBeUndefined();
  });

  it('does not forward unexpected fields to the handler', () => {
    expect(
      parseRuntimeMessage({
        type: 'phishguard:history:clear',
        context: { ...context, incognito: false },
        enabled: true,
        id: 'extra',
      }),
    ).toEqual({ kind: 'history', request: { type: 'phishguard:history:clear', context } });
  });
});
