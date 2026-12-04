import { beforeEach, describe, expect, it } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { AnalysisCache, ANALYSIS_CACHE_TTL_MS, ANALYSIS_CACHE_LIMIT } from './analysisCache';

const A = 'https://example.com';
const B = 'https://other.example';
const C = 'https://third.example';
function result(url = A, overrides: Partial<AnalysisResponse> = {}): AnalysisResponse {
  return {
    url: `${url}/`,
    prediction: 'not_flagged',
    phishing_score: 0.1,
    threshold: 0.5,
    calibrated: false,
    model_version: 'test-v1',
    features_analyzed: 20,
    ...overrides,
  };
}

describe('AnalysisCache', () => {
  let now: number;
  let cache: AnalysisCache;
  beforeEach(() => {
    now = 1000;
    cache = new AnalysisCache(100, 2, () => now);
  });

  it('uses the intended defaults', () => {
    expect(ANALYSIS_CACHE_TTL_MS).toBe(600000);
    expect(ANALYSIS_CACHE_LIMIT).toBe(100);
  });
  it('returns undefined on a cache miss', () => expect(cache.get(A)).toBeUndefined());
  it('stores the complete response', () => {
    expect(cache.set(A, result())).toBe(true);
    expect(cache.get(A)).toEqual(result());
  });
  it('stores suspicious classifications', () => {
    const threat = result(A, { prediction: 'potential_phishing', phishing_score: 0.9 });
    cache.set(A, threat);
    expect(cache.get(A)).toEqual(threat);
  });
  it('normalizes paths and removes sensitive response URL components', () => {
    cache.set(`${A}/private?token=secret`, result(A, { url: `${A}/private?token=secret#x` }));
    expect(cache.get(`${A}/different`)).toEqual(result());
  });
  it.each(['http://example.com', 'https://example.com:8443', 'https://mail.example.com'])(
    'isolates %s',
    (url) => {
      cache.set(A, result());
      expect(cache.get(url)).toBeUndefined();
    },
  );
  it('expires exactly at TTL without extending on reads', () => {
    cache.set(A, result());
    now += 99;
    expect(cache.get(A)).toBeDefined();
    now += 1;
    expect(cache.get(A)).toBeUndefined();
    expect(cache.size).toBe(0);
  });
  it('refreshes TTL on replacement', () => {
    cache.set(A, result());
    now += 50;
    cache.set(A, result(A, { phishing_score: 0.2 }));
    now += 50;
    expect(cache.get(A)?.phishing_score).toBe(0.2);
    now += 50;
    expect(cache.get(A)).toBeUndefined();
  });
  it('evicts the least recently used entry', () => {
    cache.set(A, result());
    cache.set(B, result(B));
    cache.get(A);
    cache.set(C, result(C));
    expect(cache.get(B)).toBeUndefined();
    expect(cache.get(A)).toBeDefined();
    expect(cache.size).toBe(2);
  });
  it('prunes expired entries before eviction', () => {
    cache.set(A, result());
    now += 50;
    cache.set(B, result(B));
    now += 50;
    cache.set(C, result(C));
    expect(cache.get(A)).toBeUndefined();
    expect(cache.get(B)).toBeDefined();
    expect(cache.size).toBe(2);
  });
  it('invalidates an origin without affecting others', () => {
    cache.set(A, result());
    cache.set(B, result(B));
    expect(cache.invalidate(`${A}/path`)).toBe(true);
    expect(cache.get(A)).toBeUndefined();
    expect(cache.get(B)).toBeDefined();
  });
  it('clears all entries', () => {
    cache.set(A, result());
    cache.clear();
    expect(cache.size).toBe(0);
  });
  it('rejects invalid URLs and mismatched response origins', () => {
    expect(cache.set('about:blank', result())).toBe(false);
    expect(cache.set(A, result(B))).toBe(false);
    expect(cache.size).toBe(0);
  });
  it.each([NaN, Infinity, -0.1, 1.1])('rejects invalid score %s', (phishing_score) => {
    expect(cache.set(A, result(A, { phishing_score }))).toBe(false);
    expect(cache.size).toBe(0);
  });
  it('does not replace a valid result with invalid data', () => {
    cache.set(A, result());
    expect(cache.set(A, result(A, { threshold: NaN }))).toBe(false);
    expect(cache.get(A)).toEqual(result());
  });
  it('isolates caller mutations', () => {
    const original = result();
    cache.set(A, original);
    original.phishing_score = 0.9;
    const cached = cache.get(A)!;
    cached.phishing_score = 0.8;
    expect(cache.get(A)?.phishing_score).toBe(0.1);
  });
  it('enforces the default capacity', () => {
    const bounded = new AnalysisCache();
    for (let i = 0; i <= 100; i++) {
      const url = `https://site${i}.example`;
      bounded.set(url, result(url));
    }
    expect(bounded.size).toBe(100);
    expect(bounded.get('https://site0.example')).toBeUndefined();
  });
  it.each([
    [0, 1],
    [100, 0],
    [100, 1.5],
    [Infinity, 2],
  ])('rejects invalid configuration (%s, %s)', (ttl, limit) =>
    expect(() => new AnalysisCache(ttl, limit)).toThrow(RangeError),
  );
});
