import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { API_BASE_URL } from './analysisContract';
import { createHealthClient, HEALTH_SUCCESS_TTL_MS } from './healthClient';

function signal() {
  return new AbortController().signal;
}

function response(version = '1.0') {
  return Response.json({ status: 'healthy', version });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const connected = { status: 'connected', version: '1.0' };
const disconnected = { status: 'disconnected' };

describe('popup health client', () => {
  it('does no work until a health check is requested', async () => {
    let calls = 0;
    createHealthClient(async () => {
      calls++;
      return response();
    });
    await Promise.resolve();
    assert.equal(calls, 0);
  });

  it('uses the existing local health endpoint and no-store GET', async () => {
    const client = createHealthClient(async (url, init) => {
      assert.equal(url, `${API_BASE_URL}/health`);
      assert.equal(init.method, 'GET');
      assert.equal(init.cache, 'no-store');
      assert.ok(init.signal instanceof AbortSignal);
      return response();
    });
    assert.deepEqual(await client.check(signal()), connected);
  });

  it('shares one HTTP request among simultaneous automatic and manual consumers', async () => {
    let calls = 0;
    const work = deferred<Response>();
    const client = createHealthClient(() => {
      calls++;
      return work.promise;
    });
    const checks = Array.from({ length: 8 }, (_, i) => client.check(signal(), i % 2 === 0));
    work.resolve(response());
    assert.deepEqual(
      await Promise.all(checks),
      Array.from({ length: 8 }, () => connected),
    );
    assert.equal(calls, 1);
  });

  it('reuses a successful response before expiry but not at the TTL boundary', async () => {
    let calls = 0;
    let now = 100;
    const client = createHealthClient(
      async () => response(String(++calls)),
      () => now,
    );
    assert.deepEqual(await client.check(signal()), { status: 'connected', version: '1' });
    now += HEALTH_SUCCESS_TTL_MS - 1;
    assert.deepEqual(await client.check(signal()), { status: 'connected', version: '1' });
    assert.equal(calls, 1);
    now++;
    assert.deepEqual(await client.check(signal()), { status: 'connected', version: '2' });
    assert.equal(calls, 2);
  });

  it('does not expose a mutable cached object', async () => {
    const client = createHealthClient(async () => response());
    const first = await client.check(signal());
    if (first.status === 'connected') first.version = 'changed';
    assert.deepEqual(await client.check(signal()), connected);
  });

  it('manual checking bypasses the completed cache immediately', async () => {
    let calls = 0;
    const client = createHealthClient(async () => response(String(++calls)));
    await client.check(signal());
    assert.deepEqual(await client.check(signal(), true), { status: 'connected', version: '2' });
    assert.equal(calls, 2);
  });

  it('never caches failures or falls back to stale success after a failed refresh', async () => {
    let calls = 0;
    const client = createHealthClient(async () => {
      calls++;
      if (calls === 2) throw new Error('offline');
      return response();
    });
    assert.deepEqual(await client.check(signal()), connected);
    assert.deepEqual(await client.check(signal(), true), disconnected);
    assert.deepEqual(await client.check(signal()), connected);
    assert.equal(calls, 3);
  });

  it('rejects non-success HTTP status, unhealthy and malformed bodies', async () => {
    const cases = [
      new Response('', { status: 503 }),
      Response.json({ status: 'unhealthy' }),
      Response.json(null),
      Response.json(['healthy']),
      new Response('invalid json'),
    ];
    let calls = 0;
    const client = createHealthClient(async () => {
      const next = cases[calls++];
      assert.ok(next);
      return next;
    });
    for (let i = 0; i < cases.length; i++) {
      assert.deepEqual(await client.check(signal()), disconnected);
    }
    assert.equal(calls, cases.length);
  });

  it('preserves healthy status without a string version', async () => {
    const client = createHealthClient(async () => Response.json({ status: 'healthy', version: 3 }));
    assert.deepEqual(await client.check(signal()), { status: 'connected', version: null });
  });

  it('cancels a single consumer without aborting the surviving one', async () => {
    const work = deferred<Response>();
    let network: AbortSignal | null | undefined;
    const client = createHealthClient((_, init) => {
      network = init.signal;
      return work.promise;
    });
    const controller = new AbortController();
    const cancelled = assert.rejects(client.check(controller.signal), { name: 'AbortError' });
    const survivor = client.check(signal());
    await Promise.resolve();
    assert.ok(network);
    controller.abort();
    await cancelled;
    assert.equal(network.aborted, false);
    work.resolve(response());
    assert.deepEqual(await survivor, connected);
  });

  it('aborts the last consumer and ignores its late response', async () => {
    const work = deferred<Response>();
    let network: AbortSignal | null | undefined;
    let calls = 0;
    const client = createHealthClient(async (_, init) => {
      if (++calls === 1) {
        network = init.signal;
        return work.promise;
      }
      return response('new');
    });
    const controller = new AbortController();
    const cancelled = assert.rejects(client.check(controller.signal), { name: 'AbortError' });
    await Promise.resolve();
    assert.ok(network);
    controller.abort();
    await cancelled;
    assert.equal(network.aborted, true);
    assert.deepEqual(await client.check(signal()), { status: 'connected', version: 'new' });
    work.resolve(response('obsolete'));
    // Let the obsolete fetch and JSON body settle before checking the cache.
    await new Promise<void>((done) => setTimeout(done, 0));
    assert.deepEqual(await client.check(signal()), { status: 'connected', version: 'new' });
    assert.equal(calls, 2);
  });

  it('does not start a request for pre-cancelled or synchronously cancelled consumers', async () => {
    let calls = 0;
    const client = createHealthClient(async () => {
      calls++;
      return response();
    });
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(client.check(controller.signal), { name: 'AbortError' });
    const next = new AbortController();
    const cancelled = assert.rejects(client.check(next.signal), { name: 'AbortError' });
    next.abort();
    await cancelled;
    assert.equal(calls, 0);
  });

  it('times out a non-cooperative HTTP request and permits recovery', async () => {
    let calls = 0;
    let network: AbortSignal | null | undefined;
    const work = deferred<Response>();
    const client = createHealthClient(
      async (_, init) => {
        if (++calls === 1) {
          network = init.signal;
          return work.promise;
        }
        return response();
      },
      undefined,
      20,
    );
    assert.deepEqual(await client.check(signal()), disconnected);
    assert.ok(network?.aborted);
    assert.deepEqual(await client.check(signal()), connected);
    work.resolve(response('late'));
    assert.equal(calls, 2);
  });

  it('times out while reading a stalled response body', async () => {
    const body = deferred<unknown>();
    let network: AbortSignal | null | undefined;
    const client = createHealthClient(
      async (_, init) => {
        network = init.signal;
        return { ok: true, json: () => body.promise } as Response;
      },
      undefined,
      20,
    );
    assert.deepEqual(await client.check(signal()), disconnected);
    assert.ok(network?.aborted);
    body.resolve({ status: 'healthy' });
  });

  it('isolates cached health data between independent document clients', async () => {
    let calls = 0;
    const request = async () => response(String(++calls));
    const first = createHealthClient(request);
    const second = createHealthClient(request);
    assert.deepEqual(await first.check(signal()), { status: 'connected', version: '1' });
    assert.deepEqual(await second.check(signal()), { status: 'connected', version: '2' });
    assert.equal(calls, 2);
  });
});
