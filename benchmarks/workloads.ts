import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { memoryUsage } from 'node:process';
import { AnalysisCache } from '../lib/analysis/analysisCache';
import { AnalysisCoordinator } from '../lib/analysis/analysisCoordinator';
import { SessionCache, type SessionStorage } from '../lib/analysis/sessionCache';
import type { AnalysisResponse } from '../types/analysis';

const SAMPLES = 100;
const WARMUP = 20;
const url = 'https://benchmark.example/';

function result(target: string): AnalysisResponse {
  return {
    url: target,
    prediction: 'not_flagged',
    phishing_score: 0.1,
    threshold: 0.5,
    calibrated: false,
    model_version: 'benchmark-fixture',
    features_analyzed: 20,
  };
}

function summarize(samples: number[], operationsPerSample: number) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
  return {
    samples: samples.length,
    operationsPerSample,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    meanMs: samples.reduce((sum, value) => sum + value, 0) / samples.length,
  };
}

async function measure(operation: () => void | Promise<void>, operationsPerSample = 1) {
  const samples: number[] = [];
  for (let i = -WARMUP; i < SAMPLES; i++) {
    const start = performance.now();
    await operation();
    if (i >= 0) samples.push((performance.now() - start) / operationsPerSample);
  }
  return summarize(samples, operationsPerSample);
}

function mockStorage() {
  const data: Record<string, unknown> = {};
  const counts = { get: 0, set: 0, remove: 0 };
  const storage: SessionStorage = {
    async get(key) {
      counts.get++;
      return { [key]: structuredClone(data[key]) };
    },
    async set(items) {
      counts.set++;
      Object.assign(data, structuredClone(items));
    },
    async remove(key) {
      counts.remove++;
      delete data[key];
    },
  };
  return { storage, counts };
}

export async function measureWorkloads() {
  const before = memoryUsage();
  const cache = new AnalysisCache();
  const fixture = result(url);
  assert.ok(cache.set(url, fixture));
  const cacheHit = await measure(() => {
    for (let i = 0; i < 1000; i++) assert.ok(cache.get(url));
  }, 1000);
  const cacheSet = await measure(() => {
    for (let i = 0; i < 1000; i++) assert.ok(cache.set(url, fixture));
  }, 1000);

  let apiCalls = 0;
  const coordinator = new AnalysisCoordinator(new AnalysisCache(), async (target) => {
    apiCalls++;
    return result(target);
  });
  const concurrent = await measure(async () => {
    const startCalls = apiCalls;
    const replies = await Promise.all(
      Array.from({ length: 8 }, () => coordinator.analyze(url, { forceRefresh: true })),
    );
    assert.equal(apiCalls - startCalls, 1);
    assert.equal(replies.filter((reply) => reply.source === 'network').length, 1);
    assert.equal(replies.filter((reply) => reply.source === 'shared').length, 7);
    assert.equal(coordinator.pendingCount, 0);
    assert.equal(coordinator.pendingConsumerCount, 0);
  });
  const concurrentApiCalls = apiCalls;
  const cachedAnalysis = await measure(async () => {
    const reply = await coordinator.analyze(url);
    assert.equal(reply.source, 'cache');
  });
  assert.equal(apiCalls, concurrentApiCalls);

  const { storage, counts } = mockStorage();
  const session = new SessionCache(storage);
  await session.initialize();
  const targets = Array.from({ length: 100 }, (_, i) => `https://site-${i}.example/`);
  for (const target of targets) assert.ok(session.set(target, result(target)));
  await session.flush();
  const writesBefore = counts.set;
  const removesBefore = counts.remove;
  const readsPerBatch = 20;
  const batchTargets = targets.slice(0, readsPerBatch);

  assert.equal(batchTargets.length, readsPerBatch);

  const sessionHitAndFlush = await measure(async () => {
    for (const target of batchTargets) {
      assert.ok(session.get(target));
    }

    await session.flush();
  }, readsPerBatch);
  const storageWrites = counts.set - writesBefore;
  const storageRemoves = counts.remove - removesBefore;
  const reads = (WARMUP + SAMPLES) * readsPerBatch;
  // Each synchronous burst followed by flush must produce one storage write.
  assert.equal(storageWrites, WARMUP + SAMPLES);
  assert.equal(storageRemoves, 0);
  assert.equal(session.size, 100);

  // Cleanup is a correctness assertion, not a proof of garbage collection.
  coordinator.clear();
  session.clear();
  await session.flush();
  cache.clear();
  assert.equal(coordinator.pendingCount, 0);
  assert.equal(coordinator.pendingConsumerCount, 0);
  assert.equal(session.size, 0);
  assert.equal(cache.size, 0);
  const after = memoryUsage();
  return {
    cacheHit,
    cacheSet,
    concurrentEightConsumers: concurrent,
    cachedAnalysis,
    sessionHitAndFlush,
    counters: {
      concurrentGroupsIncludingWarmup: SAMPLES + WARMUP,
      concurrentConsumersPerGroup: 8,
      syntheticApiCalls: concurrentApiCalls,
      cachedAnalysisApiCalls: apiCalls - concurrentApiCalls,
      sessionReadsIncludingWarmup: reads,
      sessionStorageSets: storageWrites,
      sessionStorageRemoves: storageRemoves,
      pendingFlightsAfterCleanup: coordinator.pendingCount,
      pendingConsumersAfterCleanup: coordinator.pendingConsumerCount,
    },
    memory: {
      beforeHeapUsedBytes: before.heapUsed,
      afterHeapUsedBytes: after.heapUsed,
      beforeRssBytes: before.rss,
      afterRssBytes: after.rss,
      note: 'Process snapshots without forced GC; not browser memory or a leak measurement.',
    },
  };
}
