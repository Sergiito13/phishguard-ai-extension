import assert from 'node:assert/strict';
import console from 'node:console';
import { fileURLToPath, URL } from 'node:url';
import { ESLint } from 'eslint';

const root = fileURLToPath(new URL('../../', import.meta.url));
const eslint = new ESLint({ cwd: root });
const privacyRules = new Set(['no-console', 'no-restricted-globals', 'no-restricted-properties']);
const cases = [
  ['background direct console', 'entrypoints/background.ts', 'console.warn("fixture");', 'no-console'],
  ['library console alias', 'lib/analysis/analysisCoordinator.ts', 'const sink = console; sink.warn("fixture");', 'no-restricted-globals'],
  ['popup window console', 'entrypoints/popup/components/LanguageSwitcher.tsx', 'window.console.warn("fixture");', 'no-restricted-properties'],
  ['i18n global console', 'i18n/index.ts', 'globalThis.console.debug("fixture");', 'no-restricted-properties'],
  ['content self console', 'entrypoints/phishguard-warning.content.ts', 'self.console.debug("fixture");', 'no-restricted-properties'],
  ['logger owns console', 'lib/diagnostics/privacyLogger.ts', 'console.warn("fixture");', null],
  ['tests may capture console', 'lib/diagnostics/privacyLogger.test.ts', 'console.warn("fixture");', null],
];

for (const [label, filePath, code, rule] of cases) {
  // lintText uses the real project config and supplied path without modifying that file.
  const [result] = await eslint.lintText(code, { filePath });
  assert.ok(result && result.messages.every((message) => !message.fatal), `${label}: lint configuration/parser failure`);
  if (rule) {
    assert.ok(
      result.messages.some((message) => message.ruleId === rule && message.severity === 2),
      `${label}: expected ${rule} error`,
    );
  } else {
    assert.ok(result.messages.every((message) => !privacyRules.has(message.ruleId)), `${label}: unexpected privacy lint error`);
  }
  console.log(`[PASS] privacy lint gate: ${label}`);
}
console.log(`[PASS] PRIV-006 privacy logging lint gate: ${cases.length} synthetic snippets; no file changes.`);
