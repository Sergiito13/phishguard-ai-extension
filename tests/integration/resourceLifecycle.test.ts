import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { describe, it } from 'vitest';
import { AnalysisCache } from '../../lib/analysis/analysisCache';
import { AnalysisCoordinator } from '../../lib/analysis/analysisCoordinator';
import { makeAnalysisMessage, type AnalysisReply } from '../../lib/analysis/analysisMessages';
import {
  requestOverPort,
  serveAnalysisPort,
  type AnalysisPort,
} from '../../lib/analysis/analysisPort';
import type { AnalysisResponse } from '../../types/analysis';

const url = 'https://example.com/';
const other = 'https://other.example/';
const message = makeAnalysisMessage(url)!;
function result(target = url): AnalysisResponse {
  return {
    url: target,
    prediction: 'not_flagged',
    phishing_score: 0.1,
    threshold: 0.5,
    calibrated: false,
    model_version: 'test',
    features_analyzed: 20,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function nextTurn() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}
function event<T extends unknown[]>() {
  const listeners = new Set<(...args: T) => void>();
  return {
    addListener: (listener: (...args: T) => void) => {
      listeners.add(listener);
    },
    removeListener: (listener: (...args: T) => void) => {
      listeners.delete(listener);
    },
    emit: (...args: T) => {
      for (const listener of [...listeners]) listener(...args);
    },
    get size() {
      return listeners.size;
    },
  };
}
function pair() {
  const a = { onMessage: event<[unknown]>(), onDisconnect: event<[]>() };
  const b = { onMessage: event<[unknown]>(), onDisconnect: event<[]>() };
  let closed = false;
  const disconnect = () => {
    if (closed) return;
    closed = true;
    a.onDisconnect.emit();
    b.onDisconnect.emit();
  };
  const client = {
    ...a,
    disconnect,
    postMessage: (value: unknown) => {
      if (closed) throw new Error('closed');
      b.onMessage.emit(value);
    },
  };
  const server = {
    ...b,
    disconnect,
    postMessage: (value: unknown) => {
      if (closed) throw new Error('closed');
      a.onMessage.emit(value);
    },
  };
  return { client, server } satisfies { client: AnalysisPort; server: AnalysisPort };
}
const reply: AnalysisReply = { ok: false, translationKey: 'errors.modelUnavailable' };

function assertReleased(port: ReturnType<typeof pair>['server']) {
  assert.equal(port.onMessage.size, 0);
  assert.equal(port.onDisconnect.size, 0);
}

describe('shared analysis resource lifecycle', () => {
  it('detaches 1000 cancelled consumers while one network request remains pending', async () => {
    const work = deferred<AnalysisResponse>();
    const started = deferred<AbortSignal>();
    let calls = 0;
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), (_, signal) => {
      calls++;
      started.resolve(signal);
      return work.promise;
    });
    const survivor = coordinator.analyze(url);
    const networkSignal = await started.promise;
    for (let i = 0; i < 1000; i++) {
      const controller = new AbortController();
      const pending = coordinator.analyze(url, { signal: controller.signal });
      assert.equal(coordinator.pendingConsumerCount, 2);
      const cancelled = assert.rejects(pending, { name: 'AbortError' });
      controller.abort();
      await cancelled;
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
      assert.equal(coordinator.pendingConsumerCount, 1);
    }
    assert.equal(coordinator.pendingCount, 1);
    assert.equal(networkSignal.aborted, false);
    assert.equal(getEventListeners(networkSignal, 'abort').length, 0);
    assert.equal(calls, 1);
    work.resolve(result());
    assert.equal((await survivor).source, 'network');
    assert.equal(coordinator.pendingCount, 0);
    assert.equal(coordinator.pendingConsumerCount, 0);
  });

  it('delivers independent result copies and releases all listeners for 32 active consumers', async () => {
    const work = deferred<AnalysisResponse>();
    const started = deferred<AbortSignal>();
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), (_, signal) => {
      started.resolve(signal);
      return work.promise;
    });
    const controllers = Array.from({ length: 32 }, () => new AbortController());
    const pending = controllers.map(({ signal }) => coordinator.analyze(url, { signal }));
    const networkSignal = await started.promise;
    assert.equal(coordinator.pendingConsumerCount, 32);
    assert.equal(getEventListeners(networkSignal, 'abort').length, 0);
    work.resolve(result());
    const replies = await Promise.all(pending);
    assert.equal(replies.filter(({ source }) => source === 'network').length, 1);
    assert.equal(replies.filter(({ source }) => source === 'shared').length, 31);
    assert.equal(new Set(replies.map((value) => value.result)).size, 32);
    for (const controller of controllers) {
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    }
    assert.equal(coordinator.pendingConsumerCount, 0);
    assert.equal(coordinator.pendingCount, 0);
  });

  it('releases all consumers on network rejection and permits retry', async () => {
    const work = deferred<AnalysisResponse>();
    let calls = 0;
    const cache = new AnalysisCache();
    const coordinator = new AnalysisCoordinator(cache, () => {
      calls++;
      return calls === 1 ? work.promise : Promise.resolve(result());
    });
    const controllers = Array.from({ length: 4 }, () => new AbortController());
    const pending = controllers.map(({ signal }) => coordinator.analyze(url, { signal }));
    const checks = pending.map((value) => assert.rejects(value, /offline/));
    work.reject(new Error('offline'));
    await Promise.all(checks);
    assert.equal(cache.size, 0);
    assert.equal(coordinator.pendingConsumerCount, 0);
    assert.equal(coordinator.pendingCount, 0);
    for (const controller of controllers) {
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    }
    assert.equal((await coordinator.analyze(url)).source, 'network');
    assert.equal(calls, 2);
  });

  it('cancels the last consumer and ignores a late result without resurrecting cache', async () => {
    const work = deferred<AnalysisResponse>();
    const started = deferred<AbortSignal>();
    const cache = new AnalysisCache();
    const coordinator = new AnalysisCoordinator(cache, (_, signal) => {
      started.resolve(signal);
      return work.promise;
    });
    const controller = new AbortController();
    const pending = coordinator.analyze(url, { signal: controller.signal });
    const networkSignal = await started.promise;
    const cancelled = assert.rejects(pending, { name: 'AbortError' });
    controller.abort();
    await cancelled;
    assert.equal(networkSignal.aborted, true);
    assert.equal(coordinator.pendingConsumerCount, 0);
    assert.equal(coordinator.pendingCount, 0);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    work.resolve(result());
    await nextTurn();
    assert.equal(cache.size, 0);
  });

  it('invalidates an old flight without removing a replacement flight for the same origin', async () => {
    const old = deferred<AnalysisResponse>();
    const fresh = deferred<AnalysisResponse>();
    let calls = 0;
    const cache = new AnalysisCache();
    const coordinator = new AnalysisCoordinator(cache, () =>
      ++calls === 1 ? old.promise : fresh.promise,
    );
    const first = new AbortController();
    const pending = coordinator.analyze(url, { signal: first.signal });
    await Promise.resolve();
    const cancelled = assert.rejects(pending, { name: 'AbortError' });
    coordinator.invalidate(url);
    await cancelled;
    assert.equal(getEventListeners(first.signal, 'abort').length, 0);
    const replacement = coordinator.analyze(url);
    old.resolve(result());
    await nextTurn();
    assert.equal(coordinator.pendingCount, 1);
    assert.equal(coordinator.pendingConsumerCount, 1);
    assert.equal(cache.size, 0);
    fresh.resolve({ ...result(), phishing_score: 0.8 });
    assert.equal((await replacement).result.phishing_score, 0.8);
    assert.equal(cache.get(url)?.phishing_score, 0.8);
  });

  it('clears multiple origins and consumes late network rejections', async () => {
    const work = [deferred<AnalysisResponse>(), deferred<AnalysisResponse>()];
    const cache = new AnalysisCache();
    const signals: AbortSignal[] = [];
    const coordinator = new AnalysisCoordinator(cache, (target, signal) => {
      signals.push(signal);
      return work[target === url ? 0 : 1]!.promise;
    });
    const controllers = Array.from({ length: 4 }, () => new AbortController());
    const pending = controllers.map(({ signal }, index) =>
      coordinator.analyze(index < 2 ? url : other, { signal }),
    );
    const checks = pending.map((value) => assert.rejects(value, { name: 'AbortError' }));
    await Promise.resolve();
    assert.equal(coordinator.pendingCount, 2);
    assert.equal(coordinator.pendingConsumerCount, 4);
    coordinator.clear();
    await Promise.all(checks);
    assert.equal(signals.length, 2);
    assert.ok(signals.every((signal) => signal.aborted));
    for (const controller of controllers) {
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    }
    for (const pendingWork of work) pendingWork.reject(new Error('late failure'));
    await nextTurn();
    assert.equal(coordinator.pendingCount, 0);
    assert.equal(coordinator.pendingConsumerCount, 0);
    assert.equal(cache.size, 0);
  });
});

describe('dedicated port resource lifecycle', () => {
  it('releases client and server listeners after 100 request and close cycles', async () => {
    const coordinator = new AnalysisCoordinator(new AnalysisCache(), async () => result());
    for (let i = 0; i < 100; i++) {
      const { client, server } = pair();
      const controller = new AbortController();
      serveAnalysisPort(server, async (_, signal) => {
        const { result, source } = await coordinator.analyze(url, { signal, forceRefresh: true });
        return { ok: true, result, source };
      });
      const value = await requestOverPort(client, message, controller.signal);
      assert.equal(value.ok, true);
      assertReleased(client);
      assertReleased(server);
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
      assert.equal(coordinator.pendingCount, 0);
      assert.equal(coordinator.pendingConsumerCount, 0);
    }
  });

  it('removes server listeners after replying even when the client stays connected', async () => {
    const { client, server } = pair();
    const sent = deferred<unknown>();
    client.onMessage.addListener(sent.resolve);
    let calls = 0;
    serveAnalysisPort(server, async () => {
      calls++;
      return reply;
    });
    client.postMessage(message);
    assert.equal(server.onMessage.size, 0);
    assert.equal(server.onDisconnect.size, 1);
    client.postMessage(message);
    assert.deepEqual(await sent.promise, reply);
    assert.equal(calls, 1);
    assertReleased(server);
    client.disconnect();
  });

  it('does not start analysis if disconnected before the scheduled handler runs', async () => {
    const { client, server } = pair();
    let calls = 0;
    serveAnalysisPort(server, async () => {
      calls++;
      return reply;
    });
    client.postMessage(message);
    client.disconnect();
    await nextTurn();
    assert.equal(calls, 0);
    assertReleased(server);
  });

  it('cancels pending work on disconnect and suppresses a late response', async () => {
    const { client, server } = pair();
    const work = deferred<AnalysisReply>();
    const started = deferred<AbortSignal>();
    let sends = 0;
    client.onMessage.addListener(() => sends++);
    serveAnalysisPort(server, (_, signal) => {
      started.resolve(signal);
      return work.promise;
    });
    client.postMessage(message);
    const signal = await started.promise;
    client.disconnect();
    assert.equal(signal.aborted, true);
    assertReleased(server);
    work.resolve(reply);
    await nextTurn();
    assert.equal(sends, 0);
  });

  it('releases listeners and closes a connection whose reply cannot be sent', async () => {
    const { client, server } = pair();
    const started = deferred<AbortSignal>();
    let closed = 0;
    client.onDisconnect.addListener(() => closed++);
    server.postMessage = () => {
      throw new Error('port send failed');
    };
    serveAnalysisPort(server, async (_, signal) => {
      started.resolve(signal);
      return reply;
    });
    client.postMessage(message);
    const signal = await started.promise;
    await nextTurn();
    assert.equal(signal.aborted, true);
    assert.equal(closed, 1);
    assertReleased(server);
  });

  it('releases listeners on analyzer failure and returns only the allowed error reply', async () => {
    const { client, server } = pair();
    const controller = new AbortController();
    serveAnalysisPort(server, async () => {
      throw new Error('private internal detail');
    });
    assert.deepEqual(await requestOverPort(client, message, controller.signal), {
      ok: false,
      translationKey: 'errors.unexpected',
    });
    assertReleased(client);
    assertReleased(server);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  });
});
