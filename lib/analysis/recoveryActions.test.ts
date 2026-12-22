import { describe, expect, it } from 'vitest';
import en from '../../i18n/locales/en.json';
import es from '../../i18n/locales/es.json';
import { AnalysisApiError } from '../api/analysisContract';
import { toAnalysisErrorReply } from '../api/errorClassification';
import { StorageDeadlineError } from '../storage/storageDeadline';
import { parseAnalysisReply } from './analysisReply';
import { planPopupRecovery, shouldStartAnalysis } from './recoveryActions';

const api = (key: string) => new AnalysisApiError(key);
const http = (status: number) => new AnalysisApiError('errors.http', { status });

const cases = [
  [api('errors.connection'), 'errors.connection', true],
  [api('errors.timeout'), 'errors.timeout', true],
  [api('errors.cooldown'), 'recovery.cooldown', true],
  [http(429), 'recovery.rateLimited', true],
  [http(503), 'recovery.modelUnavailable', true],
  [api('errors.modelUnavailable'), 'recovery.modelUnavailable', true],
  [http(500), 'recovery.server', true],
  [http(599), 'recovery.server', true],
  [http(401), 'recovery.authorization', false],
  [http(403), 'recovery.authorization', false],
  [http(400), 'recovery.httpClient', false],
  [http(408), 'recovery.httpClient', false],
  [http(422), 'recovery.httpClient', false],
  [http(302), 'errors.http', false],
  [api('errors.invalidUrl'), 'errors.invalidUrl', false],
  [api('errors.unsupportedUrl'), 'errors.unsupportedUrl', false],
  [api('errors.invalidResponse'), 'recovery.invalidResponse', false],
  [api('errors.invalidScore'), 'recovery.invalidResponse', false],
  [api('errors.unknownPrediction'), 'recovery.invalidResponse', false],
  [api('errors.unexpected'), 'errors.unexpected', false],
  [api('arbitrary.key'), 'errors.unexpected', false],
  [new StorageDeadlineError('timeout'), 'errors.unexpected', false],
  [new Error('private data'), 'errors.unexpected', false],
  [http(600), 'errors.unexpected', false],
] as const;

describe('RES-007 popup recovery policy', () => {
  it.each(cases)('plans %j as %s', (error, translationKey, retryable) => {
    const state = planPopupRecovery(error);
    expect(state).toMatchObject({ status: 'error', translationKey, retryable });
    const [section, key] = translationKey.split('.') as [string, string];
    for (const locale of [en, es]) {
      const messages = (locale as unknown as Record<string, Record<string, string>>)[section];
      expect(messages?.[key]).toBeTruthy();
      if (state.status === 'error') {
        expect(messages?.[key]?.includes('{{status}}')).toBe(
          state.interpolation?.status !== undefined,
        );
      }
    }
  });

  it('settles a genuine cancellation silently without classifying the page', () => {
    expect(planPopupRecovery(new DOMException('cancelled', 'AbortError'))).toEqual({
      status: 'idle',
    });
    expect(planPopupRecovery({ name: 'AbortError' })).toMatchObject({ status: 'error' });
  });

  it('drops raw causes, extra interpolation and non-numeric status values', () => {
    const error = new AnalysisApiError(
      'errors.http',
      { status: 403, detail: 'private' },
      { cause: new Error('private') },
    );
    expect(planPopupRecovery(error)).toEqual({
      status: 'error',
      translationKey: 'recovery.authorization',
      retryable: false,
      interpolation: { status: 403 },
    });
    expect(planPopupRecovery(new AnalysisApiError('errors.http', { status: '429' }))).toEqual({
      status: 'error',
      translationKey: 'errors.unexpected',
      retryable: false,
    });
  });

  it.each([401, 403, 429, 500, 503])('keeps HTTP %i guidance local to the popup', (status) => {
    const origin = 'https://example.test';
    const wire = toAnalysisErrorReply(http(status));
    expect(wire.translationKey).toBe('errors.http');
    const decoded = parseAnalysisReply(wire, origin);
    expect(decoded).toEqual(wire);
    if (!decoded || decoded.ok) throw new Error('Expected a valid error reply');
    expect(planPopupRecovery(new AnalysisApiError(decoded.translationKey, decoded.interpolation)))
      .toEqual(planPopupRecovery(http(status)));
    expect(parseAnalysisReply({ ok: false, translationKey: 'recovery.cooldown' }, origin))
      .toBeUndefined();
  });
});

describe('RES-007 repeated start protection', () => {
  const context = { tabId: 1, revision: 1 };

  it('allows a start without a pending analysis', () => {
    expect(shouldStartAnalysis(context, null)).toBe(true);
  });

  it('ignores a repeated start for the same live context', () => {
    const controller = new AbortController();
    expect(shouldStartAnalysis(context, { context, controller })).toBe(false);
    expect(controller.signal.aborted).toBe(false);
  });

  it('allows a new navigation even if the old request is still live', () => {
    const controller = new AbortController();
    expect(shouldStartAnalysis({ ...context, revision: 2 }, { context, controller })).toBe(true);
  });

  it('allows recovery when the old request has already been cancelled', () => {
    const controller = new AbortController();
    controller.abort();
    expect(shouldStartAnalysis(context, { context, controller })).toBe(true);
  });
});
