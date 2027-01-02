import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from './locales/en.json';
import es from './locales/es.json';
import linkEn from '../lib/links/destination-en.json';
import linkEs from '../lib/links/destination-es.json';
import { bundledLocale } from './bundledLocale';

vi.mock('wxt/browser', () => ({
  browser: { runtime: { getURL: (path: string) => 'chrome-extension://fixture' + path } },
}));

afterEach(() => vi.unstubAllGlobals());

describe('packaged copy for background and link warnings', () => {
  it('only reads the fixed extension resource, retries local failure and preserves both real dictionaries', async () => {
    const bytes = Uint8Array.from(readFileSync('public/locales/popup.json.gz'));
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('local fixture unavailable'))
      .mockResolvedValueOnce(new Response(bytes));
    vi.stubGlobal('fetch', fetch);
    await expect(bundledLocale('es')).rejects.toThrow('local fixture unavailable');
    const spanish = await bundledLocale('es-ES');
    const english = await bundledLocale('en-US');
    expect(spanish.inPageAlert).toEqual(es.inPageAlert);
    expect(spanish.threatAlert).toEqual(es.threatAlert);
    expect(spanish.destinationCopy).toEqual(linkEs);
    expect(english.inPageAlert).toEqual(en.inPageAlert);
    expect(english.threatAlert).toEqual(en.threatAlert);
    expect(english.destinationCopy).toEqual(linkEn);
    expect(await bundledLocale('fr')).toBe(english);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith('chrome-extension://fixture/locales/popup.json.gz', {
      credentials: 'omit',
      redirect: 'error',
    });
  });
});
