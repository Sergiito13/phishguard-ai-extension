import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { AnalysisCache, ANALYSIS_CACHE_LIMIT } from '../../lib/analysis/analysisCache';
import { AnalysisCoordinator } from '../../lib/analysis/analysisCoordinator';
import { SessionCache, SESSION_CACHE_KEY, type SessionStorage } from '../../lib/analysis/sessionCache';
import type { AnalysisResponse } from '../../types/analysis';

const root = fileURLToPath(new URL('../../', import.meta.url));
const origin = (id: number) => `https://workload-${id}.example.test/`;
const result = (url: string): AnalysisResponse => ({
  url, prediction: 'not_flagged', phishing_score: 0.1, threshold: 0.5,
  calibrated: false, model_version: 'bvr007-synthetic', features_analyzed: 1,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function timing(samples: number[]) {
  assert.ok(samples.length > 0 && samples.every((value) => Number.isFinite(value) && value >= 0));
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p: number) => {
    const value = sorted[Math.ceil(sorted.length * p) - 1];
    assert.ok(value !== undefined);
    return value;
  };
  return {
    samples: samples.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95),
    p99Ms: percentile(0.99), maxMs: percentile(1),
    meanMs: samples.reduce((sum, value) => sum + value, 0) / samples.length,
  };
}

function assertIdle(coordinator: AnalysisCoordinator) {
  assert.equal(coordinator.pendingCount, 0);
  assert.equal(coordinator.pendingConsumerCount, 0);
}

function cacheChurn() {
  let now = 1000;
  const ttl = 10_000;
  const cache = new AnalysisCache(ttl, ANALYSIS_CACHE_LIMIT, () => now);
  const batches = 100;
  const perBatch = 20;
  const samples: number[] = [];
  let maxEntries = 0;
  for (let batch = 0; batch < batches; batch++) {
    const start = performance.now();
    for (let i = 0; i < perBatch; i++) {
      const url = origin(batch * perBatch + i);
      assert.equal(cache.set(url, result(url)), true);
      assert.equal(cache.get(url)?.url, url);
      maxEntries = Math.max(maxEntries, cache.size);
      assert.ok(cache.size <= ANALYSIS_CACHE_LIMIT);
    }
    samples.push(performance.now() - start);
  }
  assert.equal(cache.size, ANALYSIS_CACHE_LIMIT);
  assert.equal(cache.get(origin(0)), undefined);
  assert.equal(cache.get(origin(batches * perBatch - 1))?.url, origin(batches * perBatch - 1));
  now += ttl;
  assert.equal(cache.size, 0);
  assert.deepEqual(cache.snapshot(), []);
  return {
    counters: { batches, sets: batches * perBatch, hits: batches * perBatch, maxEntries, entriesAfterExpiry: cache.size },
    timing: timing(samples),
  };
}

async function concurrentCycles() {
  const groups = 120;
  const width = 8;
  const cache = new AnalysisCache();
  let calls = 0;
  let active: { started: ReturnType<typeof deferred<AbortSignal>>; gate: ReturnType<typeof deferred<void>> } | undefined;
  const coordinator = new AnalysisCoordinator(cache, async (url, signal) => {
    calls++;
    const flight = active;
    assert.ok(flight);
    flight.started.resolve(signal);
    await flight.gate.promise;
    // Intentionally settle even if cancelled, to exercise local stale-result rejection.
    return result(url);
  });
  const samples: number[] = [];
  let fulfilled = 0;
  let cancelled = 0;
  let cancelledFlights = 0;
  let cacheHits = 0;
  let peakFlights = 0;
  let peakConsumers = 0;
  for (let group = 0; group < groups; group++) {
    const start = performance.now();
    const url = origin(group);
    const flight = { started: deferred<AbortSignal>(), gate: deferred<void>() };
    active = flight;
    const controllers = Array.from({ length: width }, () => new AbortController());
    const all = Promise.allSettled(controllers.map((controller) => coordinator.analyze(url, { signal: controller.signal })));
    const signal = await flight.started.promise;
    peakFlights = Math.max(peakFlights, coordinator.pendingCount);
    peakConsumers = Math.max(peakConsumers, coordinator.pendingConsumerCount);
    assert.equal(coordinator.pendingCount, 1);
    assert.equal(coordinator.pendingConsumerCount, width);
    const abortCount = (group % 3) * 4;
    for (const controller of controllers.slice(0, abortCount)) controller.abort();
    assert.equal(signal.aborted, abortCount === width);
    if (signal.aborted) cancelledFlights++;
    flight.gate.resolve(undefined);
    const settled = await all;
    for (const item of settled) {
      if (item.status === 'fulfilled') {
        assert.equal(item.value.result.url, url);
        fulfilled++;
      } else {
        assert.ok(item.reason instanceof DOMException && item.reason.name === 'AbortError');
        cancelled++;
      }
    }
    // Drain queued completion handlers after the last consumer detaches.
    await setImmediate();
    assertIdle(coordinator);
    if (abortCount === width) assert.equal(cache.get(url), undefined);
    else {
      const cached = await coordinator.analyze(url);
      assert.equal(cached.source, 'cache');
      cacheHits++;
    }
    samples.push(performance.now() - start);
  }
  assert.deepEqual({ calls, fulfilled, cancelled, cancelledFlights, cacheHits }, {
    calls: 120, fulfilled: 480, cancelled: 480, cancelledFlights: 40, cacheHits: 80,
  });
  assert.equal(peakFlights, 1);
  assert.equal(peakConsumers, 8);
  assert.equal(cache.size, 80);
  coordinator.clear();
  assertIdle(coordinator);
  assert.equal(cache.size, 0);
  return {
    counters: { groups, consumersPerGroup: width, syntheticAnalyzerCalls: calls, fulfilled, cancelled, cancelledFlights, cacheHits, peakFlights, peakConsumers, pendingFlightsAfterCleanup: coordinator.pendingCount, pendingConsumersAfterCleanup: coordinator.pendingConsumerCount },
    timing: timing(samples),
  };
}

async function clearCycles() {
  const cycles = 20;
  const groups = 6;
  const width = 4;
  const cache = new AnalysisCache();
  let gate = deferred<void>();
  let started = 0;
  let signals: AbortSignal[] = [];
  const coordinator = new AnalysisCoordinator(cache, async (url, signal) => {
    started++;
    signals.push(signal);
    const current = gate;
    await current.promise;
    return result(url);
  });
  let cancelled = 0;
  const samples: number[] = [];
  for (let cycle = 0; cycle < cycles; cycle++) {
    const start = performance.now();
    gate = deferred<void>();
    signals = [];
    const all = Promise.allSettled(Array.from({ length: groups }, (_, index) =>
      Array.from({ length: width }, () => coordinator.analyze(origin(index)))).flat());
    // Each injected analyzer starts in a microtask; no real I/O is performed.
    await setImmediate();
    assert.equal(signals.length, groups);
    assert.equal(coordinator.pendingCount, groups);
    assert.equal(coordinator.pendingConsumerCount, groups * width);
    coordinator.clear();
    assert.ok(signals.every((signal) => signal.aborted));
    gate.resolve(undefined);
    for (const item of await all) {
      assert.ok(item.status === 'rejected' && item.reason instanceof DOMException && item.reason.name === 'AbortError');
      cancelled++;
    }
    await setImmediate();
    assertIdle(coordinator);
    assert.equal(cache.size, 0);
    samples.push(performance.now() - start);
  }
  assert.equal(started, cycles * groups);
  assert.equal(cancelled, cycles * groups * width);
  return {
    counters: { cycles, originsPerCycle: groups, consumersPerOrigin: width, syntheticAnalyzerCalls: started, cancelled, pendingFlightsAfterCleanup: coordinator.pendingCount, pendingConsumersAfterCleanup: coordinator.pendingConsumerCount, cacheEntriesAfterCleanup: cache.size },
    timing: timing(samples),
  };
}

async function sessionCycles() {
  const data: Record<string, unknown> = {};
  let reads = 0;
  let sets = 0;
  let removes = 0;
  let currentWrites = 0;
  let peakWrites = 0;
  const storage: SessionStorage = {
    async get(key) {
      reads++;
      return { [key]: structuredClone(data[key]) };
    },
    async set(items) {
      sets++;
      currentWrites++;
      peakWrites = Math.max(peakWrites, currentWrites);
      try {
        await Promise.resolve();
        Object.assign(data, structuredClone(items));
      } finally { currentWrites--; }
    },
    async remove(key) {
      removes++;
      delete data[key];
    },
  };
  const makeCache = () => new SessionCache(storage, 10_000, ANALYSIS_CACHE_LIMIT, () => 1000);
  const cache = makeCache();
  await cache.initialize();
  const batches = 40;
  const perBatch = 8;
  const samples: number[] = [];
  let maxEntries = 0;
  for (let batch = 0; batch < batches; batch++) {
    const start = performance.now();
    for (let i = 0; i < perBatch; i++) {
      const url = origin(batch * perBatch + i);
      assert.equal(cache.set(url, result(url)), true);
    }
    await cache.flush();
    const snapshot = data[SESSION_CACHE_KEY];
    assert.ok(Array.isArray(snapshot));
    assert.equal(snapshot.length, cache.size);
    maxEntries = Math.max(maxEntries, snapshot.length);
    assert.ok(snapshot.length <= ANALYSIS_CACHE_LIMIT);
    samples.push(performance.now() - start);
  }
  const restored = makeCache();
  await restored.initialize();
  assert.equal(restored.size, ANALYSIS_CACHE_LIMIT);
  assert.equal(restored.get(origin(batches * perBatch - 1))?.url, origin(batches * perBatch - 1));
  // Clear before the hit-triggered queued write starts, so only removal is persisted.
  restored.clear();
  await restored.flush();
  assert.equal(restored.size, 0);
  assert.equal(data[SESSION_CACHE_KEY], undefined);
  assert.equal(currentWrites, 0);
  assert.deepEqual({ reads, sets, removes, peakWrites }, { reads: 2, sets: 41, removes: 2, peakWrites: 1 });
  return {
    counters: { batches, cacheSets: batches * perBatch, reads, storageSets: sets, storageRemoves: removes, maxEntries, peakWrites, pendingWritesAfterCleanup: currentWrites, entriesAfterCleanup: restored.size },
    timing: timing(samples),
  };
}

function memorySnapshot() {
  const { heapUsed, rss } = process.memoryUsage();
  return { heapUsedBytes: heapUsed, rssBytes: rss };
}

async function main() {
  const [command, destination, ...extra] = process.argv.slice(2);
  assert.ok(command === 'run' && typeof destination === 'string' && destination.length > 0 && extra.length === 0, 'Usage: stability.ts run <new-output-json>');
  const output = resolve(destination);
  // Fail before running if the destination already exists. Never overwrite another report.
  writeFileSync(output, JSON.stringify({ schemaVersion: 1, phase: 'BVR-007', status: 'INCOMPLETE' }) + '\n', { flag: 'wx' });
  const before = memorySnapshot();
  const start = performance.now();
  try {
    const workloads = {
      cacheChurn: cacheChurn(),
      concurrentCycles: await concurrentCycles(),
      clearCycles: await clearCycles(),
      sessionCycles: await sessionCycles(),
    };
    const after = memorySnapshot();
    const report = {
      schemaVersion: 1, phase: 'BVR-007', status: 'PASS',
      scope: 'bounded in-memory synthetic workloads; no browser, network or real user data',
      commit: execFileSync('git', ['--no-pager', 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
      runtime: process.versions.bun ? 'Bun ' + process.versions.bun : 'Node ' + process.version,
      elapsedMs: performance.now() - start, workloads,
      memory: { before, after, note: 'Process snapshots without forced GC; informational only, not a browser memory or leak measurement.' },
      timingNote: 'Per-batch timings include assertion overhead and scheduling; informational, not cross-machine gates.',
    };
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    console.table(Object.fromEntries(Object.entries(workloads).map(([name, value]) => [name, value.timing])));
    console.log('[PASS] BVR-007 deterministic synthetic stability checks. Evidence: ' + output);
  } catch (error) {
    writeFileSync(output, JSON.stringify({ schemaVersion: 1, phase: 'BVR-007', status: 'FAIL', reason: error instanceof Error ? error.message : 'Unexpected failure' }, null, 2) + '\n');
    throw error;
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
