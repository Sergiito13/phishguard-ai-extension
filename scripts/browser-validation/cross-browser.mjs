import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const method = 'operator-observed toolbar popup + fixture counters';
const matrix = [
  ['ok', 1], ['flagged', 1], ['offline', 0], ['ok', 1], ['timeout', 1],
  ['ok', 1], ['invalid-json', 1], ['rate-limit', 1], ['ok', 1],
  ['unavailable', 1], ['ok', 1], ['ok', 1], ['timeout', 1],
];
const targets = [
  { browser: 'Chromium', prefix: 'C', script: 'chromium.mjs', dir: 'chrome-mv3', evidencePrefix: 'phishguard-bvr002-' },
  { browser: 'Firefox', prefix: 'F', script: 'firefox.mjs', dir: 'firefox-mv2', evidencePrefix: 'phishguard-bvr003-' },
];
const sha = (data) => createHash('sha256').update(data).digest('hex');
const isSha = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isCommit = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const idAt = (target, index) => target.prefix + String(index + 1).padStart(2, '0');
const check = (condition, message) => { if (!condition) throw new Error(message); };

function validateReport(report, target) {
  check(report && typeof report === 'object' && !Array.isArray(report), 'Report must be an object.');
  check(report.schemaVersion === 1 && report.browser === target.browser && report.method === method, 'Unexpected schema, browser or method.');
  check(isCommit(report.commit), 'Invalid commit.');
  check(['PASS', 'INCOMPLETE'].includes(report.status), 'Invalid report status.');
  check(Array.isArray(report.cases) && report.cases.length <= matrix.length, 'Invalid number of cases.');
  check(typeof report.browserVersion === 'string', 'Missing browser version.');
  if (report.browserVersion || report.cases.length || report.status === 'PASS') {
    const versionPattern = target.prefix === 'F' ? /^\d+(?:\.\d+){1,3}(?:esr)?$/i : /^\d+(?:\.\d+){1,3}$/;
    check(versionPattern.test(report.browserVersion), 'Invalid browser version.');
    if (target.prefix === 'F') check(Number(report.browserVersion.split('.')[0]) >= 140, 'Firefox version below manifest minimum.');
  }
  if (target.prefix === 'F') {
    check(report.extensionId === 'phishguard-ai@sergiito13' && isSha(report.manifestSha256), 'Invalid Firefox manifest evidence.');
  }
  const cases = report.cases.map((row, i) => {
    const [mode, count] = matrix[i];
    check(row && typeof row === 'object' && row.id === idAt(target, i) && row.mode === mode, 'Unexpected case order, ID or mode.');
    check(row.expectedAcceptedRequests === count, 'Unexpected expected request count.');
    check(Number.isSafeInteger(row.acceptedRequests) && row.acceptedRequests >= 0, 'Invalid actual request count.');
    check(typeof row.fixtureAlive === 'boolean' && ['PASS', 'FAIL', 'BLOCKED'].includes(row.operator), 'Invalid fixture or operator evidence.');
    const status = !row.fixtureAlive || row.acceptedRequests !== count || row.operator === 'FAIL' ? 'FAIL' : row.operator === 'PASS' ? 'PASS' : 'BLOCKED';
    check(row.status === status, 'Case status contradicts evidence.');
    check(status === 'PASS' || i === report.cases.length - 1, 'Cases continued after non-PASS.');
    return { id: row.id, mode, acceptedRequests: row.acceptedRequests, status };
  });
  const complete = cases.length === matrix.length && cases.every((row) => row.status === 'PASS');
  check(report.status !== 'PASS' || complete, 'PASS claimed without all cases.');
  return {
    browser: target.browser, commit: report.commit, browserVersion: report.browserVersion,
    status: report.status, cases,
    ...(target.prefix === 'F' ? { manifestSha256: report.manifestSha256, extensionId: report.extensionId } : {}),
  };
}

// Read only explicit local result files; never evaluate or import their contents.
function loadReport(path, target) {
  if (!path) return { state: 'MISSING', browser: target.browser };
  try {
    const file = statSync(path);
    check(file.isFile() && file.size <= 1_000_000, 'Report missing, not a file or too large.');
    const bytes = readFileSync(path);
    check(bytes.length <= 1_000_000, 'Report too large.');
    return { state: 'VALID', ...validateReport(JSON.parse(bytes.toString('utf8')), target), evidenceSha256: sha(bytes) };
  } catch (error) {
    // Do not leak absolute profile paths or raw evidence content into the comparison.
    const reason = error instanceof SyntaxError ? 'Malformed JSON.' : error?.code ? 'Cannot read report.' : error.message;
    return { state: 'INVALID', browser: target.browser, reason };
  }
}

function compare(chromium, firefox, expectedCommit, sessionIssues = []) {
  const issues = [...sessionIssues];
  const reports = [chromium, firefox];
  for (const report of reports) {
    if (report.state === 'INVALID') issues.push(report.browser + ': ' + report.reason);
    if (report.state === 'VALID' && expectedCommit && report.commit !== expectedCommit) issues.push(report.browser + ': commit does not match the session.');
  }
  if (reports.every((r) => r.state === 'VALID') && chromium.commit !== firefox.commit) issues.push('Reports refer to different commits.');
  const rows = matrix.map(([mode, expectedAcceptedRequests], i) => {
    const c = chromium.cases?.[i];
    const f = firefox.cases?.[i];
    const cStatus = c?.status ?? 'NOT_RUN';
    const fStatus = f?.status ?? 'NOT_RUN';
    return {
      scenario: i + 1, mode, expectedAcceptedRequests,
      chromium: { id: idAt(targets[0], i), status: cStatus, acceptedRequests: c?.acceptedRequests ?? null },
      firefox: { id: idAt(targets[1], i), status: fStatus, acceptedRequests: f?.acceptedRequests ?? null },
      comparison: cStatus === 'NOT_RUN' || fStatus === 'NOT_RUN' ? 'INCOMPLETE' : cStatus === fStatus && c.acceptedRequests === f.acceptedRequests ? 'MATCH' : 'DIFFERENT',
    };
  });
  const passed = rows.reduce((count, row) => count + Number(row.chromium.status === 'PASS') + Number(row.firefox.status === 'PASS'), 0);
  const anyFailure = rows.some((row) => row.chromium.status === 'FAIL' || row.firefox.status === 'FAIL');
  const status = issues.length ? 'INVALID' : anyFailure ? 'FAIL' : passed === 26 && reports.every((r) => r.state === 'VALID' && r.status === 'PASS') ? 'PASS' : 'INCOMPLETE';
  const commit = reports.every((r) => r.state === 'VALID') && chromium.commit === firefox.commit ? chromium.commit : null;
  return { schemaVersion: 1, phase: 'BVR-004', method, status, commit, expectedCommit: expectedCommit ?? null, passed, expected: 26, issues, reports, rows };
}

function publish(report, path) {
  writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.table(report.rows.map((r) => ({ scenario: r.scenario, mode: r.mode, chromium: r.chromium.status, firefox: r.firefox.status, comparison: r.comparison })));
  console.log(`[${report.status}] BVR-004: ${report.passed}/26 recorded PASS. Evidence: ${path}`);
  for (const issue of report.issues) console.log('Issue: ' + issue);
  if (report.status !== 'PASS') process.exitCode = 1;
}

// No browser automation; the existing runners own their loopback fixtures.
function currentCommit() {
  return execFileSync('git', ['--no-pager', 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
}
function assertClean(commit) {
  const status = execFileSync('git', ['--no-pager', 'status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' }).trim();
  check(!status && currentCommit() === commit, 'Working tree or commit changed. Commit BVR-004 before running and do not edit during validation.');
}
function runChild(args, env = process.env) {
  return spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit', windowsHide: true });
}
function manifestHash(target) {
  return sha(readFileSync(join(root, '.output', target.dir, 'manifest.json')));
}
function locateReport(folder, target) {
  const entries = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(target.evidencePrefix));
  check(entries.length <= 1, 'Multiple runner folders in isolated session.');
  if (!entries.length) return undefined;
  const path = join(folder, entries[0].name, 'browser-results.json');
  return existsSync(path) ? path : undefined;
}
async function runInteractive() {
  check(process.stdin.isTTY && process.versions.bun, 'Run with Bun in an interactive terminal.');
  const commit = currentCommit();
  check(isCommit(commit), 'Invalid session commit.');
  assertClean(commit);
  const session = mkdtempSync(join(tmpdir(), 'phishguard-bvr004-'));
  console.log('Session evidence: ' + session);
  const inputs = targets.map((target) => ({ state: 'MISSING', browser: target.browser }));
  const issues = [];
  let buildManifests;
  try {
    // Rebuild from the clean commit before either run; no new dependencies.
    for (const args of [['run', 'build'], ['run', 'build:firefox'], ['scripts/validate-manifests.mjs']]) {
      const result = runChild(args);
      check(!result.error && result.status === 0, 'Build/manifest validation did not complete successfully.');
    }
    assertClean(commit);
    buildManifests = Object.fromEntries(targets.map((target) => [target.browser, manifestHash(target)]));
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      assertClean(commit);
      check(targets.every((t) => manifestHash(t) === buildManifests[t.browser]), 'Compiled manifest changed during validation.');
      const folder = join(session, target.dir);
      mkdirSync(folder);
      // Node/Bun OS temp directory uses these variables across Windows and POSIX.
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !['TMPDIR', 'TMP', 'TEMP'].includes(key.toUpperCase())));
      Object.assign(env, { TMPDIR: folder, TMP: folder, TEMP: folder });
      console.log('\nStarting ' + target.browser + '. Follow the runner instructions using its new test profile.');
      const child = runChild([join(root, 'scripts', 'browser-validation', target.script)], env);
      inputs[i] = loadReport(locateReport(folder, target), target);
      assertClean(commit);
      check(targets.every((t) => manifestHash(t) === buildManifests[t.browser]), 'Compiled manifest changed during validation.');
      if (inputs[i].state === 'VALID') check(inputs[i].commit === commit, target.browser + ' report commit does not match the session.');
      if (target.prefix === 'F' && inputs[i].state === 'VALID') check(inputs[i].manifestSha256 === buildManifests.Firefox, 'Firefox report manifest does not match the session.');
      // A runner can exit unsuccessfully after writing PASS (e.g. cleanup failure).
      if (inputs[i].status === 'PASS' && (child.error || child.status !== 0)) throw new Error(target.browser + ' runner did not exit cleanly.');
      if (child.error || child.status !== 0 || inputs[i].state !== 'VALID' || inputs[i].status !== 'PASS') {
        console.log('Stopping at the first incomplete/failed runner; other scenarios remain NOT_RUN.');
        break;
      }
      if (i === 0) {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
          const answer = await rl.question('Close ONLY the dedicated Chromium test browser. Type CONTINUE for Firefox: ');
          if (answer.trim().toUpperCase() !== 'CONTINUE') break;
        } finally { rl.close(); }
      }
    }
  } catch (error) {
    issues.push(error.message);
  } finally {
    const report = compare(inputs[0], inputs[1], commit, issues);
    if (buildManifests) report.sessionManifestSha256 = buildManifests;
    publish(report, join(session, 'cross-browser-results.json'));
  }
}

function selfTest() {
  // Synthetic in-memory records exercise the comparator, not browser behavior.
  const commit = 'a'.repeat(40);
  const full = (target) => ({
    schemaVersion: 1, browser: target.browser, method, commit, browserVersion: target.prefix === 'F' ? '140.0' : '144.0',
    status: 'PASS', ...(target.prefix === 'F' ? { manifestSha256: 'b'.repeat(64), extensionId: 'phishguard-ai@sergiito13' } : {}),
    cases: matrix.map(([mode, count], i) => ({ id: idAt(target, i), mode, operator: 'PASS', status: 'PASS', expectedAcceptedRequests: count, acceptedRequests: count, fixtureAlive: true })),
  });
  const valid = (target, report = full(target)) => ({ state: 'VALID', ...validateReport(report, target) });
  const c = valid(targets[0]);
  const f = valid(targets[1]);
  assert.equal(compare(c, f, commit).status, 'PASS');
  assert.equal(compare(c, f, commit).passed, 26);
  assert.ok(compare(c, f, commit).rows.every((r) => r.comparison === 'MATCH'));
  assert.equal(compare(c, { state: 'MISSING', browser: 'Firefox' }).status, 'INCOMPLETE');
  assert.equal(compare(c, { state: 'INVALID', browser: 'Firefox', reason: 'Malformed JSON.' }).status, 'INVALID');
  assert.equal(compare(c, { ...f, commit: 'c'.repeat(40) }).status, 'INVALID');
  assert.equal(compare(c, f, 'c'.repeat(40)).status, 'INVALID');
  assert.equal(compare(c, f, commit, ['Session changed.']).status, 'INVALID');
  const partial = { ...full(targets[1]), status: 'INCOMPLETE', cases: full(targets[1]).cases.slice(0, 3) };
  assert.equal(compare(c, valid(targets[1], partial)).status, 'INCOMPLETE');
  assert.equal(compare(c, valid(targets[1], { ...full(targets[1]), status: 'INCOMPLETE' })).status, 'INCOMPLETE');
  assert.equal(compare(c, valid(targets[1], partial)).passed, 16);
  assert.throws(() => valid(targets[1], { ...partial, status: 'PASS' }));
  const broken = full(targets[1]); broken.status = 'INCOMPLETE'; broken.cases = broken.cases.slice(0, 1);
  broken.cases[0] = { ...broken.cases[0], acceptedRequests: 2, status: 'FAIL' };
  const failed = compare(c, valid(targets[1], broken));
  assert.equal(failed.status, 'FAIL');
  assert.equal(failed.rows[0].comparison, 'DIFFERENT');
  const blocked = full(targets[1]); blocked.status = 'INCOMPLETE'; blocked.cases = blocked.cases.slice(0, 1);
  blocked.cases[0] = { ...blocked.cases[0], operator: 'BLOCKED', status: 'BLOCKED' };
  assert.equal(compare(c, valid(targets[1], blocked)).status, 'INCOMPLETE');
  for (const mutate of [
    (r) => { r.cases[0].acceptedRequests = 2; },
    (r) => { r.cases[0].fixtureAlive = false; },
    (r) => { r.cases[0].expectedAcceptedRequests = 0; },
    (r) => { r.cases[0].id = 'F02'; },
    (r) => { r.cases.reverse(); },
    (r) => { r.cases[0].mode = 'other'; },
    (r) => { r.cases[0].operator = 'BLOCKED'; },
    (r) => { r.browser = 'Chromium'; },
    (r) => { r.browserVersion = '139.0'; },
    (r) => { r.manifestSha256 = 'invalid'; },
    (r) => { r.commit = 'HEAD'; },
  ]) {
    const bad = full(targets[1]); mutate(bad);
    assert.throws(() => valid(targets[1], bad));
  }
  console.log('[PASS] BVR-004 comparison gate: 26 cases, missing/partial/blocked, inconsistent evidence, mismatched commits and failure.');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--self-test') return selfTest();
  if (args.length === 1 && args[0] === 'run') return runInteractive();
  if (args.length === 4 && args[0] === 'compare') {
    const reports = targets.map((target, i) => loadReport(resolve(args[i + 1]), target));
    return publish(compare(reports[0], reports[1]), resolve(args[3]));
  }
  throw new Error('Usage: cross-browser.mjs --self-test | run | compare <chromium-json> <firefox-json> <new-output-json>');
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
