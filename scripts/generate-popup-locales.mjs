import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import process from 'node:process';
import { URL } from 'node:url';

const root = new URL('../', import.meta.url);
const bundle = Object.fromEntries(
  ['es', 'en'].map((lang) => {
    const locale = JSON.parse(
      readFileSync(new URL('i18n/locales/' + lang + '.json', root), 'utf8'),
    );
    const signals = JSON.parse(
      readFileSync(new URL('lib/links/destination-' + lang + '.json', root), 'utf8'),
    );
    locale.protection.signals = signals.link.signals;
    locale.destinationCopy = signals;
    return [lang, { translation: locale }];
  }),
);
const destination = new URL('public/locales/popup.json.gz', root);
if (process.argv.includes('--check')) {
  assert.deepEqual(JSON.parse(gunzipSync(readFileSync(destination)).toString('utf8')), bundle);
} else {
  mkdirSync(new URL('public/locales/', root), { recursive: true });
  writeFileSync(destination, gzipSync(JSON.stringify(bundle), { level: 9 }));
}
