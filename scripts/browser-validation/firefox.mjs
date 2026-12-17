import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = join(root, 'scripts', 'browser-validation', 'fixture.mjs');
const A = 'http://127.0.0.1:8001/';
const B = 'http://127.0.0.1:8002/';
const children = new Set();
const geckoId = 'phishguard-ai@sergiito13';
const minMajor = 140;

function isSupportedVersion(version) {
  return /^\d+(?:\.\d+){1,3}(?:esr)?$/i.test(version) &&
    Number(version.split('.')[0]) >= minMajor;
}

function checkManifest(manifest) {
  assert.equal(manifest.manifest_version, 2, 'Expected Firefox MV2 build.');
  assert.equal(manifest.browser_specific_settings?.gecko?.id, geckoId);
  assert.equal(manifest.browser_specific_settings?.gecko?.strict_min_version, '140.0');
  assert.ok(['popup.html', '/popup.html'].includes(manifest.browser_action?.default_popup), 'Expected the toolbar popup.');
  assert.ok(manifest.permissions?.includes('http://127.0.0.1:8000/*'));
}
const cases = [
  { id: 'F01', mode: 'ok', count: 1, instructions: `Open ${A} in the test profile. Keep auto-analysis and background analysis OFF. Open the REAL toolbar popup and click Analyze once. Expect no indications detected, experimental disclaimer, and no error. Open details and verify fixture model version.` },
  { id: 'F02', mode: 'flagged', count: 1, instructions: `Keep automatic options OFF. Open ${B}, open the toolbar popup and click Analyze once. Expect possible phishing, score 0.9 and experimental disclaimer, not a confirmed threat.` },
  { id: 'F03', mode: 'offline', count: 0, instructions: `On ${A}, open the toolbar popup and click Analyze once (manual refresh). Expect a connection error, no result and a usable retry button. Do not retry in this case.` },
  { id: 'F04', mode: 'ok', count: 1, instructions: `On ${A}, open the toolbar popup and click Analyze once. Expect successful manual recovery, not an automatic replay.` },
  { id: 'F05', mode: 'timeout', count: 1, instructions: `On ${B}, click Analyze once and keep the popup open. Expect timeout around 15 seconds (not a classification); wait at least 18 seconds from the click and verify no late result. Do not retry.` },
  { id: 'F06', mode: 'ok', count: 1, instructions: `On ${B}, click Analyze once. Expect a valid result after the timeout and no stale error.` },
  { id: 'F07', mode: 'invalid-json', count: 1, instructions: `On ${A}, click Analyze once. Expect a response-validation error and no result. Do not retry.` },
  { id: 'F08', mode: 'rate-limit', count: 1, instructions: `On ${B}, click Analyze once. Expect HTTP 429 guidance. Immediately click retry once again, within 20 seconds of the first request. Expect cooldown guidance and no second accepted API request. If you missed the interval, report BLOCKED. Do not keep retrying.` },
  { id: 'F09', mode: 'ok', count: 1, wait: 21_000, instructions: `The runner waits 21 seconds before enabling this case. On ${B}, click Analyze once. Expect successful recovery from rate limit after the cooldown.` },
  { id: 'F10', mode: 'unavailable', count: 1, instructions: `On ${A}, click Analyze once. Expect model-unavailable guidance and no successful classification. Do not retry.` },
  { id: 'F11', mode: 'ok', count: 1, wait: 21_000, instructions: `After the runner waits, on ${A}, click Analyze once. Expect recovery from model unavailable.` },
  { id: 'F12', mode: 'ok', count: 1, instructions: `On ${A}, click Analyze once, then enable Analyze when opening the extension in settings (background stays OFF). Close popup, navigate to ${A}other?fixture=1 and reopen it. Expect same-origin cached result without a second HTTP call. Do not click Analyze again (manual Analyze forces refresh). Disable auto-analysis again before finishing.` },
  { id: 'F13', mode: 'timeout', count: 1, instructions: `Keep automatic options OFF. On ${A}, rapidly click Analyze twice. Wait for the accepted request marker in the terminal, then close the popup and navigate to ${B} before the timeout. Reopen the popup, but do not analyze. Expect no old result or ongoing scan for the previous page. If you miss the timing, report BLOCKED.` },
];

function outcome(observed, expected, actual, alive) {
  if (!alive || actual !== expected || observed === 'FAIL') return 'FAIL';
  return observed === 'PASS' ? 'PASS' : 'BLOCKED';
}
function selfTest() {
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  assert.equal(outcome('PASS', 1, 1, true), 'PASS');
  assert.equal(outcome('PASS', 1, 2, true), 'FAIL');
  assert.equal(outcome('PASS', 1, 1, false), 'FAIL');
  assert.equal(outcome('FAIL', 1, 1, true), 'FAIL');
  assert.equal(outcome('BLOCKED', 1, 1, true), 'BLOCKED');
  assert.deepEqual(cases.map((c) => c.id), Array.from({ length: 13 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`));
  assert.equal(isSupportedVersion('140.0'), true);
  assert.equal(isSupportedVersion('140.7.0esr'), true);
  assert.equal(isSupportedVersion('139.0'), false);
  assert.equal(isSupportedVersion('ABORT'), false);
  const manifest = {
    manifest_version: 2,
    browser_specific_settings: { gecko: { id: geckoId, strict_min_version: '140.0' } },
    browser_action: { default_popup: 'popup.html' },
    permissions: ['http://127.0.0.1:8000/*'],
  };
  checkManifest(manifest);
  assert.throws(() => checkManifest({ ...manifest, manifest_version: 3 }));
  assert.throws(() => checkManifest({ ...manifest, permissions: [] }));
  assert.throws(() => checkManifest({ ...manifest, browser_action: {} }));
  assert.throws(() => checkManifest({ ...manifest, browser_specific_settings: {} }));
  console.log('[PASS] BVR-003 Firefox manifest, version, case matrix and evidence classification (no browser).');
}
function startFixture(args, evidence, ready) {
  const child = spawn(process.execPath, [fixture, ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const log = join(evidence, `${args.join('-')}-${Date.now()}.log`);
  const state = { child, count: 0, alive: true, error: '', log, ended: undefined };
  children.add(state);
  let buffer = '';
  const seen = new Set();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (text) => {
    appendFileSync(log, text);
    buffer += text;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (/^\[fixture\] analyze #\d+ mode=/.test(line)) { state.count++; console.log(line); }
      for (const marker of ready) if (line.includes(marker)) seen.add(marker);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (text) => { state.error += text; appendFileSync(log, text); });
  state.ended = new Promise((done) => {
    child.once('error', (error) => { state.error += error.message; state.alive = false; children.delete(state); done(); });
    child.once('close', () => { state.alive = false; children.delete(state); done(); });
  });
  return { state, ready: async () => {
    const deadline = Date.now() + 10_000;
    while (state.alive && Date.now() < deadline) {
      if (seen.size === ready.length) return state;
      await delay(50);
    }
    throw new Error(`Fixture failed to start: ${args.join(' ')}. ${state.error}. Check ${log}; do not stop unrelated processes.`);
  } };
}
async function stop(state) {
  if (!state?.alive) return;
  state.child.kill();
  await Promise.race([state.ended, delay(2500)]);
  if (state.alive) {
    state.child.kill('SIGKILL');
    await Promise.race([state.ended, delay(2500)]);
  }
  if (state.alive) throw new Error('Owned fixture process did not exit. Abort before switching modes.');
}
async function start(args, evidence, markers) { return startFixture(args, evidence, markers).ready(); }

async function run() {
  if (!process.stdin.isTTY) throw new Error('Run in an interactive terminal.');
  const manifest = join(root, '.output', 'firefox-mv2', 'manifest.json');
  const manifestBytes = readFileSync(manifest);
  checkManifest(JSON.parse(manifestBytes.toString('utf8')));
  const manifestSha256 = createHash('sha256').update(manifestBytes).digest('hex');
  assert.ok(existsSync(join(root, '.output', 'firefox-mv2', 'popup.html')));
  const commit = execFileSync('git', ['--no-pager', 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const evidence = mkdtempSync(join(tmpdir(), 'phishguard-bvr003-'));
  const profile = join(evidence, 'firefox-profile');
  mkdirSync(profile);
  const resultPath = join(evidence, 'browser-results.json');
  const report = { schemaVersion: 1, commit, browser: 'Firefox', browserVersion: '', manifestSha256, extensionId: geckoId, method: 'operator-observed toolbar popup + fixture counters', status: 'INCOMPLETE', cases: [] };
  const save = () => writeFileSync(resultPath, `${JSON.stringify(report, null, 2)}\n`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = (question) => new Promise((yes, no) => {
    if (rl.closed) return no(new Error('Input closed; validation incomplete.'));
    const closed = () => no(new Error('Input closed; validation incomplete.'));
    rl.once('close', closed);
    rl.question(question, (value) => { rl.removeListener('close', closed); yes(value.trim()); });
  });
  let api;
  let interrupted = false;
  const interrupt = () => { interrupted = true; rl.close(); };
  process.once('SIGINT', interrupt);
  rl.once('SIGINT', interrupt);
  const active = () => { if (interrupted) throw new Error('Interrupted; validation incomplete.'); };
  save();
  console.log(`Evidence: ${evidence}\nFresh browser profile: ${profile}\nLoad unpacked: ${resolve(root, '.output', 'firefox-mv2')}`);
  try {
    const pages = await start(['pages'], evidence, [`Fixture page: ${A.slice(0, -1)}`, `Fixture page: ${B.slice(0, -1)}`]);
    active();
    api = await start(['api', 'ok'], evidence, ['mode=ok']);
    console.log('\nOpen Firefox in the NEW separate profile below, not your personal profile.');
    console.log('In another PowerShell terminal, run (adjust Firefox path if needed):');
    console.log(`$profile = '${profile.replaceAll("'", "''")}'`);
    console.log("$firefox = Join-Path $env:ProgramFiles 'Mozilla Firefox\\firefox.exe'");
    console.log(`& $firefox -no-remote -profile "$profile" 'about:debugging#/runtime/this-firefox'`);
    console.log('In about:debugging, select This Firefox > Load Temporary Add-on and select:');
    console.log(manifest);
    console.log('Verify the extension ID, use no account, pin its toolbar icon and disable both automatic analysis options BEFORE opening a fixture page.');
    console.log('In about:support, verify that Profile Folder is the exact isolated profile printed above. Do not restart Firefox or reload the add-on during the suite.');
    console.log('Use only the two local fixture pages. If setup is not possible, type ABORT.');
    report.browserVersion = await ask('Enter Firefox version (e.g. 140.0 or 140.7.0esr) from about:support: ');
    if (!isSupportedVersion(report.browserVersion)) throw new Error('Firefox 140+ required by manifest, or setup aborted.');
    if ((await ask('Isolated profile, correct add-on ID and both automatic options OFF? Type READY: ')).toUpperCase() !== 'READY') throw new Error('Browser setup not confirmed.');
    if (api.count !== 0) throw new Error('Unexpected API requests during setup. Start again with a fresh test profile.');
    save();
    for (const c of cases) {
      active();
      await stop(api); api = undefined;
      if (c.wait) { console.log(`Cooldown isolation: ${c.wait / 1000}s.`); await delay(c.wait); active(); }
      if (!pages.alive) throw new Error('Page fixture exited unexpectedly.');
      if (c.mode !== 'offline') api = await start(['api', c.mode], evidence, [`mode=${c.mode}`]);
      console.log(`\n${c.id} | ${c.mode}\n${c.instructions}`);
      let observed;
      do { observed = (await ask('Observed outcome [PASS/FAIL/BLOCKED]: ')).toUpperCase(); }
      while (!['PASS', 'FAIL', 'BLOCKED'].includes(observed));
      // Allow stdout events already in transit to be delivered before sampling.
      await delay(150); active();
      const count = api?.count ?? 0;
      const alive = pages.alive && (api?.alive ?? true);
      const status = outcome(observed, c.count, count, alive);
      report.cases.push({ id: c.id, mode: c.mode, operator: observed, expectedAcceptedRequests: c.count, acceptedRequests: count, fixtureAlive: alive, status });
      save();
      console.log(`[${status}] ${c.id}: accepted requests ${count}/${c.count}`);
      if (status !== 'PASS') { console.log('Stopping at first failed/blocked case to avoid cascading results.'); break; }
    }
    report.status = report.cases.length === cases.length && report.cases.every((c) => c.status === 'PASS') ? 'PASS' : 'INCOMPLETE';
    save();
    console.log(`[${report.status}] BVR-003 browser-assisted validation. Evidence: ${resultPath}`);
    if (report.status !== 'PASS') process.exitCode = 1;
  } finally {
    rl.close();
    process.removeListener('SIGINT', interrupt);
    await Promise.all([...children].map(stop));
    console.log(`Close only the dedicated test browser yourself. Evidence/profile retained: ${evidence}`);
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--self-test') selfTest();
else if (args.length === 0) run().catch((error) => { console.error(error.message); process.exitCode = 1; });
else { console.error('Usage: firefox.mjs [--self-test]'); process.exitCode = 1; }
