import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import console from 'node:console';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('../', import.meta.url));
execFileSync(process.execPath, [join(root, 'scripts', 'generate-popup-locales.mjs'), '--check']);
const localeBundle = await readFile(join(root, 'public', 'locales', 'popup.json.gz'));
const weights = [400, 500, 600, 700];
const fontPackage = join(root, 'node_modules', '@fontsource', 'geist-sans');
const originalFlag = await readFile(
  join(root, 'node_modules', 'flag-icons', 'flags', '4x3', 'es.svg'),
);
const flag = await readFile(join(root, 'public', 'flags', 'es.webp'));
const flagBaseline = await readFile(join(root, 'assets', 'brand-source', 'es.png'));
const metadata = await sharp(flag).metadata();
assert.equal(metadata.format, 'webp');
assert.equal(metadata.width, 240);
assert.equal(metadata.height, 180);
assert.ok(flag.length < flagBaseline.length, 'Lossless WebP must be smaller than the prior PNG');
const pixels = await sharp(flag).ensureAlpha().raw().toBuffer();
const baselinePixels = await sharp(flagBaseline).ensureAlpha().raw().toBuffer();
const sourcePixels = await sharp(originalFlag)
  .resize(240, 180, { fit: 'fill' })
  .ensureAlpha()
  .raw()
  .toBuffer();
assert.ok(
  pixels.equals(baselinePixels) && pixels.equals(sourcePixels),
  'Every flag pixel must be unchanged',
);

for (const browser of ['chrome-mv3', 'firefox-mv2']) {
  const directory = join(root, '.output', browser);
  assert.ok(
    (await readFile(join(directory, 'locales', 'popup.json.gz'))).equals(localeBundle),
    browser + ': missing or changed local translations',
  );
  const assets = join(directory, 'assets');
  const entries = await readdir(assets);
  const fonts = entries.filter((name) => /\.(woff2?|ttf|otf)$/i.test(name));
  assert.equal(fonts.length, weights.length, `${browser}: unexpected font count`);
  assert.ok(
    fonts.every((name) => name.endsWith('.woff2')),
    `${browser}: legacy font format`,
  );
  let fontBytes = 0;
  for (const weight of weights) {
    const stem = `geist-sans-latin-${weight}-normal`;
    const matches = fonts.filter((name) => name.startsWith(`${stem}-`));
    assert.equal(matches.length, 1, `${browser}: missing or duplicate weight ${weight}`);
    const [compiled, original] = await Promise.all([
      readFile(join(assets, matches[0])),
      readFile(join(fontPackage, 'files', `${stem}.woff2`)),
    ]);
    assert.ok(compiled.equals(original), `${browser}: font bytes changed for ${weight}`);
    fontBytes += compiled.length;
  }
  assert.ok(
    !entries.some((name) => /^es(?:-[^/]+)?\.svg$/i.test(name)),
    `${browser}: original Spanish SVG still bundled`,
  );
  assert.ok(
    (await readFile(join(directory, 'flags', 'es.webp'))).equals(flag),
    `${browser}: missing or changed lossless WebP`,
  );
  for (const license of ['geist-sans.txt', 'flag-icons.txt']) {
    const text = await readFile(join(directory, 'licenses', license), 'utf8');
    assert.ok(text.trim().length > 0, `${browser}: missing license ${license}`);
  }
  console.log(
    `[PASS] ${browser}: four original WOFF2 fonts (${fontBytes} bytes), Spanish lossless WebP (${flag.length} bytes), licenses`,
  );
}
