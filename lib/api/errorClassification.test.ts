import { describe, expect, it } from 'vitest';
import { StorageDeadlineError } from '../storage/storageDeadline';
import { parseAnalysisReply } from '../analysis/analysisReply';
import { AnalysisApiError } from './analysisContract';
import { classifyAnalysisError, toAnalysisErrorReply } from './errorClassification';

const origin = 'https://example.test';
const api = (key: string) => new AnalysisApiError(key);
const http = (status: number) => new AnalysisApiError('errors.http', { status });

describe('RES-006 error classification', () => {
  it.each([
    [api('errors.connection'), 'connection', 'count', true],
    [api('errors.timeout'), 'timeout', 'count', true],
    [api('errors.cooldown'), 'cooldown', 'ignore', true],
    [api('errors.modelUnavailable'), 'model_unavailable', 'open', true],
    [http(429), 'rate_limited', 'open', true],
    [http(500), 'server', 'count', true],
    [http(502), 'server', 'count', true],
    [http(503), 'model_unavailable', 'open', true],
    [http(599), 'server', 'count', true],
    [http(401), 'authorization', 'ignore', false],
    [http(403), 'authorization', 'ignore', false],
    [http(400), 'http_client', 'ignore', false],
    [http(408), 'http_client', 'ignore', false],
    [http(422), 'http_client', 'ignore', false],
    [http(404), 'http_client', 'ignore', false],
    [http(302), 'http_other', 'ignore', false],
    [api('errors.invalidUrl'), 'invalid_url', 'ignore', false],
    [api('errors.unsupportedUrl'), 'unsupported_url', 'ignore', false],
    [api('errors.invalidResponse'), 'invalid_response', 'ignore', false],
    [api('errors.unknownPrediction'), 'invalid_response', 'ignore', false],
    [api('errors.invalidScore'), 'invalid_response', 'ignore', false],
    [new DOMException('cancelled', 'AbortError'), 'cancelled', 'ignore', false],
    [new StorageDeadlineError('timeout'), 'storage', 'ignore', false],
    [new StorageDeadlineError('pending'), 'storage', 'ignore', false],
    [api('errors.unexpected'), 'unknown', 'ignore', false],
    [new Error('offline'), 'unknown', 'ignore', false],
    [null, 'unknown', 'ignore', false],
    [{ translationKey: 'errors.timeout' }, 'unknown', 'ignore', false],
    [{ name: 'AbortError' }, 'unknown', 'ignore', false],
  ] as const)('classifies %j as %s', (error, kind, breakerAction, retryable) => {
    expect(classifyAnalysisError(error)).toMatchObject({ kind, breakerAction, retryable });
  });

  it.each([undefined, null, '503', NaN, Infinity, 99, 600, 500.5])(
    'rejects malformed HTTP status %s',
    (status) => {
      const error = new AnalysisApiError('errors.http', { status } as unknown as Record<string, string | number>);
      expect(classifyAnalysisError(error)).toMatchObject({
        kind: 'unknown',
        breakerAction: 'ignore',
        translationKey: 'errors.unexpected',
      });
      expect(toAnalysisErrorReply(error)).toEqual({ ok: false, translationKey: 'errors.unexpected' });
    },
  );

  it('keeps only the allowed HTTP status and drops raw cause and extra interpolation', () => {
    const error = new AnalysisApiError(
      'errors.http',
      { status: 403, detail: 'private' },
      { cause: new Error('private cause') },
    );
    const reply = toAnalysisErrorReply(error);
    expect(reply).toEqual({
      ok: false,
      translationKey: 'errors.http',
      interpolation: { status: 403 },
    });
    expect(parseAnalysisReply(reply, origin)).toEqual(reply);
  });

  it.each([
    'errors.connection',
    'errors.timeout',
    'errors.cooldown',
    'errors.modelUnavailable',
    'errors.invalidUrl',
    'errors.unsupportedUrl',
    'errors.invalidResponse',
    'errors.unknownPrediction',
    'errors.invalidScore',
    'errors.unexpected',
  ])('preserves the existing IPC key %s', (key) => {
    const reply = toAnalysisErrorReply(new AnalysisApiError(key, { detail: 'private' }));
    expect(reply).toEqual({ ok: false, translationKey: key });
    expect(parseAnalysisReply(reply, origin)).toEqual(reply);
  });

  it('maps unrecognized keys and cancellations to the existing generic reply', () => {
    for (const error of [api('arbitrary.key'), new DOMException('stop', 'AbortError')]) {
      expect(toAnalysisErrorReply(error)).toEqual({ ok: false, translationKey: 'errors.unexpected' });
    }
  });
});
