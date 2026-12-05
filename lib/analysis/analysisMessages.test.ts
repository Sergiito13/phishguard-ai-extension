import { describe, expect, it } from 'vitest';
import { ANALYSIS_REQUEST, makeAnalysisMessage, parseAnalysisMessage } from './analysisMessages';

describe('analysis messages', () => {
  it('strips private URL components before messaging', () => {
    expect(makeAnalysisMessage('https://user:secret@example.com/path?token=x#hash')).toEqual({
      type: ANALYSIS_REQUEST,
      origin: 'https://example.com',
      forceRefresh: false,
    });
  });
  it('preserves explicit refresh', () => {
    expect(
      parseAnalysisMessage(makeAnalysisMessage('https://example.com', true))?.forceRefresh,
    ).toBe(true);
  });
  it('rejects unsupported URLs', () => {
    expect(makeAnalysisMessage('about:blank')).toBeUndefined();
  });
  it('rejects noncanonical origins', () => {
    expect(
      parseAnalysisMessage({
        type: ANALYSIS_REQUEST,
        origin: 'https://example.com/private',
        forceRefresh: false,
      }),
    ).toBeUndefined();
  });
  it('rejects malformed refresh flags', () => {
    expect(
      parseAnalysisMessage({
        type: ANALYSIS_REQUEST,
        origin: 'https://example.com',
        forceRefresh: 'true',
      }),
    ).toBeUndefined();
  });
  it('rejects unrelated messages', () => {
    expect(parseAnalysisMessage({ type: 'phishguard:history:clear' })).toBeUndefined();
  });
});
