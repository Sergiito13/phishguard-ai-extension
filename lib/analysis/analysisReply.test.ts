import { describe, expect, it, vi } from 'vitest';
import { makeAnalysisMessage } from './analysisMessages';
import { requestOverPort, type AnalysisPort } from './analysisPort';
import { parseAnalysisReply } from './analysisReply';

const origin = 'https://example.com';
const result = {
  url: `${origin}/`,
  prediction: 'not_flagged',
  phishing_score: 0.1,
  threshold: 0.5,
  calibrated: true,
  model_version: 'v1',
  features_analyzed: 20,
};
const success = { ok: true, source: 'network', result };
const message = makeAnalysisMessage(origin)!;

const invalid: [string, unknown][] = [
  ['null', null],
  ['array', []],
  ['missing discriminator', {}],
  ['nonboolean discriminator', { ok: 'true' }],
  ['missing result', { ok: true, source: 'network' }],
  ['array result', { ...success, result: [] }],
  ['invalid source', { ...success, source: 'unknown' }],
  ['missing source', { ok: true, result }],
  ['different origin', { ...success, result: { ...result, url: 'https://other.example/' } }],
  ['different scheme', { ...success, result: { ...result, url: 'http://example.com/' } }],
  ['different port', { ...success, result: { ...result, url: `${origin}:8443/` } }],
  ['private path', { ...success, result: { ...result, url: `${origin}/private` } }],
  ['query string', { ...success, result: { ...result, url: `${origin}/?token=x` } }],
  ['fragment', { ...success, result: { ...result, url: `${origin}/#private` } }],
  ['credentials', { ...success, result: { ...result, url: 'https://u:p@example.com/' } }],
  ['invalid prediction', { ...success, result: { ...result, prediction: 'safe' } }],
  ['negative score', { ...success, result: { ...result, phishing_score: -0.1 } }],
  ['score above one', { ...success, result: { ...result, phishing_score: 1.1 } }],
  ['NaN score', { ...success, result: { ...result, phishing_score: NaN } }],
  ['infinite threshold', { ...success, result: { ...result, threshold: Infinity } }],
  ['string threshold', { ...success, result: { ...result, threshold: '0.5' } }],
  ['invalid calibration', { ...success, result: { ...result, calibrated: 'true' } }],
  ['blank model version', { ...success, result: { ...result, model_version: ' ' } }],
  ['negative feature count', { ...success, result: { ...result, features_analyzed: -1 } }],
  ['fractional feature count', { ...success, result: { ...result, features_analyzed: 1.5 } }],
  ['unsafe feature count', { ...success, result: { ...result, features_analyzed: 2 ** 53 } }],
  ['missing error key', { ok: false }],
  ['unknown error key', { ok: false, translationKey: 'arbitrary.key' }],
  ['missing HTTP status', { ok: false, translationKey: 'errors.http' }],
  [
    'string HTTP status',
    { ok: false, translationKey: 'errors.http', interpolation: { status: '503' } },
  ],
  [
    'invalid HTTP status',
    { ok: false, translationKey: 'errors.http', interpolation: { status: 999 } },
  ],
  [
    'extra interpolation',
    { ok: false, translationKey: 'errors.http', interpolation: { status: 503, lng: 'xx' } },
  ],
  [
    'unexpected interpolation',
    { ok: false, translationKey: 'errors.timeout', interpolation: { lng: 'xx' } },
  ],
];

function mockPort() {
  let receive: ((value: unknown) => void) | undefined;
  const port = {
    postMessage: vi.fn(),
    disconnect: vi.fn(),
    onMessage: {
      addListener: (listener: (value: unknown) => void) => {
        receive = listener;
      },
      removeListener: vi.fn(() => {
        receive = undefined;
      }),
    },
    onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
  } satisfies AnalysisPort;
  return { port, deliver: (value: unknown) => receive?.(value) };
}

describe('analysis reply security', () => {
  it.each(invalid)('rejects %s at the port boundary', async (_, value) => {
    const { port, deliver } = mockPort();
    const pending = requestOverPort(port, message, new AbortController().signal);
    deliver(value);
    await expect(pending).rejects.toMatchObject({ translationKey: 'errors.invalidResponse' });
    expect(port.disconnect).toHaveBeenCalledOnce();
    expect(port.onMessage.removeListener).toHaveBeenCalledOnce();
    expect(port.onDisconnect.removeListener).toHaveBeenCalledOnce();
  });

  it.each(['cache', 'network', 'shared'])('accepts a valid %s reply', async (source) => {
    const { port, deliver } = mockPort();
    const pending = requestOverPort(port, message, new AbortController().signal);
    deliver({ ...success, source });
    await expect(pending).resolves.toEqual({ ...success, source });
    expect(port.disconnect).toHaveBeenCalledOnce();
  });

  it('accepts boundary scores and a phishing prediction', () => {
    const reply = {
      ...success,
      result: {
        ...result,
        prediction: 'potential_phishing',
        phishing_score: 1,
        threshold: 0,
        calibrated: false,
        features_analyzed: 0,
      },
    };
    expect(parseAnalysisReply(reply, origin)).toEqual(reply);
  });

  it('accepts a known error without interpolation', () => {
    const reply = { ok: false, translationKey: 'errors.modelUnavailable' };
    expect(parseAnalysisReply(reply, origin)).toEqual(reply);
  });

  it('accepts a valid HTTP error', () => {
    const reply = { ok: false, translationKey: 'errors.http', interpolation: { status: 503 } };
    expect(parseAnalysisReply(reply, origin)).toEqual(reply);
  });

  it('discards extra fields from a successful reply', () => {
    expect(
      parseAnalysisReply({ ...success, secret: 'x', result: { ...result, secret: 'x' } }, origin),
    ).toEqual(success);
  });

  it('ignores a second reply after the first was rejected', async () => {
    const { port, deliver } = mockPort();
    const pending = requestOverPort(port, message, new AbortController().signal);
    deliver({ ok: true });
    deliver(success);
    await expect(pending).rejects.toMatchObject({ translationKey: 'errors.invalidResponse' });
    expect(port.disconnect).toHaveBeenCalledOnce();
  });
});
