import { describe, expect, it, vi } from 'vitest';
import { parseHistoryEntries, type AnalysisHistoryEntry } from './analysisHistory';

vi.mock('wxt/browser', () => ({ browser: {} }));

const entry: AnalysisHistoryEntry = {
  id: '1',
  origin: 'https://example.com',
  hostname: 'example.com',
  checkedAt: 1000,
  prediction: 'not_flagged',
  score: 0.1,
  modelVersion: 'v1',
};

describe('history schema', () => {
  it('rejects non-array storage values', () => {
    expect(parseHistoryEntries(null)).toEqual([]);
    expect(parseHistoryEntries({})).toEqual([]);
  });
  it('rejects unsafe origins and mismatched hostnames', () => {
    expect(
      parseHistoryEntries([
        { ...entry, origin: 'https://example.com/private' },
        { ...entry, hostname: 'other.example' },
        { ...entry, origin: 'file:///tmp/test' },
      ]),
    ).toEqual([]);
  });
  it('rejects invalid classifications and scores', () => {
    expect(
      parseHistoryEntries([
        { ...entry, prediction: 'safe' },
        { ...entry, score: -1 },
        { ...entry, score: NaN },
        { ...entry, score: 2 },
      ]),
    ).toEqual([]);
  });
  it('retains the newest equivalent classification', () => {
    const newer = { ...entry, id: '2', checkedAt: 2000 };
    expect(parseHistoryEntries([entry, newer])).toEqual([newer]);
  });
  it('preserves differing classifications', () => {
    const newer = { ...entry, id: '2', checkedAt: 2000, prediction: 'potential_phishing' };
    expect(parseHistoryEntries([entry, newer])).toEqual([newer, entry]);
  });
  it('limits valid records to the newest fifty', () => {
    const entries = Array.from({ length: 60 }, (_, i) => ({
      ...entry,
      id: String(i),
      origin: `https://host${i}.example`,
      hostname: `host${i}.example`,
      checkedAt: i,
    }));
    const parsed = parseHistoryEntries(entries);
    expect(parsed).toHaveLength(50);
    expect(parsed[0]?.id).toBe('59');
    expect(parsed[49]?.id).toBe('10');
  });
});
