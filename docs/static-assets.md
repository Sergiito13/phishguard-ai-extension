# Static assets

PERF-002 keeps the existing Geist Sans Latin faces at weights 400, 500, 600 and 700. The generated stylesheet preserves the font descriptors of the locked
Fontsource package, but references only its WOFF2 files. Chrome MV3 and the
supported Firefox versions support WOFF2. Fonts remain local to the extension.
The original WOFF2 binaries are not modified or duplicated in the repository.

The Spanish flag is rendered from `flag-icons/flags/4x3/es.svg` to a 240 × 180
PNG. Its largest displayed size is 30 × 23 CSS pixels. This is a fixed-resolution
raster, not a pixel-identical SVG at arbitrary zoom. The British flag remains SVG.
The original font and flag licenses are distributed under `public/licenses/`.

## Regenerate

Run after installing the locked dependencies, and when intentionally updating
these assets:

```sh
bun install --frozen-lockfile
bun run assets:generate
bunx prettier --write entrypoints/popup/styles/fonts.css
```

Commit the generated stylesheet, PNG and both license files. Normal development
and production builds use the committed files; no generation, network request,
extra permission or image processing is needed at runtime. Sharp is a build-only
package already present in the lockfile through WXT auto-icons; its existing
version is declared directly so the generation script does not rely on hoisting.

## Validate

```sh
bun run build
bun run build:firefox
bun run assets:validate
bun run benchmark
```

The validator checks both production directories for all four original WOFF2
files byte-for-byte, no legacy font files, the optimized flag and the licenses.
It is also run in CI after the production builds. Compare `fontBytes`, total
bundle size and `popupStartupBytes` with the original benchmark. Reduced package
bytes do not imply an equivalent improvement in popup startup time: browsers
previously loaded WOFF2 rather than both font formats when supported.

Visually check both languages, font weights, accents, the Spanish flag and
language menu at normal scale and increased browser zoom on Chrome and Firefox.
