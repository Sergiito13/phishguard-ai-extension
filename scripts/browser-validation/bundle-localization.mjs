import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

// ASCII canaries survive JSON escaping/minification. This is a build check,
// not a full runtime test of translations or warnings.
function localeMarkers(locale, dictionary) {
  return {
    alerts: [
      [`${locale}:notification`, dictionary.threatAlert.message],
      [`${locale}:in-page`, dictionary.inPageAlert.eyebrow],
    ],
    popup: [
      [`${locale}:website`, dictionary.website.loading],
      [`${locale}:api`, dictionary.settings.api.connected],
      [`${locale}:history`, dictionary.history.clear],
    ],
  };
}

function checkBundles(background, popup, markers) {
  const violations = [];
  for (const [label, marker] of markers.alerts) {
    if (!background.includes(marker)) violations.push(`Missing alert in background: ${label}`);
  }
  for (const [label, marker] of markers.popup) {
    if (background.includes(marker)) violations.push(`Popup text in background: ${label}`);
    if (!popup.includes(marker)) violations.push(`Missing popup text: ${label}`);
  }
  return violations;
}

function readJs(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) return readJs(file);
      return entry.isFile() && entry.name.endsWith('.js') ? [readFileSync(file, 'utf8')] : [];
    });
}

function selfTest() {
  const markers = {
    alerts: [['es:alert', 'TEST_ES_ALERT'], ['en:alert', 'TEST_EN_ALERT']],
    popup: [['es:popup', 'TEST_ES_POPUP'], ['en:popup', 'TEST_EN_POPUP']],
  };
  const alerts = 'TEST_ES_ALERT TEST_EN_ALERT';
  const popup = 'TEST_ES_POPUP TEST_EN_POPUP';
  assert.deepEqual(checkBundles(alerts, popup, markers), []);
  assert.deepEqual(checkBundles(alerts + ' TEST_EN_POPUP', popup, markers), ['Popup text in background: en:popup']);
  assert.deepEqual(checkBundles('TEST_ES_ALERT', popup, markers), ['Missing alert in background: en:alert']);
  assert.deepEqual(checkBundles(alerts, 'TEST_EN_POPUP', markers), ['Missing popup text: es:popup']);
  assert.equal(checkBundles('', '', markers).length, 4);
  console.log('[PASS] PRIV-005 bundle localization audit self-test (5 synthetic scenarios).');
}

function audit(output) {
  const markers = { alerts: [], popup: [] };
  for (const locale of ['es', 'en']) {
    const dictionary = JSON.parse(readFileSync(join(root, 'i18n', 'locales', `${locale}.json`), 'utf8'));
    const selected = localeMarkers(locale, dictionary);
    markers.alerts.push(...selected.alerts);
    markers.popup.push(...selected.popup);
  }
  for (const [label, marker] of [...markers.alerts, ...markers.popup]) {
    assert.ok(typeof marker === 'string' && marker.length > 4 && /^[\x20-\x7e]+$/.test(marker),
      `Expected nonempty ASCII marker for ${label}`);
  }

  const results = [];
  for (const browser of ['chrome-mv3', 'firefox-mv2']) {
    const directory = join(root, '.output', browser);
    const background = readFileSync(join(directory, 'background.js'), 'utf8');
    const popup = readJs(join(directory, 'chunks')).join('\n') + gunzipSync(readFileSync(join(directory, 'locales', 'popup.json.gz'))).toString('utf8');
    const violations = checkBundles(background, popup, markers);
    results.push({
      browser,
      backgroundBytes: Buffer.byteLength(background),
      alertMarkers: markers.alerts.length,
      popupMarkers: markers.popup.length,
      violations,
      status: violations.length ? 'FAIL' : 'PASS',
    });
  }
  writeFileSync(output, JSON.stringify({ schemaVersion: 1, phase: 'PRIV-005', results }, null, 2) + '\n');
  for (const result of results) {
    if (result.violations.length) console.error(`[FAIL] ${result.browser}: ${result.violations.join('; ')}`);
    else console.log(`[PASS] ${result.browser}: alert translations retained; popup-only markers absent from background (${result.backgroundBytes} B).`);
  }
  assert.ok(results.every((result) => result.status === 'PASS'), 'Bundle localization audit failed.');
}

const [mode, output] = process.argv.slice(2);
if (mode === '--self-test' && !output) selfTest();
else if (mode === 'audit' && output) audit(output);
else throw new Error('Usage: bun scripts/browser-validation/bundle-localization.mjs --self-test | audit <evidence.json>');
