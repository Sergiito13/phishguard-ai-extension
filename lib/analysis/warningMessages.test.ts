import { describe, expect, it } from 'vitest';
import en from '../../i18n/locales/en.json';
import es from '../../i18n/locales/es.json';
import {
  isWarningSender,
  parseWarningMessage,
  warningBackgroundUrls,
  type WarningPayload,
} from './warningMessages';

const origin = 'https://example.com';
const extensionId = 'extension-id';
const root = 'chrome-extension://extension-id/';
const worker = `${root}background.js`;
const firefoxRoot = 'moz-extension://internal-id/';
const firefoxPage = `${firefoxRoot}_generated_background_page.html`;
const payload: WarningPayload = {
  origin,
  warningId: '01234567-89ab-4cde-8f01-23456789abcd',
  hostname: 'example.com',
  score: 0.75,
  threshold: 0.5,
  modelVersion: 'experimental-v1',
  calibrated: false,
  language: 'en-US',
  texts: en.inPageAlert,
};
const show = (value: unknown = payload) => ({ type: 'phishguard:warning-show', payload: value });

const invalidPayloads: [string, unknown][] = [
  ['null', null],
  ['array', []],
  ['missing fields', {}],
  ['missing warning ID', { ...payload, warningId: undefined }],
  ['malformed warning ID', { ...payload, warningId: 'not-a-uuid' }],
  ['wrong origin', { ...payload, origin: 'https://other.example' }],
  ['noncanonical origin', { ...payload, origin: `${origin}/` }],
  ['unsupported protocol', { ...payload, origin: 'file:///tmp/test' }],
  ['incorrect hostname', { ...payload, hostname: 'other.example' }],
  ['string score', { ...payload, score: '0.75' }],
  ['negative score', { ...payload, score: -0.1 }],
  ['score above one', { ...payload, score: 1.1 }],
  ['NaN score', { ...payload, score: NaN }],
  ['infinite threshold', { ...payload, threshold: Infinity }],
  ['negative threshold', { ...payload, threshold: -1 }],
  ['threshold above one', { ...payload, threshold: 2 }],
  ['missing score', { ...payload, score: undefined }],
  ['empty model version', { ...payload, modelVersion: ' ' }],
  ['invalid model version', { ...payload, modelVersion: 1 }],
  ['oversized model version', { ...payload, modelVersion: 'x'.repeat(513) }],
  ['invalid calibration', { ...payload, calibrated: 'false' }],
  ['empty language', { ...payload, language: '' }],
  ['oversized language', { ...payload, language: 'x'.repeat(129) }],
  ['invalid language', { ...payload, language: 1 }],
  ['missing texts', { ...payload, texts: undefined }],
  ['array texts', { ...payload, texts: [] }],
  ['missing title', { ...payload, texts: { ...payload.texts, title: undefined } }],
  ['nonstring title', { ...payload, texts: { ...payload.texts, title: {} } }],
  ['oversized advice', { ...payload, texts: { ...payload.texts, advice: 'x'.repeat(2049) } }],
];

describe('warning message validation', () => {
  it('accepts the English warning payload', () => {
    expect(parseWarningMessage(show(), origin)).toEqual(show());
  });
  it('accepts the Spanish warning payload', () => {
    const spanish = { ...payload, language: 'es-ES', texts: es.inPageAlert };
    expect(parseWarningMessage(show(spanish), origin)).toEqual(show(spanish));
  });
  it('accepts nullable optional classification metadata', () => {
    const nullable = { ...payload, score: null, threshold: null, modelVersion: null };
    expect(parseWarningMessage(show(nullable), origin)).toEqual(show(nullable));
  });
  it('accepts score boundaries', () => {
    const boundaries = { ...payload, score: 0, threshold: 1 };
    expect(parseWarningMessage(show(boundaries), origin)).toEqual(show(boundaries));
  });
  it('copies only declared fields', () => {
    const extra = { ...payload, unexpected: true, texts: { ...payload.texts, extra: 'ignored' } };
    expect(parseWarningMessage({ ...show(extra), extra: true }, origin)).toEqual(show());
  });
  it('accepts a hide command', () => {
    const hide = { type: 'phishguard:warning-hide' };
    expect(parseWarningMessage(hide, origin)).toEqual(hide);
  });
  it('rejects a hide command with a payload', () => {
    expect(
      parseWarningMessage({ type: 'phishguard:warning-hide', payload }, origin),
    ).toBeUndefined();
  });
  it('rejects an unrelated command', () => {
    expect(
      parseWarningMessage({ type: 'phishguard:warning-dismiss', origin }, origin),
    ).toBeUndefined();
  });
  it.each(
    [null, undefined, true, 123, 'warning-show', [], {}, { type: 1 }].map((value) => [value]),
  )('rejects malformed envelope %j', (value) => {
    expect(parseWarningMessage(value, origin)).toBeUndefined();
  });
  it.each(invalidPayloads)('rejects %s', (_, value) => {
    expect(parseWarningMessage(show(value), origin)).toBeUndefined();
  });
  it('rejects an otherwise valid warning after cross-origin navigation', () => {
    expect(parseWarningMessage(show(), 'https://other.example')).toBeUndefined();
  });
});

describe('warning sender authorization', () => {
  it('resolves the Chromium worker URL', () => {
    expect(warningBackgroundUrls(root, { service_worker: 'background.js' })).toEqual([worker]);
  });
  it('resolves the Firefox generated background page', () => {
    expect(warningBackgroundUrls(firefoxRoot, { scripts: ['background.js'] })).toEqual([
      firefoxPage,
    ]);
  });
  it('resolves an explicit background page', () => {
    expect(warningBackgroundUrls(firefoxRoot, { page: 'background.html' })).toEqual([
      `${firefoxRoot}background.html`,
    ]);
  });
  it('does not invent a URL for a missing background manifest', () => {
    expect(warningBackgroundUrls(root, undefined)).toEqual([]);
  });
  it('accepts the Chromium worker sender', () => {
    expect(isWarningSender({ id: extensionId, url: worker }, extensionId, [worker])).toBe(true);
  });
  it('accepts the Firefox page sender', () => {
    expect(isWarningSender({ id: extensionId, url: firefoxPage }, extensionId, [firefoxPage])).toBe(
      true,
    );
  });
  it('accepts a same-extension sender with omitted URL and no tab', () => {
    expect(isWarningSender({ id: extensionId }, extensionId, [worker])).toBe(true);
  });
  it('rejects senders when the background manifest is missing', () => {
    expect(isWarningSender({ id: extensionId }, extensionId, [])).toBe(false);
  });
  it('rejects a missing sender ID', () => {
    expect(isWarningSender({ url: worker }, extensionId, [worker])).toBe(false);
  });
  it('rejects an external extension', () => {
    expect(isWarningSender({ id: 'foreign', url: worker }, extensionId, [worker])).toBe(false);
  });
  it('rejects tab-backed senders even with a matching URL', () => {
    expect(
      isWarningSender({ id: extensionId, tab: { id: 1 }, url: worker }, extensionId, [worker]),
    ).toBe(false);
  });
  it('rejects the popup URL', () => {
    expect(
      isWarningSender({ id: extensionId, url: `${root}popup.html` }, extensionId, [worker]),
    ).toBe(false);
  });
  it('rejects a web URL', () => {
    expect(isWarningSender({ id: extensionId, url: origin }, extensionId, [worker])).toBe(false);
  });
  it('rejects a URL that only starts with the expected background URL', () => {
    expect(
      isWarningSender({ id: extensionId, url: `${worker}?extra=1` }, extensionId, [worker]),
    ).toBe(false);
  });
});
