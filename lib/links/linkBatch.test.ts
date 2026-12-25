import { describe, expect, it, vi } from 'vitest';
import { AnalysisCoordinator } from '../analysis/analysisCoordinator';
import { SessionCache } from '../analysis/sessionCache';
import { AnalysisApiError } from '../api/analysis';
import {
  analyzeLinkBatch,
  exclusionsFromStorage,
  LINK_BATCH_REQUEST,
  MAX_PAGE_ORIGINS,
  normalizedOrigins,
  parseLinkBatch,
} from './linkBatch';

const token = '44516835-8176-419c-8aef-62859f14bb87';
const result = (origin: string) => ({
  url: origin + '/',
  prediction: 'potential_phishing' as const,
  phishing_score: 0.9,
  threshold: 0.5,
  calibrated: false,
  model_version: 'fixture',
  features_analyzed: 10,
});

describe('page link queue', () => {
  it('deduplicates and strips private URL components and rejects unsafe protocols', () => {
    expect(
      normalizedOrigins([
        'https://user:pass@EXAMPLE.test/a?token=secret#frag',
        'https://example.test/other',
        'mailto:x@example.test',
        'javascript:alert(1)',
      ]),
    ).toEqual(['https://example.test']);
    expect(
      normalizedOrigins(Array.from({ length: 60 }, (_, i) => `https://${i}.example.test`)),
    ).toHaveLength(MAX_PAGE_ORIGINS);
    expect(exclusionsFromStorage(['https://example.test/private', 4])).toEqual([
      'https://example.test',
    ]);
  });
  it('rejects IPC requests containing unnormalized destinations or excessive batches', () => {
    for (const origin of [
      'https://example.test/path',
      'https://user@example.test',
      'https://example.test?x=1',
      'https://example.test#x',
      'ftp://example.test',
    ]) {
      expect(
        parseLinkBatch({ type: LINK_BATCH_REQUEST, token, origins: [origin] }),
      ).toBeUndefined();
    }
    expect(
      parseLinkBatch({
        type: LINK_BATCH_REQUEST,
        token,
        origins: ['https://example.test', 'https://example.test'],
      })?.origins,
    ).toEqual(['https://example.test']);
    expect(
      parseLinkBatch({
        type: LINK_BATCH_REQUEST,
        token,
        origins: Array(21).fill('https://example.test'),
      }),
    ).toBeUndefined();
  });
  it('shares session cache and does not create history entries', async () => {
    const analyzer = vi.fn(async (origin: string) => result(new URL(origin).origin));
    const coordinator = new AnalysisCoordinator(new SessionCache(), analyzer);
    const signal = new AbortController().signal;
    const batch = () =>
      analyzeLinkBatch(
        ['https://example.test', 'https://example.test/private'],
        (origin, s) => coordinator.analyze(origin, { signal: s }),
        signal,
        async () => true,
      );
    await batch();
    await batch();
    expect(analyzer).toHaveBeenCalledTimes(1);
    expect(analyzer.mock.calls[0]?.[0]).toBe('https://example.test/');
  });
  it('stops at API failure and never invents verdicts', async () => {
    const analyze = vi.fn(async () => {
      throw new AnalysisApiError('errors.connection');
    });
    const reply = await analyzeLinkBatch(
      ['https://one.test', 'https://two.test'],
      analyze,
      new AbortController().signal,
      async () => true,
    );
    expect(reply).toEqual({
      ok: true,
      items: [
        { origin: 'https://one.test', reply: { ok: false, translationKey: 'errors.connection' } },
      ],
    });
    expect(analyze).toHaveBeenCalledTimes(1);
  });
  it('does not send requests without live consent', async () => {
    const analyze = vi.fn();
    expect(
      await analyzeLinkBatch([], analyze, new AbortController().signal, async () => true),
    ).toEqual({ ok: true, items: [] });
    expect(
      await analyzeLinkBatch(
        ['https://one.test'],
        analyze,
        new AbortController().signal,
        async () => false,
      ),
    ).toEqual({ ok: false, translationKey: 'errors.unexpected' });
    expect(analyze).not.toHaveBeenCalled();
  });
});
