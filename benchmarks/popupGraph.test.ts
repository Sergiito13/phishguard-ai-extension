import { describe, expect, it } from 'vitest';
import { collectPopupGraph, modulePreloadRoots } from './popupGraph';

function reader(files: Record<string, string>) {
  return (path: string) => {
    const source = files[path];
    if (source === undefined) throw new Error(`Missing ${path}`);
    return source;
  };
}

describe('popup startup graph', () => {
  it('counts shared static dependencies once and ignores lazy imports', () => {
    const files = {
      'chunks/main.js':
        'import "./shared.js"; export { x } from "./reexport.js"; import("./lazy.js");',
      'chunks/shared.js': 'import "./main.js";',
      'chunks/reexport.js': 'import "./shared.js"; export const x = 1;',
    };
    expect(collectPopupGraph(['chunks/main.js'], reader(files))).toEqual([
      'chunks/main.js',
      'chunks/reexport.js',
      'chunks/shared.js',
    ]);
  });

  it('follows root-relative imports and ignores comments and strings', () => {
    const files = {
      'main.js': '/* import "./missing.js" */ import "/chunks/shared.js"; const s = "import bad";',
      'chunks/shared.js': '',
    };
    expect(collectPopupGraph(['main.js'], reader(files))).toEqual(['chunks/shared.js', 'main.js']);
  });

  it('rejects missing static dependencies', () => {
    expect(() =>
      collectPopupGraph(['main.js'], reader({ 'main.js': 'import "./missing.js";' })),
    ).toThrow('Missing');
  });

  it('rejects unexpected bare imports', () => {
    expect(() =>
      collectPopupGraph(['main.js'], reader({ 'main.js': 'import "external";' })),
    ).toThrow('Unexpected');
  });

  it('extracts modulepreloads regardless of attribute order', () => {
    expect(
      modulePreloadRoots(
        '<link href="/chunks/a.js" rel="modulepreload"><link rel="stylesheet" href="a.css"><link rel="modulepreload" href="./chunks/b.js">',
      ),
    ).toEqual(['chunks/a.js', 'chunks/b.js']);
  });

  it('rejects external preload roots', () => {
    expect(() =>
      modulePreloadRoots('<link rel="modulepreload" href="https://example.com/a.js">'),
    ).toThrow('Invalid');
  });
});
