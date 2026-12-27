import { describe, expect, it, vi } from 'vitest';
import { collectPageLinks, destinationVerdict, flaggedVerdict } from './linkDom';
import { confirmDestination, destinationFor, linkReason } from './linkWarning';
import { MAX_PAGE_ORIGINS } from './linkBatch';

const anchor = (href: string, connected = true) =>
  ({ href, isConnected: connected, hasAttribute: () => false }) as unknown as HTMLAnchorElement;
const documentWith = (anchors: HTMLAnchorElement[]) =>
  ({ querySelectorAll: () => anchors }) as unknown as Document;
const verdict = { origin: 'https://suspicious.test', score: 0.9, threshold: 0.5 };

describe('defensive page-link view', () => {
  it('handles empty pages and scans only visible links without changing anchors', () => {
    expect(collectPageLinks(documentWith([]), [], () => true)).toEqual([]);
    const shown = anchor('https://suspicious.test/pay?secret=1#token');
    const hidden = anchor('https://hidden.test');
    const excluded = anchor('https://excluded.test/path');
    const original = shown.href;
    const links = collectPageLinks(
      documentWith([shown, hidden, excluded, anchor('mailto:a@test')]),
      ['https://excluded.test'],
      (a) => a !== hidden,
    );
    expect(links).toEqual([{ anchor: shown, origin: 'https://suspicious.test' }]);
    expect(shown.href).toBe(original);
  });
  it('bounds scanned origins and link count', () => {
    const links = collectPageLinks(
      documentWith(Array.from({ length: 200 }, (_, i) => anchor(`https://origin-${i}.test/path`))),
      [],
      () => true,
    );
    expect(links).toHaveLength(MAX_PAGE_ORIGINS);
  });
  it('only accepts a genuine flagged response, not an error or non-flagged result', () => {
    const item = {
      origin: verdict.origin,
      reply: {
        ok: true,
        result: {
          url: verdict.origin + '/',
          prediction: 'potential_phishing',
          phishing_score: 0.9,
          threshold: 0.5,
        },
      },
    };
    expect(flaggedVerdict(item)).toEqual(verdict);
    expect(
      flaggedVerdict({ ...item, reply: { ok: false, translationKey: 'errors.connection' } }),
    ).toBeUndefined();
    expect(
      flaggedVerdict({
        ...item,
        reply: { ok: true, result: { ...item.reply.result, prediction: 'not_flagged' } },
      }),
    ).toBeUndefined();
    expect(flaggedVerdict({ ...item, origin: 'https://different.test' })).toBeUndefined();
  });
  it('freezes clicked URL, navigates only on explicit confirm and rejects mutation', () => {
    const a = anchor(verdict.origin + '/path?query=1');
    const navigate = vi.fn();
    const original = destinationFor(a, verdict)!;
    expect(navigate).not.toHaveBeenCalled();
    expect(confirmDestination(a, verdict, original, navigate)).toBe(true);
    expect(navigate).toHaveBeenCalledWith(original);
    a.href = verdict.origin + '/other';
    expect(confirmDestination(a, verdict, original, navigate)).toBe(false);
    expect(navigate).toHaveBeenCalledTimes(1);
    a.href = 'javascript:void(0)';
    expect(destinationFor(a, verdict)).toBeUndefined();
  });
  it('describes the model verdict and threshold in ES and EN; no invented cause', () => {
    expect(linkReason(verdict, 'es')).toContain('90');
    expect(linkReason(verdict, 'es')).toContain('phishing');
    expect(linkReason(verdict, 'en')).toContain('threshold');
  });

  it('keeps observations per anchor even when the origin is shared', () => {
    const clean = Object.assign(anchor('https://example.test/one'), { innerText: 'Help' });
    const misleading = Object.assign(anchor('https://example.test/two?secret=1'), {
      innerText: 'https://other.test',
    });
    expect(destinationVerdict({ anchor: clean, origin: 'https://example.test' })).toBeUndefined();
    const local = destinationVerdict({ anchor: misleading, origin: 'https://example.test' });
    expect(local).toEqual({ origin: 'https://example.test', signals: ['textMismatch'] });
    expect(local?.score).toBeUndefined();
    expect(linkReason(local!, 'es')).toContain('no coincide');
    expect(linkReason(local!, 'en')).toContain('differs');
    const combined = destinationVerdict(
      { anchor: misleading, origin: 'https://example.test' },
      {
        origin: 'https://example.test',
        score: 0.9,
        threshold: 0.5,
      },
    );
    expect(linkReason(combined!, 'en')).toContain('threshold');
    expect(linkReason(combined!, 'en')).toContain('differs');
    misleading.href = 'https://other.test';
    expect(
      destinationVerdict({ anchor: misleading, origin: 'https://example.test' }),
    ).toBeUndefined();
  });
});
