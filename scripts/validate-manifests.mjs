import console from 'node:console';
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const chrome = JSON.parse(readFileSync('.output/chrome-mv3/manifest.json', 'utf8'));

const firefox = JSON.parse(readFileSync('.output/firefox-mv2/manifest.json', 'utf8'));

const warningOrigins = ['http://*/*', 'https://*/*'];
const apiOrigin = 'http://127.0.0.1:8000/*';

assert.equal(chrome.manifest_version, 3);
assert.equal(chrome.content_scripts, undefined);
assert.equal(firefox.content_scripts, undefined);
for (const target of ['chrome-mv3', 'firefox-mv2'])
  assert.ok(existsSync(`.output/${target}/content-scripts/phishguard-links.js`));
assert.equal(firefox.manifest_version, 2);

for (const origin of warningOrigins) {
  assert.ok(!chrome.permissions.includes(origin));
  assert.ok(!chrome.host_permissions.includes(origin));
  assert.ok(chrome.optional_host_permissions.includes(origin));

  assert.ok(!firefox.permissions.includes(origin));
  assert.ok(firefox.optional_permissions.includes(origin));
}

assert.ok(chrome.host_permissions.includes(apiOrigin));
assert.ok(firefox.permissions.includes(apiOrigin));

for (const manifest of [chrome, firefox]) {
  for (const permission of ['tabs', 'notifications', 'scripting']) {
    assert.ok(manifest.optional_permissions.includes(permission));
    assert.ok(!manifest.permissions.includes(permission));
  }
}

assert.equal(chrome.browser_specific_settings, undefined);

const gecko = firefox.browser_specific_settings.gecko;

assert.equal(gecko.id, 'phishguard-ai@sergiito13');
assert.equal(gecko.strict_min_version, '140.0');

assert.deepEqual(gecko.data_collection_permissions.required, ['browsingActivity']);

console.log('[PASS] Chrome MV3 manifest');
console.log('[PASS] Firefox MV2 manifest');
console.log('[PASS] Optional host permissions');
console.log('[PASS] Local API permissions');
console.log('[PASS] Firefox extension identity');
console.log('[PASS] Firefox data collection declaration');
console.log('All manifest validations passed.');
