import { describe, expect, it } from 'vitest';
import { regularHistoryContext } from './historyAccess';
import { resolveHistoryView } from './historyView';

const tab = { id: 1, windowId: 2, active: true, incognito: false };
const regular = regularHistoryContext(tab);

describe('resolveHistoryView', () => {
  it('does not mount secondary views on normal popup opening', () => {
    expect(resolveHistoryView('analysis', regular)).toBeUndefined();
  });

  it('does not mount secondary views while the active context is unknown', () => {
    expect(resolveHistoryView('analysis', undefined)).toBeUndefined();
  });

  it('mounts history on demand in an authorized regular context', () => {
    expect(resolveHistoryView('history', regular)).toBe('history');
  });

  it('keeps settings available while history access is unavailable', () => {
    expect(resolveHistoryView('settings', undefined)).toBe('settings');
  });

  it('allows the settings view in a regular context', () => {
    expect(resolveHistoryView('settings', regular)).toBe('settings');
  });

  it('rejects history in a private tab or private extension process', () => {
    expect(
      resolveHistoryView('history', regularHistoryContext({ ...tab, incognito: true })),
    ).toBeUndefined();
    expect(resolveHistoryView('history', regularHistoryContext(tab, true))).toBeUndefined();
  });

  it('unmounts the secondary view on return to analysis or loss of history context', () => {
    expect(resolveHistoryView('history', regular)).toBe('history');
    expect(resolveHistoryView('analysis', regular)).toBeUndefined();
    expect(resolveHistoryView('history', undefined)).toBeUndefined();
  });
});
