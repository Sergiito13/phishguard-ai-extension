import { posix } from 'node:path';
import * as ts from 'typescript';

/** Resolve only packaged JavaScript modules; fail rather than undercount unknown imports. */
function resolveModule(source: string, importer: string): string {
  if (!source.startsWith('.') && !source.startsWith('/')) {
    throw new Error(`Unexpected static import ${source} in ${importer}`);
  }
  const path = posix.normalize(
    source.startsWith('/') ? source.slice(1) : posix.join(posix.dirname(importer), source),
  );
  if (path.startsWith('../') || !/\.m?js$/.test(path)) {
    throw new Error(`Unsupported static import ${source} in ${importer}`);
  }
  return path;
}

/** Follow static ES imports and re-exports, not import() calls in lazy views. */
export function collectPopupGraph(roots: string[], readScript: (path: string) => string): string[] {
  const visited = new Set<string>();
  const pending = [...roots];
  while (pending.length > 0) {
    const path = pending.pop();
    if (path === undefined || visited.has(path)) continue;
    visited.add(path);
    const source = ts.createSourceFile(
      path,
      readScript(path),
      ts.ScriptTarget.Latest,
      false,
      ts.ScriptKind.JS,
    );
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier;
      if (specifier && ts.isStringLiteral(specifier)) {
        pending.push(resolveModule(specifier.text, path));
      }
    }
  }
  return [...visited].sort();
}

/** Vite can additionally request modulepreload roots through generated HTML. */
export function modulePreloadRoots(html: string): string[] {
  const roots: string[] = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\brel\s*=\s*["']modulepreload["']/i.test(tag)) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href || /^[a-z]+:|^\/\//i.test(href)) throw new Error('Invalid modulepreload href');
    roots.push(resolveModule(href.startsWith('/') ? href : `./${href}`, 'popup.html'));
  }
  return roots;
}
