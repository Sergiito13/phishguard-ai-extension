import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'vitest';
import { createAnalysisClient, FAILURE_COOLDOWN_MS } from './analysis';

const url = 'https://example.com/';
const originalFetch = globalThis.fetch;
const originalDateNow = Date.now;
const wallTime = Date.UTC(2026, 0, 1);
const valid = () =>
  new Response(
    JSON.stringify({
      url,
      prediction: 'not_flagged',
      phishing_score: 0.1,
      threshold: 0.5,
      calibrated: false,
      model_version: 'fixture',
      features_analyzed: 20,
    }),
  );

function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function setup() {
  let now = 100;
  let calls = 0;
  const responses: (() => Promise<Response>)[] = [];
  globalThis.fetch = async () => {
    calls++;
    const response = responses.shift();
    assert.ok(response, 'Unexpected network request');
    return response();
  };
  return {
    client: createAnalysisClient(
      () => now,
      () => wallTime,
    ),
    advance: (ms: number) => {
      now += ms;
    },
    add: (response: Response | Promise<Response>) => {
      responses.push(async () => response);
    },
    calls: () => calls,
  };
}

function error(status: number, header?: string) {
  return new Response(null, {
    status,
    headers: header === undefined ? undefined : { 'Retry-After': header },
  });
}

async function rejectKey(pending: Promise<unknown>, translationKey: string) {
  await assert.rejects(pending, { translationKey });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  Date.now = originalDateNow;
});

describe('circuit breaker recovery', () => {
  const cases: [string, number, string | undefined, number][] = [
    ['429 delay-seconds', 429, '60', 60_000],
    ['503 delay-seconds', 503, '45', 45_000],
    ['HTTP date', 503, new Date(wallTime + 90_000).toUTCString(), 90_000],
    ['missing header', 429, undefined, FAILURE_COOLDOWN_MS],
    ['malformed header', 503, 'invalid', FAILURE_COOLDOWN_MS],
    ['short delay', 429, '1', FAILURE_COOLDOWN_MS],
    ['past HTTP date', 503, new Date(wallTime - 1000).toUTCString(), FAILURE_COOLDOWN_MS],
    ['excessive delay', 429, '9999999999999999999999999999999999999', 300_000],
    ['fractional delay', 429, '30.5', FAILURE_COOLDOWN_MS],
  ];
  for (const [name, status, header, delay] of cases) {
    it(`enforces bounded cooldown for ${name}`, async () => {
      const test = setup();
      test.add(error(status, header));
      await rejectKey(test.client(url), status === 503 ? 'errors.modelUnavailable' : 'errors.http');
      test.advance(delay - 1);
      await rejectKey(test.client(url), 'errors.cooldown');
      assert.equal(test.calls(), 1);
      test.advance(1);
      test.add(valid());
      await test.client(url);
      test.add(valid());
      await test.client(url);
      assert.equal(test.calls(), 3);
    });
  }

  it('does not shorten a cooldown when the wall clock jumps forward', async () => {
    let wall = wallTime;
    let calls = 0;
    Date.now = () => wall;
    globalThis.fetch = async () => {
      calls++;
      return error(503);
    };
    const client = createAnalysisClient();
    await rejectKey(client(url), 'errors.modelUnavailable');
    wall += 86_400_000;
    await rejectKey(client(url), 'errors.cooldown');
    assert.equal(calls, 1);
  });

  it('does not use Retry-After on HTTP 500 or change its three-failure threshold', async () => {
    const test = setup();
    for (let i = 0; i < 3; i++) {
      test.add(error(500, '300'));
      await rejectKey(test.client(url), 'errors.http');
    }
    await rejectKey(test.client(url), 'errors.cooldown');
    test.advance(FAILURE_COOLDOWN_MS);
    test.add(valid());
    await test.client(url);
    assert.equal(test.calls(), 4);
  });

  it('ignores a stale successful request when a newer failure opens the circuit', async () => {
    const test = setup();
    const slow = deferred();
    test.add(slow.promise);
    const pending = test.client(url);
    test.add(error(503, '60'));
    await rejectKey(test.client(url), 'errors.modelUnavailable');
    slow.resolve(valid());
    await pending;
    test.advance(FAILURE_COOLDOWN_MS);
    await rejectKey(test.client(url), 'errors.cooldown');
    assert.equal(test.calls(), 2);
  });

  it('ignores stale failures after a newer probe recovers the circuit', async () => {
    const test = setup();
    const slow = deferred();
    test.add(slow.promise);
    const pending = rejectKey(test.client(url), 'errors.http');
    test.add(error(503));
    await rejectKey(test.client(url), 'errors.modelUnavailable');
    test.advance(FAILURE_COOLDOWN_MS);
    test.add(valid());
    await test.client(url);
    slow.resolve(error(429, '300'));
    await pending;
    test.add(valid());
    await test.client(url);
    assert.equal(test.calls(), 4);
  });

  it('releases a cancelled probe without allowing its late response to change recovery', async () => {
    const test = setup();
    test.add(error(503));
    await rejectKey(test.client(url), 'errors.modelUnavailable');
    test.advance(FAILURE_COOLDOWN_MS);
    const slow = deferred();
    test.add(slow.promise);
    const controller = new AbortController();
    const pending = assert.rejects(test.client(url, controller.signal), { name: 'AbortError' });
    await rejectKey(test.client(url), 'errors.cooldown');
    controller.abort();
    await pending;
    test.add(valid());
    await test.client(url);
    slow.resolve(error(429, '300'));
    await Promise.resolve();
    await Promise.resolve();
    test.add(valid());
    await test.client(url);
    assert.equal(test.calls(), 4);
  });

  it('uses the new Retry-After when the recovery probe fails', async () => {
    const test = setup();
    test.add(error(503));
    await rejectKey(test.client(url), 'errors.modelUnavailable');
    test.advance(FAILURE_COOLDOWN_MS);
    test.add(error(429, '90'));
    await rejectKey(test.client(url), 'errors.http');
    test.advance(89_999);
    await rejectKey(test.client(url), 'errors.cooldown');
    test.advance(1);
    test.add(valid());
    await test.client(url);
    assert.equal(test.calls(), 3);
  });

  it('does not reopen the circuit after an invalid recovery response', async () => {
    const test = setup();
    test.add(error(503));
    await rejectKey(test.client(url), 'errors.modelUnavailable');
    test.advance(FAILURE_COOLDOWN_MS);
    test.add(new Response('not JSON'));
    await rejectKey(test.client(url), 'errors.invalidResponse');
    await rejectKey(test.client(url), 'errors.cooldown');
    test.advance(FAILURE_COOLDOWN_MS);
    test.add(valid());
    await test.client(url);
    assert.equal(test.calls(), 3);
  });
});
