import { browser } from 'wxt/browser';
import type en from './locales/en.json';
import type { LinkCopy } from '../lib/links/linkWarning';

type Locale = typeof en & { destinationCopy: LinkCopy };
type Bundle = Record<'es' | 'en', { translation: Locale }>;
let bundled: Promise<Bundle> | undefined;

/** Read the extension's existing packaged dictionary, never a page or API.
 * Cache in memory only; retry after a transient local-resource failure. */
export async function bundledLocale(language: string): Promise<Locale> {
  const bundle = await (bundled ??= (async () => {
    const response = await fetch(browser.runtime.getURL('/locales/popup.json.gz'), {
      credentials: 'omit',
      redirect: 'error',
    });
    if (!response.ok || !response.body) throw new Error('Missing local translations');
    return (await new Response(
      response.body.pipeThrough(new DecompressionStream('gzip')),
    ).json()) as Bundle;
  })().catch((error: unknown) => {
    bundled = undefined;
    throw error;
  }));
  return bundle[language.toLowerCase().startsWith('es') ? 'es' : 'en'].translation;
}
