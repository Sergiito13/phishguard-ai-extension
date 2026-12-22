import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const phase = 'PRIV-010';
const base = 'ca42a4d59d0fcbabb79ba15983557a6c18f6772d';
const allowed = ['docs/privacy-final-audit.md', 'scripts/browser-validation/privacy-final-audit.mjs'];
const files = ['vitest.json', 'permission-audit.json', 'stats-performance.json',
  'stability-results.json', 'bundle-localization.json'];
const steps = [
  'fixture-self-test', 'chromium-self-test', 'firefox-self-test', 'cross-browser-self-test',
  'permission-policy-self-test', 'permission-lifecycle', 'historical-audit-self-test',
  'localization-self-test', 'privacy-final-self-test', 'compile', 'lint', 'diagnostics-lint',
  'vitest', 'chrome-build', 'firefox-build', 'localization-audit', 'manifest-validation',
  'permission-audit', 'assets', 'benchmark', 'stability',
];
const requiredSuites = {
  'lib/history/historyPrivacyMigration.test.ts': 18,
  'lib/history/historyRetention.test.ts': 24,
  'lib/api/apiPrivacyTransport.test.ts': 20,
  'lib/analysis/privateBrowsingIsolation.test.ts': 22,
  'lib/diagnostics/privacyLogger.test.ts': 18,
  'lib/analysis/cacheControl.test.ts': 23,
  'lib/privacy/localDataExport.test.ts': 25,
  'lib/privacy/analysisDataReset.test.ts': 25,
  'tests/integration/browserPrivacyHistory.test.ts': 20,
};
const baseline = {
  chrome: { totalBytes: 635240, javascriptBytes: 427143, popupStartupBytes: 335407, popupEntryBytes: 270969, fontBytes: 138892 },
  firefox: { totalBytes: 635357, javascriptBytes: 427143, popupStartupBytes: 335407, popupEntryBytes: 270969, fontBytes: 138892 },
};
const bundleLimits = { totalBytes: 650000, popupStartupBytes: 340000, popupEntryBytes: 280000, javascriptBytes: 430000, fontBytes: 140000 };
const counters = {
  concurrentGroupsIncludingWarmup: 120, concurrentConsumersPerGroup: 8,
  syntheticApiCalls: 120, cachedAnalysisApiCalls: 0, sessionReadsIncludingWarmup: 2400,
  sessionStorageSets: 120, sessionStorageRemoves: 0,
  pendingFlightsAfterCleanup: 0, pendingConsumersAfterCleanup: 0,
};
const pending = [
  { id: 'BVR-004-REAL', status: 'PENDING', detail: '26 guided scenarios in installed Chromium and Firefox, fresh comparison evidence.' },
  { id: 'PRIVACY-REAL', status: 'PENDING', detail: 'Real browser transport, private mode, permission lifecycle, diagnostics, history retention and legacy migration, cache clear, JSON export and reset.' },
  { id: 'BROWSER-LIFECYCLE', status: 'PENDING', detail: 'Profile isolation, background suspension/restart, lazy views, cancellation and persistence.' },
  { id: 'BROWSER-STABILITY', status: 'PENDING', detail: 'Real browser long-session and memory observations; synthetic timing is not proof of no leaks.' },
  { id: 'BACKEND-REVIEW', status: 'PENDING', detail: 'Review final endpoint deployment, service access, backend data/log retention and privacy disclosures separately.' },
  { id: 'RELEASE-REVIEW', status: 'PENDING', detail: 'Review final committed revision, CI, user-facing disclosures and open limitations before merge or publication.' },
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

function normalizedPath(value) {
  assert.ok(typeof value === 'string' && value.length > 0, 'Missing file path');
  return value.replaceAll('\\', '/');
}

function sortedSizes(files) {
  assert.ok(Array.isArray(files) && files.length > 0, 'Missing build file inventory');
  const list = files.map(({ path, bytes }) => {
    assert.ok(typeof path === 'string' && path.length > 0 && !path.includes('\\')
      && !path.startsWith('/') && !path.split('/').includes('..'), 'Invalid build file path');
    assert.ok(Number.isSafeInteger(bytes) && bytes >= 0, 'Invalid build file size');
    return { path, bytes };
  }).sort((a, b) => a.path.localeCompare(b.path));
  assert.equal(new Set(list.map((file) => file.path)).size, list.length, 'Duplicate build file');
  return list;
}

function checkBuild(name, bundle, actual) {
  const limits = baseline[name];
  assert.ok(bundle && actual, 'Missing build: ' + name);
  // Same production revision, same host/toolchain: require no growth versus PRIV-009.
  for (const [metric, limit] of Object.entries(limits)) {
    assert.ok(Number.isSafeInteger(bundle[metric]) && bundle[metric] > 0
      && bundle[metric] <= limit && bundle[metric] <= bundleLimits[metric], name + '.' + metric + ' exceeds baseline or budget');
  }
  const inventory = sortedSizes(actual);
  exact(sortedSizes(bundle.files), inventory, name + ' actual build sizes');
  const sum = (files) => files.reduce((total, file) => total + file.bytes, 0);
  exact(bundle.totalBytes, sum(inventory), name + ' actual total');
  exact(bundle.javascriptBytes, sum(inventory.filter((file) => file.path.endsWith('.js'))), name + ' actual JS');
  exact(bundle.fontBytes, sum(inventory.filter((file) => /\.(woff2?|ttf|otf)$/.test(file.path))), name + ' actual fonts');
  for (const [field, metric] of [['popupStartupFiles', 'popupStartupBytes'], ['popupEntries', 'popupEntryBytes']]) {
    const selected = sortedSizes(bundle[field]);
    for (const file of selected) {
      assert.ok(file.path.endsWith('.js') && inventory.some((item) =>
        item.path === file.path && item.bytes === file.bytes), name + ' invalid popup inventory');
    }
    exact(sum(selected), bundle[metric], name + ' ' + metric);
  }
  const startup = new Set(bundle.popupStartupFiles.map((file) => file.path));
  assert.ok(bundle.popupEntries.every((file) => startup.has(file.path)), name + ' entry missing from startup graph');
}

function validate(inputs, context) {
  const { test, permissions, benchmark, stability, localization, ledger } = inputs;
  const { commit, dirty, manifests, builds, sources } = context;
  assert.match(commit, /^[0-9a-f]{40}$/);
  checkFields(ledger, { schemaVersion: 1, phase, base, commit, dirty, steps, sources }, 'validation ledger');
  checkFields(test, { success: true, numTotalTests: 912, numPassedTests: 912, numFailedTests: 0 }, 'Vitest');
  assert.ok(Array.isArray(test.testResults) && test.testResults.length === 53, 'Expected 53 test files');
  const names = test.testResults.map((file) => normalizedPath(file.name));
  exact(new Set(names).size, names.length, 'unique test files');
  let assertions = 0;
  for (const file of test.testResults) {
    exact(file.status, 'passed', 'test file status');
    assert.ok(Array.isArray(file.assertionResults) && file.assertionResults.length > 0, 'Missing assertions');
    assert.ok(file.assertionResults.every((item) => item.status === 'passed'), 'Every assertion must pass');
    assertions += file.assertionResults.length;
  }
  exact(assertions, 912, 'assertion total');
  for (const [path, count] of Object.entries(requiredSuites)) {
    const matches = test.testResults.filter((file) => {
      const name = normalizedPath(file.name);
      return name === path || name.endsWith('/' + path);
    });
    exact(matches.length, 1, path + ' unique test suite');
    exact(matches[0].assertionResults.length, count, path + ' assertions');
  }
  if (Object.hasOwn(test, 'numPendingTests')) exact(test.numPendingTests, 0, 'pending tests');
  if (Object.hasOwn(test, 'numTodoTests')) exact(test.numTodoTests, 0, 'todo tests');

  checkFields(localization, { schemaVersion: 1, phase: 'PRIV-005' }, 'localization');
  assert.ok(Array.isArray(localization.results) && localization.results.length === 2, 'Expected two localization audits');
  for (const [name, dir] of [['chrome', 'chrome-mv3'], ['firefox', 'firefox-mv2']]) {
    const matches = localization.results.filter((item) => item.browser === dir);
    exact(matches.length, 1, dir + ' unique localization audit');
    const background = builds[name]?.find((file) => file.path === 'background.js');
    assert.ok(background && background.bytes > 0, 'Missing background build');
    checkFields(matches[0], { status: 'PASS', alertMarkers: 4, popupMarkers: 6,
      violations: [], backgroundBytes: background.bytes }, dir + ' localization');
  }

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
  checkFields(benchmark.budgetCheck, { enforced: true, passed: true, violations: [],
    bundleLimits, expectedCounters: counters }, 'benchmark budgets');
  checkFields(benchmark.workloads?.counters, counters, 'performance counters');
  for (const name of ['chrome', 'firefox']) checkBuild(name, benchmark.bundles?.[name], builds[name]);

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
    coverage: { passedTests: 912, testFiles: 53, privacyTests: 175, requiredSuites, syntheticPermissionScenarios: 17,
      staticManifestChecks: 44, diagnosticsLintScenarios: 7, localizationSelfTestScenarios: 5, syntheticConsumers: 1440, realBrowserCasesVerifiedHere: 0 },
    pending,
  };
}

function selfTest() {
  const fakeBuild = (name) => {
    const limit = baseline[name];
    const files = [
      { path: 'background.js', bytes: 45881 },
      { path: 'chunks/popup.js', bytes: limit.popupEntryBytes },
      { path: 'chunks/shared.js', bytes: limit.popupStartupBytes - limit.popupEntryBytes },
      { path: 'chunks/lazy.js', bytes: limit.javascriptBytes - limit.popupStartupBytes - 45881 },
      { path: 'fonts/fixture.woff2', bytes: limit.fontBytes },
      { path: 'manifest.json', bytes: limit.totalBytes - limit.javascriptBytes - limit.fontBytes },
    ];
    return { ...limit, files, popupEntries: [files[1]], popupStartupFiles: [files[1], files[2]] };
  };
  const chrome = fakeBuild('chrome');
  const firefox = fakeBuild('firefox');
  const context = { commit: 'a'.repeat(40), dirty: true,
    manifests: { Chromium: 'b'.repeat(64), Firefox: 'c'.repeat(64) },
    builds: { chrome: chrome.files, firefox: firefox.files },
    sources: Object.fromEntries(allowed.map((file) => [file, 'd'.repeat(64)])) };
  const makeManifest = (browser, version) => ({
    browser, version, status: 'PASS', manifestSha256: context.manifests[browser],
    requiredPermissions: ['activeTab', 'storage'], optionalPermissions: ['tabs', 'notifications', 'scripting'],
    requiredHosts: ['http://127.0.0.1:8000/*'], optionalHosts: ['http://*/*', 'https://*/*'], automaticContentScripts: 0,
    ...(browser === 'Firefox' ? { firefoxIdentity: 'phishguard-ai@sergiito13', firefoxMinimumVersion: '140.0',
      firefoxDataCollectionDeclaration: ['browsingActivity'] } : {}),
  });
  const testFile = (name, count) => ({ name, status: 'passed',
    assertionResults: Array.from({ length: count }, () => ({ status: 'passed' })) });
  const testResults = Object.entries(requiredSuites).map(([name, count]) => testFile('C:/fixture/' + name, count));
  const remaining = 912 - testResults.reduce((sum, file) => sum + file.assertionResults.length, 0);
  const rest = 53 - testResults.length;
  for (let i = 0; i < rest; i++) testResults.push(testFile('fixture-' + i + '.test.ts',
    Math.floor(remaining / rest) + (i < remaining % rest ? 1 : 0)));
  const good = {
    ledger: { schemaVersion: 1, phase, base, commit: context.commit, dirty: true, steps, sources: context.sources },
    test: { success: true, numTotalTests: 912, numPassedTests: 912, numFailedTests: 0,
      numPendingTests: 0, numTodoTests: 0, testResults },
    permissions: { schemaVersion: 1, phase: 'BVR-005', status: 'PASS', builds: [makeManifest('Chromium', 3), makeManifest('Firefox', 2)] },
    localization: { schemaVersion: 1, phase: 'PRIV-005', results: ['chrome-mv3', 'firefox-mv2'].map((browser) =>
      ({ browser, backgroundBytes: 45881, alertMarkers: 4, popupMarkers: 6, status: 'PASS', violations: [] })) },
    benchmark: { schemaVersion: 2, environment: { commit: context.commit, dirty: true },
      budgetCheck: { enforced: true, passed: true, violations: [], bundleLimits, expectedCounters: counters },
      workloads: { counters }, bundles: { chrome, firefox } },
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
    (x) => { x.test.testResults[0].assertionResults[0].status = 'failed'; },
    (x) => { x.test.testResults[0].assertionResults.pop(); },
    (x) => { x.test.testResults[0].name = 'renamed.test.ts'; },
    (x) => { x.test.testResults[1].name = x.test.testResults[0].name; },
    (x) => { x.test.testResults[0].assertionResults.push(x.test.testResults[1].assertionResults.pop()); },
    (x) => { x.ledger.sources[allowed[0]] = 'e'.repeat(64); },
    (x) => { x.ledger.base = 'e'.repeat(40); },
    (x) => { delete x.localization; },
    (x) => { x.localization.results.pop(); },
    (x) => { x.localization.results[0].backgroundBytes++; },
    (x) => { x.localization.results[0].violations.push('fixture'); },
    (x) => { x.localization.results[1].popupMarkers--; },
    (x) => { x.benchmark.workloads.counters.syntheticApiCalls++; },
    (x) => { x.benchmark.budgetCheck.bundleLimits.javascriptBytes++; },
    (x) => { x.benchmark.bundles.chrome.files[0].bytes++; },
    (x) => { x.benchmark.bundles.chrome.files.push(x.benchmark.bundles.chrome.files[0]); },
    (x) => { x.benchmark.bundles.firefox.popupEntries[0].path = 'other.js'; },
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
  console.log(`[PASS] PRIV-010 audit gate: 1 valid and ${mutations.length} rejected synthetic reports; release remains BLOCKED.`);
}

function git(args) {
  return execFileSync('git', ['--no-pager', ...args], { cwd: root, encoding: 'utf8' }).trim();
}

function lines(value) {
  return value ? value.split(/\r?\n/) : [];
}

function verifySourceScope(commit, dirty) {
  exact(git(['branch', '--show-current']), 'feature/resilience-hardening', 'branch');
  if (commit !== base) {
    exact(dirty, false, 'committed review must be clean');
    exact(git(['rev-list', '--parents', '-n', '1', 'HEAD']), commit + ' ' + base, 'direct child of base');
  }
  const changed = lines(git(['diff', '--name-only', base, '--']));
  const extras = lines(git(['ls-files', '--others', '--exclude-standard']));
  exact([...new Set([...changed, ...extras])].sort(), [...allowed].sort(), 'only audit files may change');
  git(['diff', '--check', base, '--']);
  return Object.fromEntries(allowed.map((file) => [file, sha256(readFileSync(join(root, file)))]));
}

function buildFiles(directory) {
  const list = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else {
        assert.ok(entry.isFile(), 'Unexpected non-file in generated bundle');
        const bytes = readFileSync(path);
        list.push({ path: normalizedPath(relative(directory, path)), bytes: bytes.length, sha256: sha256(bytes) });
      }
    }
  }
  walk(directory);
  return list.sort((a, b) => a.path.localeCompare(b.path));
}

function audit(directory) {
  const output = join(directory, 'privacy-final-audit.json');
  writeFileSync(output, JSON.stringify({ schemaVersion: 1, phase, automatedStatus: 'INCOMPLETE', releaseStatus: 'BLOCKED', pending }) + '\n', { flag: 'wx' });
  try {
    const commit = git(['rev-parse', 'HEAD']);
    const dirty = Boolean(git(['status', '--porcelain']));
    const hashes = {};
    const [test, permissions, benchmark, stability, localization, ledger] = [...files, 'validation-steps.json'].map((file) => {
      const bytes = readFileSync(join(directory, file));
      hashes[file] = sha256(bytes);
      return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    });
    const sources = verifySourceScope(commit, dirty);
    const builds = {
      chrome: buildFiles(join(root, '.output', 'chrome-mv3')),
      firefox: buildFiles(join(root, '.output', 'firefox-mv2')),
    };
    const manifests = Object.fromEntries([['Chromium', 'chrome'], ['Firefox', 'firefox']].map(([browser, name]) => {
      const manifest = builds[name].find((file) => file.path === 'manifest.json');
      assert.ok(manifest, 'Missing manifest: ' + browser);
      return [browser, manifest.sha256];
    }));
    const result = validate({ test, permissions, benchmark, stability, localization, ledger },
      { commit, dirty, manifests, builds, sources });
    const report = { schemaVersion: 1, phase, base, commit, dirty, evidenceSha256: hashes,
      sourceSha256: sources, manifestSha256: manifests, buildFiles: builds,
      bundleMetrics: Object.fromEntries(['chrome', 'firefox'].map((name) =>
        [name, Object.fromEntries(Object.keys(baseline[name]).map((key) => [key, benchmark.bundles[name][key]]))])),
      ...result };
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
  else throw new Error('Usage: privacy-final-audit.mjs --self-test | audit <new-evidence-directory>');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Unexpected error');
  process.exitCode = 1;
}
