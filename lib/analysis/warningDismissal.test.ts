import { describe, expect, it } from 'vitest';
import { getDismissalTabId, isWarningId, WarningRegistry } from './warningDismissal';

const extensionId = 'extension-id';
const origin = 'https://example.com';
const tab = { id: 7, url: `${origin}/login`, incognito: false, status: 'complete' };
const sender = { id: extensionId, frameId: 0, url: tab.url, tab };

function setup() {
  const registry = new WarningRegistry();
  const warning = registry.issue(tab.id, origin);
  return { registry, warning };
}

describe('warning dismissal authorization', () => {
  it('accepts the extension main frame, including a tab ID of zero', () => {
    expect(getDismissalTabId(sender, extensionId)).toBe(tab.id);
    expect(getDismissalTabId({ ...sender, tab: { ...tab, id: 0 } }, extensionId)).toBe(0);
  });

  it.each([
    ['foreign extension', { ...sender, id: 'foreign' }],
    ['missing extension ID', { ...sender, id: undefined }],
    ['subframe', { ...sender, frameId: 1 }],
    ['unknown frame', { ...sender, frameId: undefined }],
    ['popup', { ...sender, tab: undefined }],
    ['missing tab ID', { ...sender, tab: { ...tab, id: undefined } }],
    ['negative tab ID', { ...sender, tab: { ...tab, id: -1 } }],
    ['fractional tab ID', { ...sender, tab: { ...tab, id: 1.5 } }],
    ['unsafe tab ID', { ...sender, tab: { ...tab, id: Number.MAX_SAFE_INTEGER + 1 } }],
    ['private tab', { ...sender, tab: { ...tab, incognito: true } }],
    ['unknown private status', { ...sender, tab: { ...tab, incognito: undefined } }],
    ['missing frame URL', { ...sender, url: undefined }],
    ['missing tab URL', { ...sender, tab: { ...tab, url: undefined } }],
  ] satisfies [string, Parameters<typeof getDismissalTabId>[0]][])(
    'rejects sender: %s',
    (_, candidate) => {
      const { registry, warning } = setup();
      expect(getDismissalTabId(candidate, extensionId)).toBeUndefined();
      expect(registry.consume(warning, candidate, extensionId, tab)).toBe(false);
      expect(registry.consume(warning, sender, extensionId, tab)).toBe(true);
    },
  );

  it('consumes an authorized warning only once', () => {
    const { registry, warning } = setup();
    expect(isWarningId(warning.warningId)).toBe(true);
    expect(registry.consume(warning, sender, extensionId, tab)).toBe(true);
    expect(registry.consume(warning, sender, extensionId, tab)).toBe(false);
    expect(registry.tabIds()).toEqual([]);
  });

  it('rejects a request for a warning that was never issued', () => {
    const { warning } = setup();
    expect(new WarningRegistry().consume(warning, sender, extensionId, tab)).toBe(false);
  });

  it('rejects an old ID after replacing a warning on the same origin', () => {
    const { registry, warning } = setup();
    const replacement = registry.issue(tab.id, origin);
    expect(replacement.warningId).not.toBe(warning.warningId);
    expect(registry.consume(warning, sender, extensionId, tab)).toBe(false);
    expect(registry.consume(replacement, sender, extensionId, tab)).toBe(true);
  });

  it('rejects a warning revoked on reload or navigation', () => {
    const { registry, warning } = setup();
    registry.revoke(tab.id);
    expect(registry.consume(warning, sender, extensionId, tab)).toBe(false);
  });

  it('does not revoke a newer warning on a late delivery failure', () => {
    const { registry, warning } = setup();
    const replacement = registry.issue(tab.id, origin);
    registry.revoke(tab.id, warning);
    expect(registry.consume(replacement, sender, extensionId, tab)).toBe(true);
  });

  it('revokes the exact warning on a delivery failure', () => {
    const { registry, warning } = setup();
    registry.revoke(tab.id, warning);
    expect(registry.consume(warning, sender, extensionId, tab)).toBe(false);
  });

  it('does not authorize an ID from another tab', () => {
    const { registry, warning } = setup();
    const other = { ...tab, id: 8 };
    const otherWarning = registry.issue(other.id, origin);
    expect(registry.consume(warning, { ...sender, tab: other }, extensionId, other)).toBe(false);
    expect(registry.consume(otherWarning, { ...sender, tab: other }, extensionId, other)).toBe(
      true,
    );
    expect(registry.consume(warning, sender, extensionId, tab)).toBe(true);
  });

  it('rejects a mismatched origin without consuming the genuine warning', () => {
    const { registry, warning } = setup();
    expect(
      registry.consume({ ...warning, origin: 'https://other.example' }, sender, extensionId, tab),
    ).toBe(false);
    expect(registry.consume(warning, sender, extensionId, tab)).toBe(true);
  });

  it.each([
    ['different tab', { ...tab, id: 8 }],
    ['private tab', { ...tab, incognito: true }],
    ['missing private status', { ...tab, incognito: undefined }],
    ['loading tab', { ...tab, status: 'loading' }],
    ['cross-origin navigation', { ...tab, url: 'https://other.example/login' }],
    ['same-origin navigation', { ...tab, url: `${origin}/next` }],
    ['missing URL', { ...tab, url: undefined }],
    ['unsupported URL', { ...tab, url: 'about:blank' }],
  ] satisfies [string, Parameters<WarningRegistry['consume']>[3]][])(
    'rejects current tab: %s',
    (_, current) => {
      const { registry, warning } = setup();
      expect(registry.consume(warning, sender, extensionId, current)).toBe(false);
      expect(registry.consume(warning, sender, extensionId, tab)).toBe(true);
    },
  );

  it('rejects a frame URL inconsistent with the current document', () => {
    const { registry, warning } = setup();
    expect(registry.consume(warning, { ...sender, url: `${origin}/old` }, extensionId, tab)).toBe(
      false,
    );
  });

  it('rejects a stale sender tab snapshot', () => {
    const { registry, warning } = setup();
    expect(
      registry.consume(
        warning,
        { ...sender, tab: { ...tab, url: `${origin}/old` } },
        extensionId,
        tab,
      ),
    ).toBe(false);
  });

  it('rejects an empty extension ID', () => {
    expect(getDismissalTabId({ ...sender, id: '' }, '')).toBeUndefined();
  });
});
