import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { collectPopupGraph, modulePreloadRoots } from './popupGraph';

function filesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesIn(path) : entry.isFile() ? [path] : [];
  });
}

export function measureBundle(directory: string) {
  const files = filesIn(directory)
    .map((path) => {
      const content = readFileSync(path);
      return {
        path: relative(directory, path).replace(/\\/g, '/'),
        bytes: content.length,
        gzipBytes: gzipSync(content, { level: 9 }).length,
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
  const sum = (selected: typeof files) => selected.reduce((total, file) => total + file.bytes, 0);
  const popupHtml = readFileSync(join(directory, 'popup.html'), 'utf8');
  const scripts = [...popupHtml.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map((match) => {
    const source = match[1];

    if (!source) {
      throw new Error('Invalid popup script source');
    }

    return source.replace(/^\.?\//, '');
  });
  const popupEntries = files.filter((file) => scripts.includes(file.path));
  if (
    !popupEntries.length ||
    scripts.some((script) => !files.some((file) => file.path === script))
  ) {
    throw new Error(`Missing popup entry scripts in ${directory}; rebuild both browsers.`);
  }
  const available = new Map(files.map((file) => [file.path, file]));
  const startupPaths = collectPopupGraph([...scripts, ...modulePreloadRoots(popupHtml)], (path) => {
    if (!available.has(path)) throw new Error(`Missing popup startup script: ${path}`);
    return readFileSync(join(directory, path), 'utf8');
  });
  const popupStartupFiles = files.filter((file) => startupPaths.includes(file.path));
  return {
    totalBytes: sum(files),
    linkScriptBytes: sum(
      files.filter((file) => file.path === 'content-scripts/phishguard-links.js'),
    ),
    backgroundBytes: sum(files.filter((file) => file.path === 'background.js')),
    javascriptBytes: sum(files.filter((file) => file.path.endsWith('.js'))),
    cssBytes: sum(files.filter((file) => file.path.endsWith('.css'))),
    fontBytes: sum(files.filter((file) => /\.(woff2?|ttf|otf)$/.test(file.path))),
    popupEntryBytes: sum(popupEntries),
    popupStartupBytes: sum(popupStartupFiles),
    popupStartupFiles,
    popupEntries,
    files,
  };
}
