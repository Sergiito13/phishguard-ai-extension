import assert from 'node:assert/strict';
import { afterEach, describe, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { AnalysisCache } from '../analysis/analysisCache';
import { AnalysisCoordinator } from '../analysis/analysisCoordinator';
import { AnalysisApiError } from '../api/analysisContract';
import { StorageDeadlineError } from '../storage/storageDeadline';
import { logAnalysisFailure, logDiagnostic, type DiagnosticEvent } from './privacyLogger';

type Level = 'debug' | 'warn';
type Call = { level: Level; args: unknown[] };

const secret = 'https://fixture-user:fixture-password@example.test/path?token=fixture-secret#fragment';
const origin = 'https://diagnostics-fixture.example.test';
const result: AnalysisResponse = {
  url: origin + '/',
  prediction: 'not_flagged',
  phishing_score: 0.1,
  threshold: 0.5,
  calibrated: false,
  model_version: 'fixture-v1',
  features_analyzed: 1,
};

function capture(): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('console', {
    ...console,
    debug: (...args: unknown[]) => { calls.push({ level: 'debug', args }); },
    warn: (...args: unknown[]) => { calls.push({ level: 'warn', args }); },
  });
  return calls;
}

const expected = (level: Level, message: string): Call => ({
  level, args: ['[PhishGuard] ' + message],
});
const failure = (kind: string) => expected('warn', 'background.analysis-failed (' + kind + ')');
const runtimeLog = logDiagnostic as unknown as (...args: unknown[]) => void;

afterEach(() => { vi.unstubAllGlobals(); });

describe('PRIV-006 fixed diagnostics', () => {
  it('emits every supported code at its intended level as exactly one string', () => {
    const calls = capture();
    const events: readonly (readonly [Level, DiagnosticEvent])[] = [
      ['debug', 'background.badge-update-failed'],
      ['debug', 'background.warning-unavailable'],
      ['warn', 'background.notification-failed'],
      ['warn', 'background.analysis-failed'],
      ['debug', 'background.tab-inspection-failed'],
      ['debug', 'background.tab-read-failed'],
      ['warn', 'preferences.permission-repair-failed'],
      ['warn', 'history.write-failed'],
      ['warn', 'history.consent-read-failed'],
      ['warn', 'preferences.language-sync-failed'],
    ];
    for (const [, event] of events) logDiagnostic(event);
    assert.deepEqual(calls, events.map(([level, event]) => expected(level, event)));
  });

  it('rejects unknown event strings rather than printing them', () => {
    const calls = capture();
    for (const event of [secret, 'history.write-failed ' + secret, '', 'not-a-diagnostic']) runtimeLog(event);
    assert.deepEqual(calls, []);
  });

  it('rejects inherited object keys', () => {
    const calls = capture();
    for (const event of ['__proto__', 'constructor', 'hasOwnProperty', 'toString']) runtimeLog(event);
    assert.deepEqual(calls, []);
  });

  it('does not coerce non-string event arguments', () => {
    const calls = capture();
    let coercions = 0;
    const value = { toString() { coercions++; return 'history.write-failed'; } };
    for (const event of [undefined, null, value, 0, true, Symbol(secret)]) runtimeLog(event);
    assert.equal(coercions, 0);
    assert.deepEqual(calls, []);
  });

  it('ignores extra runtime arguments including errors and URLs', () => {
    const calls = capture();
    runtimeLog('history.write-failed', secret, new Error(secret), { url: secret });
    assert.deepEqual(calls, [expected('warn', 'history.write-failed')]);
  });

  it('keeps logging failures from breaking the calling operation', () => {
    vi.stubGlobal('console', {
      ...console,
      debug: () => { throw new Error(secret); },
      warn: () => { throw new Error(secret); },
    });
    assert.doesNotThrow(() => logDiagnostic('background.badge-update-failed'));
    assert.doesNotThrow(() => logDiagnostic('history.write-failed'));
    assert.doesNotThrow(() => logAnalysisFailure(new Error(secret)));
  });
});

describe('PRIV-006 safe analysis failure categories', () => {
  it('retains the established connection, timeout, cooldown and model categories', () => {
    const calls = capture();
    const cases = [
      ['errors.connection', 'connection'],
      ['errors.timeout', 'timeout'],
      ['errors.cooldown', 'cooldown'],
      ['errors.modelUnavailable', 'model_unavailable'],
    ] as const;
    for (const [key] of cases) logAnalysisFailure(new AnalysisApiError(key));
    assert.deepEqual(calls, cases.map(([, kind]) => failure(kind)));
  });

  it('retains HTTP categories without exposing interpolation or response details', () => {
    const calls = capture();
    const cases = [[429, 'rate_limited'], [503, 'model_unavailable'], [500, 'server'],
      [401, 'authorization'], [404, 'http_client'], [302, 'http_other']] as const;
    for (const [status] of cases) logAnalysisFailure(new AnalysisApiError('errors.http', { status, url: secret }));
    assert.deepEqual(calls, cases.map(([, kind]) => failure(kind)));
  });

  it('classifies invalid URLs and invalid responses without printing their values', () => {
    const calls = capture();
    const cases = [
      ['errors.invalidUrl', 'invalid_url'],
      ['errors.unsupportedUrl', 'unsupported_url'],
      ['errors.invalidResponse', 'invalid_response'],
      ['errors.unknownPrediction', 'invalid_response'],
      ['errors.invalidScore', 'invalid_response'],
    ] as const;
    for (const [key] of cases) logAnalysisFailure(new AnalysisApiError(key, { value: secret }));
    assert.deepEqual(calls, cases.map(([, kind]) => failure(kind)));
  });

  it('does not emit arbitrary translation keys or invalid HTTP status values', () => {
    const calls = capture();
    logAnalysisFailure(new AnalysisApiError(secret));
    logAnalysisFailure(new AnalysisApiError('errors.http', { status: secret }));
    assert.deepEqual(calls, [failure('unknown'), failure('unknown')]);
  });

  it('never sends ordinary error messages, stacks, causes or thrown strings to console', () => {
    const calls = capture();
    const err = new Error(secret, { cause: { authorization: secret } });
    err.stack = secret;
    logAnalysisFailure(err);
    logAnalysisFailure(secret);
    logAnalysisFailure({ message: secret, stack: secret, cause: secret });
    assert.deepEqual(calls, [failure('unknown'), failure('unknown'), failure('unknown')]);
  });

  it('preserves cancellation and storage categories without raw exceptions', () => {
    const calls = capture();
    logAnalysisFailure(new DOMException(secret, 'AbortError'));
    logAnalysisFailure(new StorageDeadlineError('timeout'));
    assert.deepEqual(calls, [failure('cancelled'), failure('storage')]);
  });

  it('does not read or serialize diagnostic properties of arbitrary objects', () => {
    const calls = capture();
    let reads = 0;
    const error = {
      get message() { reads++; return secret; },
      get stack() { reads++; return secret; },
      get cause() { reads++; return secret; },
      toJSON() { reads++; return secret; },
    };
    logAnalysisFailure(error);
    assert.equal(reads, 0);
    assert.deepEqual(calls, [failure('unknown')]);
  });

  it('falls back to unknown if classification encounters a throwing object', () => {
    const calls = capture();
    const error = new Proxy({}, { getPrototypeOf() { throw new Error(secret); } });
    logAnalysisFailure(error);
    assert.deepEqual(calls, [failure('unknown')]);
  });
});

describe('PRIV-006 real coordinator history error paths (synthetic storage)', () => {
  it('keeps analysis available after consent read fails without logging the exception', async () => {
    const calls = capture();
    let records = 0;
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), async () => result, {
      begin: async () => { throw new Error(secret); },
      record: async () => { records++; },
    });
    assert.equal((await coordinator.analyze(origin)).source, 'network');
    assert.equal(records, 0);
    assert.deepEqual(calls, [expected('warn', 'history.consent-read-failed')]);
  });

  it('keeps successful classification and cached response after history write fails', async () => {
    const calls = capture();
    let records = 0;
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), async () => result, {
      begin: async () => 1,
      record: async () => { records++; throw new Error(secret); },
    });
    assert.deepEqual((await coordinator.analyze(origin)).result, result);
    assert.equal((await coordinator.analyze(origin)).source, 'cache');
    assert.equal(records, 1);
    assert.deepEqual(calls, [expected('warn', 'history.write-failed')]);
  });

  it('one shared flight emits at most one fixed history failure diagnostic', async () => {
    const calls = capture();
    let attempts = 0;
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), async () => result, {
      begin: async () => 1,
      record: async () => { attempts++; throw new Error(secret); },
    });
    const [a, b] = await Promise.all([coordinator.analyze(origin), coordinator.analyze(origin)]);
    assert.deepEqual([a.source, b.source], ['network', 'shared']);
    assert.equal(attempts, 1);
    assert.deepEqual(calls, [expected('warn', 'history.write-failed')]);
  });

  it('does not log ordinary success or create a history diagnostic without a recorder', async () => {
    const calls = capture();
    const regular = new AnalysisCoordinator(new AnalysisCache(), async () => result, {
      begin: async () => 1,
      record: async () => undefined,
    });
    const isolated = new AnalysisCoordinator(new AnalysisCache(), async () => result);
    assert.equal((await regular.analyze(origin)).source, 'network');
    assert.equal((await isolated.analyze(origin)).source, 'network');
    assert.deepEqual(calls, []);
  });
});
