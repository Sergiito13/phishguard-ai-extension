import { describe, expect, it } from 'vitest';
import {
  makeBoundAnalysisMessage,
  parseBoundAnalysisMessage,
  matchesNavigation,
  NavigationRevision,
} from './analysisContext';

const context = { tabId: 7, origin: 'https://example.com' };

describe('navigation context', () => {
  it('binds a request to a tab without transmitting private URL components', () => {
    const message = makeBoundAnalysisMessage(
      7,
      'https://user:secret@example.com/path?q=secret#fragment',
      true,
    );
    expect(message).toEqual({
      type: 'phishguard:analysis:request',
      tabId: 7,
      origin: context.origin,
      forceRefresh: true,
    });
    expect(parseBoundAnalysisMessage(message)).toEqual(message);
  });
  it.each([-1, 1.5, '7', undefined, Infinity])('rejects invalid tab identity %s', (tabId) => {
    expect(
      parseBoundAnalysisMessage({ ...makeBoundAnalysisMessage(7, context.origin), tabId }),
    ).toBeUndefined();
  });
  it('rejects unsupported URLs', () => {
    expect(makeBoundAnalysisMessage(7, 'about:blank')).toBeUndefined();
  });
  it('matches the same active tab and origin', () => {
    expect(
      matchesNavigation(context, { id: 7, active: true, url: 'https://example.com/other' }),
    ).toBe(true);
  });
  it('rejects a different tab even with the same origin', () => {
    expect(matchesNavigation(context, { id: 8, active: true, url: context.origin })).toBe(false);
  });
  it('rejects changed origin, inactive tab and missing tab', () => {
    expect(matchesNavigation(context, { id: 7, active: true, url: 'https://other.example' })).toBe(
      false,
    );
    expect(matchesNavigation(context, { id: 7, active: false, url: context.origin })).toBe(false);
    expect(matchesNavigation(context, undefined)).toBe(false);
  });
  it('discards an old tab query even if it finishes after the latest one', () => {
    const revision = new NavigationRevision();
    const a = revision.next();
    const b = revision.next();
    expect(revision.isCurrent(b)).toBe(true);
    expect(revision.isCurrent(a)).toBe(false);
  });
  it('invalidates A after A to B to A navigation', () => {
    const revision = new NavigationRevision();
    const a = revision.next();
    revision.next();
    const latest = revision.next();
    expect(revision.isCurrent(a)).toBe(false);
    expect(revision.isCurrent(latest)).toBe(true);
  });
});
