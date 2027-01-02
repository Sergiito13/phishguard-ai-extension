import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalysisCoordinator } from '../analysis/analysisCoordinator';
import { LINK_SCAN_ENABLED, LINK_SCAN_EXCLUSIONS, LINK_BATCH_REQUEST } from './linkBatch';
import { installLinkBackground } from './linkBackground';
import { strings } from './linkWarning';

const fake = vi.hoisted(() => {
  const listeners: Record<string, ((...args: unknown[]) => unknown)[]> = {};
  const event = (name: string) => ({
    addListener: (listener: (...args: unknown[]) => unknown) =>
      (listeners[name] ??= []).push(listener),
  });
  const tab = {
    id: 1,
    windowId: 3,
    active: true,
    incognito: false,
    status: 'complete',
    url: 'https://mail.example.test/inbox?private=1',
  };
  const storage: Record<string, unknown> = {};
  return {
    listeners,
    tab,
    storage,
    api: {
      extension: { inIncognitoContext: false },
      runtime: {
        id: 'fixture-extension',
        getURL: (path: string) => 'chrome-extension://fixture-extension' + path,
        onMessage: event('message'),
      },
      i18n: { getUILanguage: () => 'en' },
      tabs: {
        onUpdated: event('updated'),
        onActivated: event('activated'),
        onRemoved: event('removed'),
        get: vi.fn(async () => ({ ...tab })),
        query: vi.fn(async () => [{ ...tab }]),
        sendMessage: vi.fn(async () => undefined),
      },
      storage: {
        local: {
          get: vi.fn(async () => ({ ...storage })),
          set: vi.fn(async (patch: Record<string, unknown>) => {
            Object.assign(storage, patch);
          }),
        },
        onChanged: event('storage'),
      },
      permissions: { contains: vi.fn(async () => true), onRemoved: event('removedPermission') },
      scripting: { executeScript: vi.fn(async () => []) },
    },
  };
});
vi.mock('wxt/browser', () => ({ browser: fake.api }));
function install() {
  const analyze = vi.fn(async (origin: string) => ({
    source: 'network',
    result: {
      url: origin + '/',
      prediction: 'not_flagged',
      phishing_score: 0.1,
      threshold: 0.5,
      model_version: 'fixture',
      features_analyzed: 1,
      calibrated: false,
    },
  }));
  const coordinator = { analyze, cancelAll: vi.fn() } as unknown as AnalysisCoordinator;
  installLinkBackground(
    coordinator,
    async () => undefined,
    () => 1,
    (ticket) => ticket === 1,
    async (language) => strings(language),
  );
  return analyze;
}
function activate() {
  fake.listeners.activated?.[0]?.({ tabId: 1 });
}
async function startToken() {
  activate();
  await vi.waitFor(() => expect(fake.api.tabs.sendMessage).toHaveBeenCalled());
  const call = fake.api.tabs.sendMessage.mock.calls[0] as unknown as [number, { token: string }];
  return call[1].token;
}
function send(token: string, origins: string[], overrides: Record<string, unknown> = {}) {
  return new Promise<unknown>((resolve) => {
    fake.listeners.message?.[0]?.(
      { type: LINK_BATCH_REQUEST, token, origins },
      {
        id: fake.api.runtime.id,
        frameId: 0,
        tab: { ...fake.tab },
        url: fake.tab.url,
        ...overrides,
      },
      resolve,
    );
  });
}

beforeEach(() => {
  for (const key of Object.keys(fake.listeners)) delete fake.listeners[key];
  for (const key of Object.keys(fake.storage)) delete fake.storage[key];
  Object.assign(fake.tab, { incognito: false, active: true });
  fake.api.extension.inIncognitoContext = false;
  vi.clearAllMocks();
  fake.api.permissions.contains.mockResolvedValue(true);
});
describe('runtime link analysis consent boundary', () => {
  it('does not inject with default off, denied permissions or excluded page', async () => {
    install();
    activate();
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.api.scripting.executeScript).not.toHaveBeenCalled();
    fake.storage[LINK_SCAN_ENABLED] = true;
    fake.api.permissions.contains.mockResolvedValue(false);
    activate();
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.api.scripting.executeScript).not.toHaveBeenCalled();
    fake.api.permissions.contains.mockResolvedValue(true);
    fake.storage[LINK_SCAN_EXCLUSIONS] = ['https://mail.example.test'];
    activate();
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.api.scripting.executeScript).not.toHaveBeenCalled();
  });
  it('rejects private browsing and untrusted sender', async () => {
    fake.storage[LINK_SCAN_ENABLED] = true;
    const analyze = install();
    fake.tab.incognito = true;
    activate();
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.api.scripting.executeScript).not.toHaveBeenCalled();
    fake.tab.incognito = false;
    const token = await startToken();
    expect(await send(token, ['https://link.test'], { frameId: 1 })).toMatchObject({ ok: false });
    expect(await send(token, ['https://link.test'], { id: 'other' })).toMatchObject({ ok: false });
    expect(analyze).not.toHaveBeenCalled();
  });
  it('filters exclusions, rejects routes and permits only one scan per origin', async () => {
    fake.storage[LINK_SCAN_ENABLED] = true;
    fake.storage[LINK_SCAN_EXCLUSIONS] = ['https://excluded.test'];
    const analyze = install();
    const token = await startToken();
    expect(await send(token, ['https://link.test/secret?token=1'])).toMatchObject({ ok: false });
    expect(await send(token, ['https://link.test', 'https://excluded.test'])).toMatchObject({
      ok: true,
    });
    expect(await send(token, ['https://link.test'])).toMatchObject({ ok: true, items: [] });
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(analyze.mock.calls[0]?.[0]).toBe('https://link.test');
  });
  it('revokes an old token on navigation and on opt-out', async () => {
    fake.storage[LINK_SCAN_ENABLED] = true;
    const analyze = install();
    const token = await startToken();
    fake.listeners.updated?.[0]?.(1, { status: 'loading' }, fake.tab);
    expect(await send(token, ['https://link.test'])).toMatchObject({ ok: false });
    expect(analyze).not.toHaveBeenCalled();
  });
});

describe('protection center session boundary', () => {
  const request = {
    type: 'phishguard:links:center',
    tabId: 1,
    windowId: 3,
    origin: 'https://mail.example.test',
  };
  const popup = { id: 'fixture-extension', url: 'chrome-extension://fixture-extension/popup.html' };
  function center(value: unknown, sender: unknown = popup) {
    return new Promise<unknown>((resolve) => fake.listeners.message?.[1]?.(value, sender, resolve));
  }
  it('refuses popup without session, invalid sender, different tab/window/origin or private context', async () => {
    install();
    expect(await center(request)).toEqual({ ok: false });
    fake.storage[LINK_SCAN_ENABLED] = true;
    await startToken();
    expect(await center(request, { ...popup, tab: fake.tab })).toEqual({ ok: false });
    expect(await center(request, { ...popup, url: 'https://other.invalid/' })).toEqual({
      ok: false,
    });
    expect(await center({ ...request, tabId: 2 })).toEqual({ ok: false });
    expect(await center({ ...request, windowId: 4 })).toEqual({ ok: false });
    expect(await center({ ...request, origin: 'https://other.invalid' })).toEqual({ ok: false });
    fake.tab.incognito = true;
    expect(await center(request)).toEqual({ ok: false });
  });
  it('only reads form metadata after explicit popup request; strips unexpected fields, no analysis', async () => {
    fake.storage[LINK_SCAN_ENABLED] = true;
    const analyze = install();
    const token = await startToken();
    const formRequest = { ...request, type: 'phishguard:forms:inspect' };
    const counts = { ok: true, forms: 2, http: 1, crossOrigin: 1, unknown: 0, limited: false };
    expect(await center(formRequest, { ...popup, tab: fake.tab })).toEqual({ ok: false });
    expect(await center({ ...formRequest, tabId: 99 })).toEqual({ ok: false });
    fake.api.tabs.sendMessage.mockResolvedValueOnce({ ...counts, action: 'secret' } as never);
    expect(await center(formRequest)).toEqual(counts);
    expect(fake.api.tabs.sendMessage).toHaveBeenLastCalledWith(
      1,
      {
        type: formRequest.type,
        token,
        origin: formRequest.origin,
      },
      { frameId: 0 },
    );
    fake.api.tabs.sendMessage.mockResolvedValueOnce({ ...counts, forms: 41 } as never);
    expect(await center(formRequest)).toEqual({ ok: false });
    fake.api.permissions.contains.mockResolvedValue(false);
    expect(await center(formRequest)).toEqual({ ok: false });
    expect(analyze).not.toHaveBeenCalled();
  });
  it('discards form result after same-origin URL changes during the read', async () => {
    fake.storage[LINK_SCAN_ENABLED] = true;
    const analyze = install();
    await startToken();
    const original = fake.tab.url;
    fake.api.tabs.sendMessage.mockImplementationOnce(async () => {
      fake.tab.url = 'https://mail.example.test/different';
      return { ok: true, forms: 1, http: 1, crossOrigin: 0, unknown: 0, limited: false } as never;
    });
    try {
      expect(await center({ ...request, type: 'phishguard:forms:inspect' })).toEqual({ ok: false });
      expect(analyze).not.toHaveBeenCalled();
    } finally {
      fake.tab.url = original;
    }
  });
  it('relays a bounded lookup only to authorized top-frame script and invalidates after navigation', async () => {
    fake.storage[LINK_SCAN_ENABLED] = true;
    const analyze = install();
    const token = await startToken();
    const snapshot = { ok: true, snapshot: '12345678-1234-1234-1234-123456789abc', rows: [] };
    fake.api.tabs.sendMessage.mockResolvedValueOnce(snapshot as never);
    expect(await center(request)).toEqual(snapshot);
    expect(fake.api.tabs.sendMessage).toHaveBeenLastCalledWith(
      1,
      { type: request.type, token, origin: request.origin },
      { frameId: 0 },
    );
    const locate = { snapshot: snapshot.snapshot, id: 0 };
    fake.api.tabs.sendMessage.mockResolvedValueOnce({ ok: true } as never);
    expect(await center({ ...request, type: 'phishguard:links:locate', locate })).toEqual({
      ok: true,
    });
    expect(fake.api.tabs.sendMessage).toHaveBeenLastCalledWith(
      1,
      { type: 'phishguard:links:locate', token, origin: request.origin, locate },
      { frameId: 0 },
    );
    fake.listeners.updated?.[0]?.(1, { status: 'loading' }, fake.tab);
    expect(await center(request)).toEqual({ ok: false });
    expect(analyze).not.toHaveBeenCalled();
  });
});
