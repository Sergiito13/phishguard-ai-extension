import assert from 'node:assert/strict';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const required = ['activeTab', 'storage'];
const optional = ['tabs', 'notifications', 'scripting'];
const api = 'http://127.0.0.1:8000/*';
const warningOrigins = ['http://*/*', 'https://*/*'];
const configs = [
  { browser: 'Chromium', dir: 'chrome-mv3', version: 3 },
  { browser: 'Firefox', dir: 'firefox-mv2', version: 2 },
];

function exactSet(actual, expected, label) {
  assert.ok(Array.isArray(actual) && actual.every((value) => typeof value === 'string'), label + ': expected a string array.');
  assert.deepEqual([...actual].sort(), [...expected].sort(), label + ': unexpected, missing or duplicate entry.');
}
function absent(manifest, key) {
  assert.equal(Object.hasOwn(manifest, key), false, key + ': must be absent.');
}
function pathIs(actual, expected, label) {
  assert.ok([expected, '/' + expected].includes(actual), label + ': unexpected entrypoint.');
}

function inspectManifest(manifest, config) {
  assert.ok(manifest && typeof manifest === 'object' && !Array.isArray(manifest));
  assert.equal(manifest.manifest_version, config.version);
  // Registration is runtime-only; no automatic injection from generated manifests.
  if (Object.hasOwn(manifest, 'content_scripts')) exactSet(manifest.content_scripts, [], 'content_scripts');
  absent(manifest, 'externally_connectable');
  absent(manifest, 'devtools_page');
  const summary = { browser: config.browser, version: config.version, requiredPermissions: required, optionalPermissions: optional, requiredHosts: [api], optionalHosts: warningOrigins, automaticContentScripts: 0 };
  if (config.version === 3) {
    exactSet(manifest.permissions, required, 'MV3 permissions');
    exactSet(manifest.optional_permissions, optional, 'MV3 optional_permissions');
    exactSet(manifest.host_permissions, [api], 'MV3 host_permissions');
    exactSet(manifest.optional_host_permissions, warningOrigins, 'MV3 optional_host_permissions');
    absent(manifest, 'browser_specific_settings');
    absent(manifest, 'browser_action');
    pathIs(manifest.action?.default_popup, 'popup.html', 'MV3 popup');
    pathIs(manifest.background?.service_worker, 'background.js', 'MV3 background');
    assert.equal(manifest.background?.scripts, undefined, 'MV3 must not use background scripts.');
  } else {
    exactSet(manifest.permissions, [...required, api], 'MV2 permissions');
    exactSet(manifest.optional_permissions, [...optional, ...warningOrigins], 'MV2 optional_permissions');
    absent(manifest, 'host_permissions');
    absent(manifest, 'optional_host_permissions');
    absent(manifest, 'action');
    pathIs(manifest.browser_action?.default_popup, 'popup.html', 'MV2 popup');
    assert.ok(Array.isArray(manifest.background?.scripts) && manifest.background.scripts.length === 1, 'Expected one MV2 background script.');
    pathIs(manifest.background.scripts[0], 'background.js', 'MV2 background');
    assert.equal(manifest.background?.service_worker, undefined, 'MV2 must not use service worker.');
    const gecko = manifest.browser_specific_settings?.gecko;
    assert.equal(gecko?.id, 'phishguard-ai@sergiito13');
    assert.equal(gecko?.strict_min_version, '140.0');
    exactSet(gecko?.data_collection_permissions?.required, ['browsingActivity'], 'Firefox data collection required');
    if (Object.hasOwn(gecko.data_collection_permissions, 'optional')) exactSet(gecko.data_collection_permissions.optional, [], 'Firefox data collection optional');
    summary.firefoxIdentity = gecko.id;
    summary.firefoxMinimumVersion = gecko.strict_min_version;
    summary.firefoxDataCollectionDeclaration = ['browsingActivity'];
  }
  return summary;
}

function exampleManifest(version) {
  const base = { manifest_version: version };
  if (version === 3) return {
    ...base, permissions: [...required], optional_permissions: [...optional],
    host_permissions: [api], optional_host_permissions: [...warningOrigins],
    background: { service_worker: 'background.js' }, action: { default_popup: 'popup.html' },
  };
  return {
    ...base, permissions: [...required, api], optional_permissions: [...optional, ...warningOrigins],
    background: { scripts: ['background.js'] }, browser_action: { default_popup: 'popup.html' },
    browser_specific_settings: { gecko: {
      id: 'phishguard-ai@sergiito13', strict_min_version: '140.0',
      data_collection_permissions: { required: ['browsingActivity'] },
    } },
  };
}

function selfTest() {
  let checks = 0;
  for (const config of configs) {
    const good = exampleManifest(config.version);
    inspectManifest(good, config);
    checks++;
    inspectManifest({ ...good, permissions: [...good.permissions].reverse(), content_scripts: [] }, config);
    checks++;
    const reject = (label, mutate) => {
      const bad = JSON.parse(JSON.stringify(good));
      mutate(bad);
      assert.throws(() => inspectManifest(bad, config), label);
      checks++;
    };
    reject('extra mandatory API permission', (m) => m.permissions.push('cookies'));
    reject('optional permission promoted', (m) => m.permissions.push('tabs'));
    reject('missing permission', (m) => m.permissions.shift());
    reject('duplicate permission', (m) => m.permissions.push(m.permissions[0]));
    reject('unknown optional permission', (m) => m.optional_permissions.push('history'));
    reject('missing optional permission', (m) => m.optional_permissions.shift());
    reject('unexpected required host', (m) => (m.host_permissions ?? m.permissions).push('https://example.test/*'));
    reject('wildcard required host', (m) => (m.host_permissions ?? m.permissions).push('<all_urls>'));
    reject('unexpected optional host', (m) => (m.optional_host_permissions ?? m.optional_permissions).push('https://example.test/*'));
    reject('missing local API host', (m) => {
      if (config.version === 3) m.host_permissions = [];
      else m.permissions = m.permissions.filter((p) => p !== api);
    });
    reject('static content script', (m) => { m.content_scripts = [{ matches: ['https://example.test/*'], js: ['script.js'] }]; });
    reject('external messaging', (m) => { m.externally_connectable = {}; });
    reject('developer page', (m) => { m.devtools_page = 'devtools.html'; });
    reject('wrong manifest version', (m) => { m.manifest_version = 1; });
    reject('wrong popup', (m) => { (m.action ?? m.browser_action).default_popup = 'unexpected.html'; });
    reject('wrong background API', (m) => { m.background = {}; });
    if (config.version === 3) {
      reject('MV2 action in MV3', (m) => { m.browser_action = {}; });
      reject('gecko settings in MV3', (m) => { m.browser_specific_settings = {}; });
    } else {
      reject('MV3 host fields in MV2', (m) => { m.host_permissions = []; });
      reject('MV3 action in MV2', (m) => { m.action = {}; });
      reject('different extension identity', (m) => { m.browser_specific_settings.gecko.id = 'test@example.test'; });
      reject('different minimum version', (m) => { m.browser_specific_settings.gecko.strict_min_version = '139.0'; });
      reject('broadened data collection', (m) => { m.browser_specific_settings.gecko.data_collection_permissions.required.push('other'); });
      reject('unexpected optional collection', (m) => { m.browser_specific_settings.gecko.data_collection_permissions.optional = ['other']; });
    }
  }
  console.log(`[PASS] BVR-005 manifest policy: ${checks} synthetic positive/negative checks (no browser).`);
}

function audit(output) {
  const builds = configs.map((config) => {
    try {
      const bytes = readFileSync(join(root, '.output', config.dir, 'manifest.json'));
      const manifest = JSON.parse(bytes.toString('utf8'));
      return { status: 'PASS', manifestSha256: createHash('sha256').update(bytes).digest('hex'), ...inspectManifest(manifest, config) };
    } catch (error) {
      return { status: 'FAIL', browser: config.browser, reason: error?.code ? 'Manifest missing or unreadable.' : error.message };
    }
  });
  const status = builds.every((entry) => entry.status === 'PASS') ? 'PASS' : 'FAIL';
  const report = { schemaVersion: 1, phase: 'BVR-005', scope: 'static generated manifest audit; no browser', status, builds };
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  for (const build of builds) console.log(`[${build.status}] ${build.browser} exact manifest policy${build.reason ? ': ' + build.reason : ''}`);
  console.log(`[${status}] BVR-005 static audit. Evidence: ${output}`);
  if (status !== 'PASS') process.exitCode = 1;
}

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--self-test') selfTest();
  else if (args.length === 2 && args[0] === 'audit') audit(resolve(args[1]));
  else throw new Error('Usage: permissions.mjs --self-test | audit <new-output-json>');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
