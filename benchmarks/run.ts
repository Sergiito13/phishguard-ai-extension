import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import process from 'node:process';
import { measureBundle } from './bundle';
import { measureWorkloads } from './workloads';

async function main() {
  const bundles = {
    chrome: measureBundle('.output/chrome-mv3'),
    firefox: measureBundle('.output/firefox-mv2'),
  };
  const workloads = await measureWorkloads();
  const report = {
    schemaVersion: 2,
    environment: {
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      dirty: !!execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim(),
      runtime: process.versions.bun ? `Bun ${process.versions.bun}` : `Node ${process.version}`,
      platform: process.platform,
      architecture: process.arch,
      cpu: cpus()[0]?.model ?? 'unknown',
    },
    bundles,
    workloads,
  };
  writeFileSync('stats-performance.json', `${JSON.stringify(report, null, 2)}\n`);
  console.table(
    Object.entries(bundles).map(([browser, bundle]) => ({
      browser,
      totalBytes: bundle.totalBytes,
      popupEntryBytes: bundle.popupEntryBytes,
      popupStartupBytes: bundle.popupStartupBytes,
      javascriptBytes: bundle.javascriptBytes,
      fontBytes: bundle.fontBytes,
    })),
  );
  console.table({
    cacheHit: workloads.cacheHit,
    cacheSet: workloads.cacheSet,
    concurrentEightConsumers: workloads.concurrentEightConsumers,
    cachedAnalysis: workloads.cachedAnalysis,
    sessionHitAndFlush: workloads.sessionHitAndFlush,
  });
  console.table(workloads.counters);
  console.table(workloads.memory);
  console.log('Report: stats-performance.json');
}

void main().catch((error: unknown) => {
  console.error('Benchmark failed:', error);
  process.exitCode = 1;
});
