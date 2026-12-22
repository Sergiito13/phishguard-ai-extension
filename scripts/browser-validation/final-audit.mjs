import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const phase = 'BVR-008';
const files = ['vitest.json', 'permission-audit.json', 'stats-performance.json', 'stability-results.json'];
const steps = [
  'fixture-self-test', 'chromium-self-test', 'firefox-self-test', 'cross-browser-self-test',
  'permission-policy-self-test', 'permission-lifecycle', 'audit-self-test', 'compile',
  'lint', 'vitest', 'chrome-build', 'firefox-build', 'manifest-validation',
  'permission-audit', 'assets', 'benchmark', 'stability',
];
const pending = [
  { id: 'BVR-004-REAL', status: 'PENDING', detail: '26 guided scenarios in installed Chromium and Firefox, with fresh comparison evidence.' },
  { id: 'PRIVACY-LEGACY', status: 'OPEN', detail: 'Historical records: project accepted fields and define controlled storage cleanup; add regression tests.' },
  { id: 'BROWSER-LIFECYCLE', status: 'PENDING', detail: 'Real optional permission grant/denial/revocation, background suspension/restart, private-mode isolation, history deletion/persistence and notifications.' },
  { id: 'BROWSER-STABILITY', status: 'PENDING', detail: 'Real browser memory and long-session observations; synthetic timing does not establish a leak-free browser.' },
  { id: 'RELEASE-REVIEW', status: 'PENDING', detail: 'Review final committed revision, CI and unresolved findings before merge or publication.' },
];

function exact(actual, expected, label) {
  assert.deepEqual(actual, expected, label);
}

function checkFields(actual, expected, label) {
  assert.ok(actual && typeof actual === 'object', label + ': missing object');
  for (const [key, value] of Object.entries(expected)) exact(actual[key], value, label + '.' + key);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function validate(inputs, context) {
  const { test, permissions, benchmark, stability, ledger } = inputs;
  const { commit, dirty, manifests } = context;
  assert.match(commit, /^[0-9a-f]{40}$/);
  checkFields(ledger, { schemaVersion: 1, phase, commit, dirty, steps }, 'validation ledger');
  checkFields(test, { success: true, numTotalTests: 737, numPassedTests: 737, numFailedTests: 0 }, 'Vitest');
  assert.ok(Array.isArray(test.testResults) && test.testResults.length === 45, 'Expected 45 test files');
  assert.ok(test.testResults.every((file) => file.status === 'passed'), 'Every test file must pass');
  if (Object.hasOwn(test, 'numPendingTests')) exact(test.numPendingTests, 0, 'pending tests');
  if (Object.hasOwn(test, 'numTodoTests')) exact(test.numTodoTests, 0, 'todo tests');

  checkFields(permissions, { schemaVersion: 1, phase: 'BVR-005', status: 'PASS' }, 'manifest policy');
  assert.ok(Array.isArray(permissions.builds) && permissions.builds.length === 2, 'Expected two manifest audits');
  for (const [browser, version] of [['Chromium', 3], ['Firefox', 2]]) {
    const matches = permissions.builds.filter((entry) => entry.browser === browser);
    exact(matches.length, 1, browser + ' unique audit');
    checkFields(matches[0], {
      status: 'PASS', version, manifestSha256: manifests[browser],
      requiredPermissions: ['activeTab', 'storage'],
      optionalPermissions: ['tabs', 'notifications', 'scripting'],
      requiredHosts: ['http://127.0.0.1:8000/*'],
      optionalHosts: ['http://*/*', 'https://*/*'],
      automaticContentScripts: 0,
    }, browser);
    assert.match(matches[0].manifestSha256, /^[0-9a-f]{64}$/);
    if (browser === 'Firefox') checkFields(matches[0], {
      firefoxIdentity: 'phishguard-ai@sergiito13',
      firefoxMinimumVersion: '140.0',
      firefoxDataCollectionDeclaration: ['browsingActivity'],
    }, browser + ' identity');
  }

  exact(benchmark.schemaVersion, 2, 'benchmark schema');
  checkFields(benchmark.environment, { commit, dirty }, 'benchmark revision');
  checkFields(benchmark.budgetCheck, { enforced: true, passed: true, violations: [] }, 'benchmark budgets');
  for (const [browser, bytes] of [['chrome', 633935], ['firefox', 634052]]) {
    checkFields(benchmark.bundles?.[browser], {
      totalBytes: bytes, javascriptBytes: 426518, popupStartupBytes: 334591,
    }, browser + ' byte baseline');
  }

  checkFields(stability, { schemaVersion: 1, phase: 'BVR-007', status: 'PASS', commit }, 'stability');
  checkFields(stability.workloads?.cacheChurn?.counters, {
    batches: 100, sets: 2000, hits: 2000, maxEntries: 100, entriesAfterExpiry: 0,
  }, 'cache churn');
  checkFields(stability.workloads?.concurrentCycles?.counters, {
    groups: 120, consumersPerGroup: 8, syntheticAnalyzerCalls: 120, fulfilled: 480,
    cancelled: 480, cancelledFlights: 40, cacheHits: 80, peakFlights: 1, peakConsumers: 8,
    pendingFlightsAfterCleanup: 0, pendingConsumersAfterCleanup: 0,
  }, 'concurrent cycles');
  checkFields(stability.workloads?.clearCycles?.counters, {
    cycles: 20, originsPerCycle: 6, consumersPerOrigin: 4, syntheticAnalyzerCalls: 120,
    cancelled: 480, pendingFlightsAfterCleanup: 0, pendingConsumersAfterCleanup: 0, cacheEntriesAfterCleanup: 0,
  }, 'clear cycles');
  checkFields(stability.workloads?.sessionCycles?.counters, {
    batches: 40, cacheSets: 320, reads: 2, storageSets: 41, storageRemoves: 2, maxEntries: 100,
    peakWrites: 1, pendingWritesAfterCleanup: 0, entriesAfterCleanup: 0,
  }, 'session cycles');

  return {
    automatedStatus: 'PASS', releaseStatus: 'BLOCKED',
    coverage: { passedTests: 737, testFiles: 45, syntheticPermissionScenarios: 17,
      staticManifestChecks: 44, syntheticConsumers: 1440, realBrowserCasesVerifiedHere: 0 },
    pending,
  };
}

function selfTest() {
  const context = { commit: 'a'.repeat(40), dirty: true, manifests: { Chromium: 'b'.repeat(64), Firefox: 'c'.repeat(64) } };
  const makeManifest = (browser, version) => ({
    browser, version, status: 'PASS', manifestSha256: context.manifests[browser],
    requiredPermissions: ['activeTab', 'storage'], optionalPermissions: ['tabs', 'notifications', 'scripting'],
    requiredHosts: ['http://127.0.0.1:8000/*'], optionalHosts: ['http://*/*', 'https://*/*'], automaticContentScripts: 0,
    ...(browser === 'Firefox' ? { firefoxIdentity: 'phishguard-ai@sergiito13', firefoxMinimumVersion: '140.0',
      firefoxDataCollectionDeclaration: ['browsingActivity'] } : {}),
  });
  const bundle = (totalBytes) => ({ totalBytes, javascriptBytes: 426518, popupStartupBytes: 334591 });
  const good = {
    ledger: { schemaVersion: 1, phase, commit: context.commit, dirty: true, steps },
    test: { success: true, numTotalTests: 737, numPassedTests: 737, numFailedTests: 0,
      numPendingTests: 0, numTodoTests: 0, testResults: Array.from({ length: 45 }, () => ({ status: 'passed' })) },
    permissions: { schemaVersion: 1, phase: 'BVR-005', status: 'PASS', builds: [makeManifest('Chromium', 3), makeManifest('Firefox', 2)] },
    benchmark: { schemaVersion: 2, environment: { commit: context.commit, dirty: true },
      budgetCheck: { enforced: true, passed: true, violations: [] },
      bundles: { chrome: bundle(633935), firefox: bundle(634052) } },
    stability: { schemaVersion: 1, phase: 'BVR-007', status: 'PASS', commit: context.commit,
      workloads: {
        cacheChurn: { counters: { batches: 100, sets: 2000, hits: 2000, maxEntries: 100, entriesAfterExpiry: 0 } },
        concurrentCycles: { counters: { groups: 120, consumersPerGroup: 8, syntheticAnalyzerCalls: 120,
          fulfilled: 480, cancelled: 480, cancelledFlights: 40, cacheHits: 80, peakFlights: 1, peakConsumers: 8,
          pendingFlightsAfterCleanup: 0, pendingConsumersAfterCleanup: 0 } },
        clearCycles: { counters: { cycles: 20, originsPerCycle: 6, consumersPerOrigin: 4, syntheticAnalyzerCalls: 120,
          cancelled: 480, pendingFlightsAfterCleanup: 0, pendingConsumersAfterCleanup: 0, cacheEntriesAfterCleanup: 0 } },
        sessionCycles: { counters: { batches: 40, cacheSets: 320, reads: 2, storageSets: 41, storageRemoves: 2,
          maxEntries: 100, peakWrites: 1, pendingWritesAfterCleanup: 0, entriesAfterCleanup: 0 } },
      } },
  };
  const accepted = validate(good, context);
  exact(accepted.automatedStatus, 'PASS', 'valid reports');
  exact(accepted.releaseStatus, 'BLOCKED', 'never release from automated reports');
  const mutations = [
    (x) => { delete x.test; },
    (x) => { x.test.numPassedTests--; },
    (x) => { x.test.numPendingTests = 1; },
    (x) => { x.test.testResults.pop(); },
    (x) => { x.test.testResults[0].status = 'failed'; },
    (x) => { x.ledger.steps = steps.slice(1); },
    (x) => { x.ledger.commit = 'd'.repeat(40); },
    (x) => { x.ledger.dirty = false; },
    (x) => { x.permissions.builds.pop(); },
    (x) => { x.permissions.builds[0].manifestSha256 = 'f'.repeat(64); },
    (x) => { x.permissions.builds[0].requiredPermissions.push('unexpected'); },
    (x) => { x.permissions.builds[1].status = 'FAIL'; },
    (x) => { x.permissions.builds[1].browser = 'Chromium'; },
    (x) => { x.benchmark.environment.commit = 'd'.repeat(40); },
    (x) => { x.benchmark.environment.dirty = false; },
    (x) => { x.benchmark.budgetCheck.enforced = false; },
    (x) => { x.benchmark.budgetCheck.violations.push('unexpected'); },
    (x) => { x.benchmark.bundles.chrome.totalBytes++; },
    (x) => { x.benchmark.bundles.firefox.popupStartupBytes++; },
    (x) => { x.stability.status = 'INCOMPLETE'; },
    (x) => { x.stability.commit = 'd'.repeat(40); },
    (x) => { x.stability.workloads.cacheChurn.counters.maxEntries++; },
    (x) => { x.stability.workloads.concurrentCycles.counters.pendingConsumersAfterCleanup++; },
    (x) => { x.stability.workloads.clearCycles.counters.syntheticAnalyzerCalls++; },
    (x) => { x.stability.workloads.sessionCycles.counters.pendingWritesAfterCleanup++; },
  ];
  for (const mutate of mutations) {
    const bad = JSON.parse(JSON.stringify(good));
    mutate(bad);
    assert.throws(() => validate(bad, context));
  }
  console.log(`[PASS] BVR-008 audit gate: 1 valid and ${mutations.length} rejected synthetic reports; release remains BLOCKED.`);
}

function git(args) {
  return execFileSync('git', ['--no-pager', ...args], { cwd: root, encoding: 'utf8' }).trim();
}

function audit(directory) {
  const output = join(directory, 'final-audit.json');
  writeFileSync(output, JSON.stringify({ schemaVersion: 1, phase, automatedStatus: 'INCOMPLETE', releaseStatus: 'BLOCKED', pending }) + '\n', { flag: 'wx' });
  try {
    const commit = git(['rev-parse', 'HEAD']);
    const dirty = Boolean(git(['status', '--porcelain']));
    const hashes = {};
    const [test, permissions, benchmark, stability, ledger] = [...files, 'validation-steps.json'].map((file) => {
      const bytes = readFileSync(join(directory, file));
      hashes[file] = sha256(bytes);
      return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    });
    const manifests = Object.fromEntries([['Chromium', 'chrome-mv3'], ['Firefox', 'firefox-mv2']].map(([browser, dir]) =>
      [browser, sha256(readFileSync(join(root, '.output', dir, 'manifest.json')))]));
    const result = validate({ test, permissions, benchmark, stability, ledger }, { commit, dirty, manifests });
    const report = { schemaVersion: 1, phase, commit, dirty, evidenceSha256: hashes, manifestSha256: manifests, ...result };
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    console.log('[PASS] Automated evidence consolidated: ' + output);
    console.log('[BLOCKED] Release acceptance: ' + pending.map((item) => item.id).join(', '));
  } catch (error) {
    writeFileSync(output, JSON.stringify({ schemaVersion: 1, phase, automatedStatus: 'FAIL', releaseStatus: 'BLOCKED',
      reason: error instanceof Error ? error.message : 'Unexpected audit failure', pending }, null, 2) + '\n');
    throw error;
  }
}

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--self-test') selfTest();
  else if (args.length === 2 && args[0] === 'audit') audit(resolve(args[1]));
  else throw new Error('Usage: final-audit.mjs --self-test | audit <new-evidence-directory>');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Unexpected error');
  process.exitCode = 1;
}
