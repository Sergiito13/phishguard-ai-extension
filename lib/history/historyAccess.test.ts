import { describe, expect, it, vi } from 'vitest';
import {
  handleHistoryRequest,
  matchesHistoryContext,
  parseHistoryContext,
  regularHistoryContext,
  type HistoryCommand,
} from './historyAccess';
import type { HistorySnapshot } from './analysisHistorySync';

const context = { tabId: 7, windowId: 12 };
const tab = { id: 7, windowId: 12, active: true, incognito: false };
const extensionId = 'phishguard-extension';
const popupUrl = `chrome-extension://${extensionId}/popup.html`;
const sender = { id: extensionId, url: popupUrl };
const snapshot: HistorySnapshot = {
  enabled: true,
  entries: [
    {
      id: 'existing',
      origin: 'https://example.com',
      hostname: 'example.com',
      checkedAt: 123,
      prediction: 'not_flagged',
      score: 0.1,
      modelVersion: 'v1',
    },
  ],
};
const commands: HistoryCommand[] = [
  { type: 'phishguard:history:read' },
  { type: 'phishguard:history:enable', enabled: false },
  { type: 'phishguard:history:remove', id: 'existing' },
  { type: 'phishguard:history:clear' },
];
function setup() {
  const operations = {
    read: vi.fn(async () => snapshot),
    setEnabled: vi.fn<(enabled: boolean) => Promise<void>>(async () => undefined),
    remove: vi.fn<(id: string) => Promise<void>>(async () => undefined),
    clear: vi.fn(async () => undefined),
  };
  const activeTab = vi.fn<() => Promise<Partial<typeof tab> | undefined>>(async () => tab);
  function dispatch(
    command: HistoryCommand,
    from: { id?: string; url?: string; tab?: unknown } = sender,
  ) {
    return handleHistoryRequest(
      { ...command, context },
      from,
      extensionId,
      popupUrl,
      activeTab,
      operations,
    );
  }
  function expectNoOperation() {
    for (const operation of Object.values(operations)) expect(operation).not.toHaveBeenCalled();
  }
  return { operations, activeTab, dispatch, expectNoOperation };
}

describe('history context privacy', () => {
  it('accepts a verified regular tab without requiring URL access', () => {
    expect(regularHistoryContext(tab)).toEqual(context);
  });
  it('rejects a private process even if the tab metadata says regular', () => {
    expect(regularHistoryContext(tab, true)).toBeUndefined();
  });
  it.each(
    [
      undefined,
      { ...tab, incognito: true },
      { ...tab, incognito: undefined },
      { ...tab, active: false },
      { ...tab, active: undefined },
      { ...tab, id: -1 },
      { ...tab, windowId: undefined },
    ].map((value) => ({ value })),
  )('fails closed on unavailable or private context %#', ({ value }) => {
    expect(regularHistoryContext(value, false)).toBeUndefined();
  });
  it('rejects a different tab or window', () => {
    expect(matchesHistoryContext(context, { ...tab, id: 8 })).toBe(false);
    expect(matchesHistoryContext(context, { ...tab, windowId: 13 })).toBe(false);
  });
  it.each(
    [
      null,
      [],
      {},
      { tabId: 1, windowId: -1 },
      { tabId: NaN, windowId: 2 },
      { tabId: 1.5, windowId: 2 },
    ].map((value) => ({ value })),
  )('rejects malformed context %#', ({ value }) => {
    expect(parseHistoryContext(value)).toBeUndefined();
  });
  it('copies only browser context identifiers', () => {
    expect(parseHistoryContext({ ...context, incognito: false, extra: true })).toEqual(context);
  });
});

describe('background history authorization', () => {
  it('returns normal history only after verifying the context twice', async () => {
    const { dispatch, activeTab, operations } = setup();
    await expect(dispatch({ type: 'phishguard:history:read' })).resolves.toEqual({
      ok: true,
      history: snapshot,
    });
    expect(activeTab).toHaveBeenCalledTimes(2);
    expect(operations.read).toHaveBeenCalledOnce();
  });
  it('preserves normal history changes', async () => {
    const { dispatch, operations } = setup();
    await expect(dispatch({ type: 'phishguard:history:enable', enabled: false })).resolves.toEqual({
      ok: true,
    });
    await expect(dispatch({ type: 'phishguard:history:remove', id: 'existing' })).resolves.toEqual({
      ok: true,
    });
    await expect(dispatch({ type: 'phishguard:history:clear' })).resolves.toEqual({ ok: true });
    expect(operations.setEnabled).toHaveBeenCalledWith(false);
    expect(operations.remove).toHaveBeenCalledWith('existing');
    expect(operations.clear).toHaveBeenCalledOnce();
  });
  it.each(commands)('rejects private request $type without touching storage', async (command) => {
    const { dispatch, activeTab, expectNoOperation } = setup();
    activeTab.mockResolvedValue({ ...tab, incognito: true });
    await expect(dispatch(command)).resolves.toEqual({ ok: false });
    expectNoOperation();
  });
  it.each(commands)('rejects stale tab request $type', async (command) => {
    const { dispatch, activeTab, expectNoOperation } = setup();
    activeTab.mockResolvedValue({ ...tab, id: 8 });
    await expect(dispatch(command)).resolves.toEqual({ ok: false });
    expectNoOperation();
  });
  it.each([
    { ...sender, id: 'foreign' },
    { ...sender, id: undefined },
    { ...sender, url: undefined },
    { ...sender, url: `${popupUrl}?extra=1` },
    { ...sender, tab: { id: 7 } },
  ])('rejects unauthorized sender %# before querying or touching storage', async (from) => {
    const { dispatch, activeTab, expectNoOperation } = setup();
    await expect(dispatch({ type: 'phishguard:history:read' }, from)).resolves.toEqual({
      ok: false,
    });
    expect(activeTab).not.toHaveBeenCalled();
    expectNoOperation();
  });
  it.each(
    [
      undefined,
      { ...tab, incognito: undefined },
      { ...tab, windowId: 13 },
      { ...tab, active: false },
    ].map((value) => ({ value })),
  )('rejects an unverified active tab %#', async ({ value }) => {
    const { dispatch, activeTab, expectNoOperation } = setup();
    activeTab.mockResolvedValue(value);
    await expect(dispatch({ type: 'phishguard:history:clear' })).resolves.toEqual({ ok: false });
    expectNoOperation();
  });
  it('does not disclose a read that finishes after switching to private browsing', async () => {
    const { dispatch, activeTab, operations } = setup();
    activeTab.mockResolvedValueOnce(tab).mockResolvedValueOnce({ ...tab, incognito: true });
    await expect(dispatch({ type: 'phishguard:history:read' })).resolves.toEqual({ ok: false });
    expect(operations.read).toHaveBeenCalledOnce();
  });
  it('fails closed if the browser tab query rejects', async () => {
    const { dispatch, activeTab, expectNoOperation } = setup();
    activeTab.mockRejectedValue(new Error('no access'));
    await expect(dispatch({ type: 'phishguard:history:read' })).resolves.toEqual({ ok: false });
    expectNoOperation();
  });
  it('fails closed if history storage rejects', async () => {
    const { dispatch, operations } = setup();
    operations.read.mockRejectedValue(new Error('storage error'));
    await expect(dispatch({ type: 'phishguard:history:read' })).resolves.toEqual({ ok: false });
  });
});
