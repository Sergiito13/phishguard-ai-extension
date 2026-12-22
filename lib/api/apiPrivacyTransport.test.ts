import assert from 'node:assert/strict';
import { afterEach, describe, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { ANALYSIS_TIMEOUT_MS, FAILURE_COOLDOWN_MS, createAnalysisClient } from './analysis';
import { API_BASE_URL, AnalysisApiError } from './analysisContract';
import { toAnalysisErrorReply } from './errorClassification';
import { createHealthClient } from './healthClient';

const origin = 'https://alpha.example.test';
const raw = 'https://fixture-user:fixture-pass@alpha.example.test/fixture-path?fixture-query=fixture-value#fixture-fragment';
const markers = ['fixture-user', 'fixture-pass', 'fixture-path', 'fixture-query', 'fixture-value', 'fixture-fragment'];
const valid = (url = origin + '/'): AnalysisResponse => ({
  url, prediction: 'not_flagged', phishing_score: 0.1, threshold: 0.5,
  calibrated: false, model_version: 'fixture-v1', features_analyzed: 1,
});

const privacy = { credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' };
const signal = () => new AbortController().signal;
const healthResponse = () => Response.json({ status: 'healthy', version: 'fixture-v1' });

function assertPolicy(init: RequestInit) {
  assert.deepEqual({
    credentials: init.credentials, cache: init.cache,
    redirect: init.redirect, referrerPolicy: init.referrerPolicy,
  }, privacy);
  assert.ok(init.signal instanceof AbortSignal);
}

function noMarkers(value: unknown) {
  const serialized = JSON.stringify(value);
  assert.ok(typeof serialized === 'string');
  for (const marker of markers) assert.equal(serialized.includes(marker), false);
}

function code(key: string) {
  return (error: unknown) => {
    assert.ok(error instanceof AnalysisApiError);
    assert.equal(error.translationKey, key);
    assert.equal(Object.hasOwn(error, 'cause'), false);
    noMarkers(toAnalysisErrorReply(error));
    return true;
  };
}

function redirected(response: Response) {
  Object.defineProperty(response, 'redirected', { value: true });
  return response;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('PRIV-003 local analysis transport (fully mocked)', () => {
  it('uses the fixed local endpoint and all four privacy options', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls++;
      assert.equal(url, API_BASE_URL + '/analyze');
      assert.equal(init.method, 'POST');
      assertPolicy(init);
      assert.deepEqual(init.headers, { 'Content-Type': 'application/json' });
      assert.equal(init.body, JSON.stringify({ url: origin + '/' }));
      noMarkers(init.body);
      return Response.json(valid());
    });
    assert.deepEqual(await createAnalysisClient()(raw), valid());
    assert.equal(calls, 1);
  });

  it('retains the scheme and nondefault port, not paths or credentials', async () => {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      assert.equal(url, API_BASE_URL + '/analyze');
      assert.equal(init.body, JSON.stringify({ url: 'http://alpha.example.test:8080/' }));
      assertPolicy(init);
      return Response.json(valid('http://alpha.example.test:8080/'));
    });
    assert.equal((await createAnalysisClient()('http://fixture-user:fixture-pass@alpha.example.test:8080/fixture-path?fixture-query=fixture-value#fixture-fragment')).url,
      'http://alpha.example.test:8080/');
  });

  it('does not contact the supplied website or use it as the endpoint', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      seen.push(url);
      return Response.json(valid());
    });
    await createAnalysisClient()(origin + '/api/v1/analyze');
    assert.deepEqual(seen, [API_BASE_URL + '/analyze']);
  });

  it('reconstructs the exact response schema and strips server-returned URL details', async () => {
    vi.stubGlobal('fetch', async () => Response.json({
      ...valid(raw), extra: 'fixture-value', nested: { path: 'fixture-path' },
    }));
    const result = await createAnalysisClient()(raw);
    assert.deepEqual(result, valid());
    noMarkers(result);
  });

  it('rejects a response claiming a different origin', async () => {
    vi.stubGlobal('fetch', async () => Response.json(valid('https://beta.example.test/')));
    await assert.rejects(() => createAnalysisClient()(raw), code('errors.invalidResponse'));
  });

  it('rejects malformed or unsupported input before contacting the transport', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => { calls++; return Response.json(valid()); });
    const analyze = createAnalysisClient();
    await assert.rejects(() => analyze('not a URL'), code('errors.invalidUrl'));
    await assert.rejects(() => analyze('file:///fixture-path'), code('errors.unsupportedUrl'));
    assert.equal(calls, 0);
  });

  it('never sends an already cancelled request', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => { calls++; return Response.json(valid()); });
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(createAnalysisClient()(raw, controller.signal), { name: 'AbortError' });
    assert.equal(calls, 0);
  });

  it('drops raw network exception causes, including URL-like details', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError(raw); });
    await assert.rejects(() => createAnalysisClient()(raw), (error: unknown) => {
      assert.ok(code('errors.connection')(error));
      assert.ok(error instanceof AnalysisApiError);
      assert.equal(error.message, 'errors.connection');
      assert.equal(error.cause, undefined);
      return true;
    });
  });

  it('does not follow a simulated fetch redirect failure or retry automatically', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      calls++;
      assert.equal(init.redirect, 'error');
      throw new TypeError('simulated redirect rejection ' + raw);
    });
    await assert.rejects(() => createAnalysisClient()(raw), code('errors.connection'));
    assert.equal(calls, 1);
  });

  it('rejects a raw 307 response from a substitute transport without following Location', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      calls++;
      assert.equal(url, API_BASE_URL + '/analyze');
      return new Response(null, { status: 307, headers: { Location: 'https://beta.example.test/' } });
    });
    await assert.rejects(() => createAnalysisClient()(raw), code('errors.http'));
    assert.equal(calls, 1);
  });

  it('rejects a redirected success before parsing its body', async () => {
    const response = redirected(Response.json(valid()));
    let reads = 0;
    Object.defineProperty(response, 'json', { value: async () => { reads++; return valid(); } });
    vi.stubGlobal('fetch', async () => response);
    await assert.rejects(() => createAnalysisClient()(raw), code('errors.invalidResponse'));
    assert.equal(reads, 0);
  });

  it('does not read or forward an error response body', async () => {
    const response = new Response(raw, { status: 403 });
    vi.stubGlobal('fetch', async () => response);
    await assert.rejects(() => createAnalysisClient()(raw), (error: unknown) => {
      assert.ok(code('errors.http')(error));
      assert.deepEqual(toAnalysisErrorReply(error), { ok: false, translationKey: 'errors.http', interpolation: { status: 403 } });
      return true;
    });
    assert.equal(response.bodyUsed, false);
  });

  it('does not retain an invalid JSON error message', async () => {
    vi.stubGlobal('fetch', async () => new Response(raw, { status: 200 }));
    await assert.rejects(() => createAnalysisClient()(raw), code('errors.invalidResponse'));
  });

  it('preserves bounded circuit recovery for privacy-policy transport failures', async () => {
    let now = 0;
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      if (++calls < 4) throw new TypeError(raw);
      return Response.json(valid());
    });
    const client = createAnalysisClient(() => now);
    for (let i = 0; i < 3; i++) await assert.rejects(() => client(raw), code('errors.connection'));
    await assert.rejects(() => client(raw), code('errors.cooldown'));
    assert.equal(calls, 3);
    now += FAILURE_COOLDOWN_MS;
    assert.deepEqual(await client(raw), valid());
    assert.equal(calls, 4);
    assert.equal(ANALYSIS_TIMEOUT_MS, 15_000);
  });
});

describe('PRIV-003 local health transport (fully mocked)', () => {
  it('uses bodyless GET with the same four privacy options', async () => {
    let calls = 0;
    const client = createHealthClient(async (url, init) => {
      calls++;
      assert.equal(url, API_BASE_URL + '/health');
      assert.equal(init.method, 'GET');
      assertPolicy(init);
      assert.equal(init.body, undefined);
      assert.equal(init.headers, undefined);
      return healthResponse();
    });
    assert.deepEqual(await client.check(signal()), { status: 'connected', version: 'fixture-v1' });
    assert.equal(calls, 1);
  });

  it('keeps only the health status and string version (no arbitrary fields)', async () => {
    const client = createHealthClient(async () => Response.json({
      status: 'healthy', version: 'fixture-v1', extra: raw,
    }));
    const result = await client.check(signal());
    assert.deepEqual(result, { status: 'connected', version: 'fixture-v1' });
    noMarkers(result);
  });

  it('treats a simulated redirect failure as disconnected without retrying', async () => {
    let calls = 0;
    const client = createHealthClient(async (_, init) => {
      calls++;
      assert.equal(init.redirect, 'error');
      throw new TypeError(raw);
    });
    assert.deepEqual(await client.check(signal()), { status: 'disconnected' });
    assert.equal(calls, 1);
  });

  it('rejects a raw redirect response without following Location', async () => {
    let calls = 0;
    const client = createHealthClient(async () => {
      calls++;
      return new Response(null, { status: 302, headers: { Location: 'https://beta.example.test/' } });
    });
    assert.deepEqual(await client.check(signal()), { status: 'disconnected' });
    assert.equal(calls, 1);
  });

  it('rejects a substituted redirected health success before parsing', async () => {
    const response = redirected(healthResponse());
    const client = createHealthClient(async () => response);
    assert.deepEqual(await client.check(signal()), { status: 'disconnected' });
    assert.equal(response.bodyUsed, false);
  });

  it('does not reuse a pre-failure health cache after forced refresh is rejected', async () => {
    let calls = 0;
    const client = createHealthClient(async () => {
      if (++calls === 1) return healthResponse();
      if (calls === 2) throw new TypeError(raw);
      return healthResponse();
    });
    assert.deepEqual(await client.check(signal()), { status: 'connected', version: 'fixture-v1' });
    assert.deepEqual(await client.check(signal(), true), { status: 'disconnected' });
    assert.deepEqual(await client.check(signal()), { status: 'connected', version: 'fixture-v1' });
    assert.equal(calls, 3);
  });
});
