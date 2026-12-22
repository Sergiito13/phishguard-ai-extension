import assert from 'node:assert/strict';
import console from 'node:console';
import {
  AUTO_ANALYZE_ON_OPEN_KEY as AUTO,
  BACKGROUND_ANALYSIS_ENABLED_KEY as BACKGROUND,
  THREAT_NOTIFICATIONS_ENABLED_KEY as NOTIFICATIONS,
  IN_PAGE_WARNINGS_ENABLED_KEY as WARNINGS,
} from '../../lib/preferences/analysisPreferences';
import {
  createPreferencesRecovery,
  initialPreferencesState,
} from '../../lib/preferences/preferencesRecovery';
import { applyPermissionRevocation } from '../../lib/preferences/backgroundRequestPlan';
import { prepareAutomaticAnalysis } from '../../lib/analysis/backgroundPreparation';

type IO = Parameters<typeof createPreferencesRecovery>[0];
type Query = Parameters<IO['request']>[0];
type Preference = Parameters<ReturnType<typeof createPreferencesRecovery>['change']>[0];
const opts: Array<{ name: Preference; key: string; query: Query; denial: 'permissionDenied' | 'notificationsPermissionDenied' | 'inPagePermissionDenied'; cleanup: string }> = [
  { name: 'backgroundAnalysisEnabled', key: BACKGROUND, query: { permissions: ['tabs'] }, denial: 'permissionDenied', cleanup: 'stop' },
  { name: 'threatNotificationsEnabled', key: NOTIFICATIONS, query: { permissions: ['notifications'] }, denial: 'notificationsPermissionDenied', cleanup: 'clear' },
  { name: 'inPageWarningsEnabled', key: WARNINGS, query: { permissions: ['scripting'], origins: ['http://*/*', 'https://*/*'] }, denial: 'inPagePermissionDenied', cleanup: 'hide' },
];

function fixture(stored: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const prompts: Query[] = [];
  const checks: Query[] = [];
  const writes: Record<string, boolean>[] = [];
  const granted = new Set<string>();
  const entries = (query: Query) => [...query.permissions, ...(query.origins ?? [])];
  let allow = true;
  let state = initialPreferencesState;
  const io: IO = {
    async read() { calls.push('read'); return { ...stored }; },
    async contains(query) {
      calls.push('contains');
      checks.push(query);
      return entries(query).every((key) => granted.has(key));
    },
    async request(query) {
      calls.push('request');
      prompts.push(query);
      if (allow) for (const key of entries(query)) granted.add(key);
      return allow;
    },
    async write(changes) {
      calls.push('write');
      writes.push({ ...changes });
      Object.assign(stored, changes);
    },
  };
  const recover = () => createPreferencesRecovery(io, (value) => { state = value; });
  const effects = {
    stop: () => { calls.push('stop'); },
    hideWarnings: () => { calls.push('hide'); },
    clearNotifications: () => { calls.push('clear'); },
    write: io.write,
  };
  return {
    io, stored, calls, checks, prompts, writes, granted, entries, effects, recover,
    deny: () => { allow = false; },
    state: () => state,
  };
}
function deferred<T>() {
  // Avoid real browser APIs, timers and network calls in this test harness.
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

let passed = 0;
async function scenario(label: string, run: () => Promise<void>) {
  await run();
  passed++;
  console.log('[PASS] ' + label);
}

async function main() {
  await scenario('default opt-ins off; no permission checks or requests', async () => {
    const f = fixture();
    const recovery = f.recover();
    await recovery.load();
    assert.equal(f.state().status, 'ready');
    for (const opt of opts) assert.equal(f.state()[opt.name], false);
    assert.equal(f.state().autoAnalyzeOnOpen, false);
    assert.deepEqual(f.calls, ['read']);
    recovery.dispose();
  });
  await scenario('manual preference changes need no optional permission', async () => {
    const f = fixture();
    const recovery = f.recover();
    await recovery.load();
    await recovery.change('autoAnalyzeOnOpen', true);
    assert.equal(f.stored[AUTO], true);
    assert.deepEqual(f.calls, ['read', 'write']);
    await recovery.change('autoAnalyzeOnOpen', false);
    assert.equal(f.stored[AUTO], false);
    assert.equal(f.prompts.length, 0);
    recovery.dispose();
  });
  for (const opt of opts) {
    await scenario(opt.name + ' explicit grant requests exactly scoped permissions', async () => {
      const f = fixture();
      const recovery = f.recover();
      await recovery.load();
      await recovery.change(opt.name, true);
      assert.deepEqual(f.prompts, [opt.query]);
      assert.deepEqual(f.calls, ['read', 'request', 'write']);
      assert.deepEqual(f.writes, [{ [opt.key]: true }]);
      assert.equal(f.state()[opt.name], true);
      for (const other of opts.filter((item) => item.key !== opt.key)) {
        assert.equal(f.state()[other.name], false);
        assert.equal(f.stored[other.key], undefined);
      }
      await recovery.change(opt.name, false);
      assert.deepEqual(f.writes, [{ [opt.key]: true }, { [opt.key]: false }]);
      assert.equal(f.prompts.length, 1);
      recovery.dispose();
    });
    await scenario(opt.name + ' denied request leaves preference disabled', async () => {
      const f = fixture();
      f.deny();
      const recovery = f.recover();
      await recovery.load();
      await recovery.change(opt.name, true);
      assert.deepEqual(f.prompts, [opt.query]);
      assert.equal(f.state()[opt.denial], true);
      assert.equal(f.state()[opt.name], false);
      assert.equal(f.writes.length, 0);
      assert.equal(f.granted.size, 0);
      recovery.dispose();
    });
    await scenario(opt.name + ' simulated revocation cleans only affected opt-in', async () => {
      const stored = Object.fromEntries(opts.map(({ key }) => [key, true]));
      const f = fixture({ ...stored, [AUTO]: true });
      for (const item of opts) for (const permission of f.entries(item.query)) f.granted.add(permission);
      const old = f.recover();
      await old.load();
      old.dispose();
      for (const permission of f.entries(opt.query)) f.granted.delete(permission);
      f.calls.length = 0;
      await applyPermissionRevocation(opt.query, f.effects);
      assert.deepEqual(f.calls, [opt.cleanup, 'write']);
      assert.deepEqual(f.writes, [{ [opt.key]: false }]);
      const next = f.recover();
      await next.load();
      assert.equal(f.state()[opt.name], false);
      assert.equal(f.state().autoAnalyzeOnOpen, true);
      for (const item of opts.filter((entry) => entry.key !== opt.key)) assert.equal(f.state()[item.name], true);
      assert.equal(f.prompts.length, 0);
      assert.equal(f.writes.length, 1);
      next.dispose();
    });
  }
  await scenario('combined revocation stops immediately and batches preference repair', async () => {
    const f = fixture({ [BACKGROUND]: true, [NOTIFICATIONS]: true, [WARNINGS]: true });
    const pending = applyPermissionRevocation(
      { permissions: ['tabs', 'notifications', 'scripting'], origins: ['https://*/*'] },
      f.effects,
    );
    assert.deepEqual(f.calls, ['stop', 'write']);
    await pending;
    assert.deepEqual(f.writes, [{ [BACKGROUND]: false, [WARNINGS]: false, [NOTIFICATIONS]: false }]);
  });
  await scenario('partial host revocation disables warnings without requesting again', async () => {
    const f = fixture({ [WARNINGS]: true });
    f.granted.add('scripting');
    f.granted.add('http://*/*');
    const recovery = f.recover();
    await recovery.load();
    assert.equal(f.state().inPageWarningsEnabled, false);
    assert.deepEqual(f.writes, [{ [WARNINGS]: false }]);
    assert.deepEqual(f.checks, [{ permissions: ['scripting'], origins: ['http://*/*', 'https://*/*'] }]);
    assert.equal(f.prompts.length, 0);
    recovery.dispose();
  });
  await scenario('permission read error is not treated as consent; explicit retry repairs', async () => {
    const f = fixture({ [BACKGROUND]: true });
    const actual = f.io.contains;
    f.io.contains = async () => { throw new Error('simulated unavailable permission API'); };
    const recovery = f.recover();
    await recovery.load();
    assert.equal(f.state().status, 'error');
    assert.equal(f.writes.length, 0);
    await recovery.change('backgroundAnalysisEnabled', true);
    assert.equal(f.prompts.length, 0);
    f.io.contains = actual;
    await recovery.load();
    assert.equal(f.state().status, 'ready');
    assert.equal(f.state().backgroundAnalysisEnabled, false);
    assert.deepEqual(f.writes, [{ [BACKGROUND]: false }]);
    recovery.dispose();
  });
  await scenario('permission request rejection never replays automatically', async () => {
    const f = fixture();
    let requests = 0;
    f.io.request = async () => { requests++; throw new Error('simulated request failure'); };
    const recovery = f.recover();
    await recovery.load();
    await recovery.change('inPageWarningsEnabled', true);
    assert.equal(f.state().status, 'error');
    await recovery.load();
    assert.equal(f.state().status, 'ready');
    assert.equal(requests, 1);
    assert.equal(f.writes.length, 0);
    recovery.dispose();
  });
  await scenario('unauthorized automatic analysis does not prepare cache', async () => {
    let preparations = 0;
    const result = await prepareAutomaticAnalysis(() => true, async () => false, () => { preparations++; return undefined; });
    assert.equal(result, false);
    assert.equal(preparations, 0);
  });
  await scenario('automatic analysis rechecks consent after pending preparation', async () => {
    const gate = deferred<void>();
    let authorized = true;
    let checks = 0;
    const request = prepareAutomaticAnalysis(
      () => true,
      async () => { checks++; return authorized; },
      () => gate.promise,
    );
    await Promise.resolve();
    authorized = false;
    gate.resolve(undefined);
    assert.equal(await request, false);
    assert.equal(checks, 2);
  });
  assert.equal(passed, 17);
  console.log(`[PASS] BVR-005 permission lifecycle: ${passed}/17 simulated integration scenarios (no browser).`);
}

await main();
