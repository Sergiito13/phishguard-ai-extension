import { describe, it, expect } from 'vitest';
import {
  PROTECTION_READ,
  PROTECTION_LOCATE,
  parseProtectionRequest,
  parseProtectionSnapshot,
  protectionCounts,
  filterProtectionRows,
  canLocateProtectionRow,
} from './protectionCenter';
import { modelVerdict } from './linkDom';
const nonce = '12345678-1234-1234-1234-123456789abc';
const request = { type: PROTECTION_READ, tabId: 1, windowId: 2, origin: 'https://test.invalid' };
const row = {
  id: 0,
  origin: 'https://test.invalid',
  state: 'notFlagged',
  signals: ['brandMismatch'],
};
const snapshot = { ok: true, snapshot: nonce, rows: [row] };
describe('tab protection center privacy and bounds', () => {
  it('accepts a tab-scoped request and refuses paths, non-http or invalid IDs', () => {
    expect(parseProtectionRequest(request)).toEqual(request);
    for (const origin of [
      'https://test.invalid/private',
      'https://test.invalid/?q=secret',
      'https://a:b@test.invalid',
      'javascript:void(0)',
    ]) {
      expect(parseProtectionRequest({ ...request, origin })).toBeUndefined();
    }
    for (const tabId of [-1, 0.5, NaN, '1'])
      expect(parseProtectionRequest({ ...request, tabId })).toBeUndefined();
  });
  it('validates location snapshot and ordinal, never a URL', () => {
    expect(
      parseProtectionRequest({
        ...request,
        type: PROTECTION_LOCATE,
        locate: { snapshot: nonce, id: 0 },
      }),
    ).toBeDefined();
    for (const locate of [
      { snapshot: 'bad', id: 1 },
      { snapshot: nonce, id: -1 },
      { snapshot: nonce, id: 150 },
      { snapshot: nonce, id: '1' },
    ]) {
      expect(
        parseProtectionRequest({ ...request, type: PROTECTION_LOCATE, locate }),
      ).toBeUndefined();
    }
  });
  it('projects only origin, model state and finite signal identifiers', () => {
    expect(
      parseProtectionSnapshot({
        ...snapshot,
        rows: [{ ...row, text: 'private', href: 'private' }],
      }),
    ).toEqual(snapshot);
    for (const bad of [
      { ...row, id: 1 },
      { ...row, origin: row.origin + '/path' },
      { ...row, state: 'safe' },
      { ...row, signals: ['unknown'] },
      { ...row, signals: Array(7).fill('brandMismatch') },
    ]) {
      expect(parseProtectionSnapshot({ ...snapshot, rows: [bad] })).toBeUndefined();
    }
    expect(
      parseProtectionSnapshot({
        ...snapshot,
        rows: Array.from({ length: 151 }, (_, id) => ({ ...row, id })),
      }),
    ).toBeUndefined();
    expect(parseProtectionSnapshot({ ...snapshot, rows: [] })).toEqual({ ...snapshot, rows: [] });
    expect(parseProtectionSnapshot({ ...snapshot, ok: false })).toBeUndefined();
  });
  it('separates model verdicts, local signals, pending and unavailability', () => {
    const rows = parseProtectionSnapshot({
      ...snapshot,
      rows: [
        row,
        { ...row, id: 1, state: 'flagged', signals: [] },
        { ...row, id: 2, state: 'pending', signals: ['sharedHosting'] },
        { ...row, id: 3, state: 'unavailable', signals: ['hiddenDestination'] },
        { ...row, id: 4, state: 'limited', signals: [] },
      ],
    })!.rows;
    expect(protectionCounts(rows)).toEqual({
      reviewed: 2,
      flagged: 1,
      cautions: 2,
      pending: 1,
      unavailable: 1,
      limited: 1,
      origins: 1,
      notFlagged: 1,
    });
  });
  it('filters exact model states without treating unavailable links as safe', () => {
    const rows = parseProtectionSnapshot({
      ...snapshot,
      rows: [
        row,
        { ...row, id: 1, state: 'flagged', signals: [] },
        { ...row, id: 2, state: 'pending', signals: ['sharedHosting'] },
        { ...row, id: 3, state: 'unavailable', signals: [] },
        { ...row, id: 4, state: 'limited', signals: [] },
      ],
    })!.rows;
    for (const [filter, expected] of [
      ['flagged', [1]],
      ['notFlagged', [0]],
      ['pending', [2]],
      ['unavailable', [3]],
      ['limited', [4]],
      ['cautions', [0]],
      ['all', [0, 1, 2, 3, 4]],
    ] as const) {
      expect(filterProtectionRows(rows, filter).map((item) => item.id)).toEqual(expected);
    }
    expect(rows.filter(canLocateProtectionRow).map((item) => item.id)).toEqual([0, 1]);
  });
  it('accepts genuine not-flagged and flagged model results but not invalid or failed API results', () => {
    const result = {
      url: row.origin + '/',
      prediction: 'not_flagged',
      phishing_score: 0.1,
      threshold: 0.5,
    };
    const value = { origin: row.origin, reply: { ok: true, result } };
    expect(modelVerdict(value)?.flagged).toBe(false);
    expect(
      modelVerdict({
        ...value,
        reply: { ok: true, result: { ...result, prediction: 'potential_phishing' } },
      })?.flagged,
    ).toBe(true);
    for (const patch of [
      { phishing_score: NaN },
      { threshold: Infinity },
      { prediction: 'safe' },
      { url: 'https://other.invalid/' },
    ]) {
      expect(
        modelVerdict({ ...value, reply: { ok: true, result: { ...result, ...patch } } }),
      ).toBeUndefined();
    }
    expect(modelVerdict({ ...value, reply: { ok: false } })).toBeUndefined();
  });
});
