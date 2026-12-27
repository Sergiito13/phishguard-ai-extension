import { describe, expect, it } from 'vitest';
import { hasLocalWarning, inspectDestination } from './destinationSignals';

describe('local link destination observations', () => {
  it('identifies displayed URLs that disagree with the actual domain', () => {
    expect(
      inspectDestination('https://destination.test/private?token=1#x', 'https://example.test'),
    ).toContain('textMismatch');
    expect(inspectDestination('https://sub.example.test/private', 'https://example.test')).toEqual(
      [],
    );
  });
  it('treats a known brand label on a different domain as a local observation', () => {
    expect(inspectDestination('https://destination.test', 'PayPal')).toContain('brandMismatch');
    expect(inspectDestination('https://www.paypal.com', 'PayPal')).toEqual([]);
  });
  it('checks suspected brand resemblance and deceptive domain boundaries', () => {
    expect(inspectDestination('https://pay-pal.test', 'Test')).toContain('brandImitation');
    expect(inspectDestination('https://paypal.com.example.test', 'Test')).toContain(
      'brandImitation',
    );
  });
  it('warns about international domains and hidden destinations without resolving them', () => {
    expect(inspectDestination('https://xn--bcher-kva.test', 'Example')).toContain(
      'internationalDomain',
    );
    expect(inspectDestination('https://google.com/url?private=1', 'Example')).toContain(
      'hiddenDestination',
    );
    expect(inspectDestination('https://bit.ly/example?private=1', 'Example')).toContain(
      'hiddenDestination',
    );
  });
  it('does not classify a shared hosting site merely because of its provider', () => {
    const signals = inspectDestination('https://sites.google.com/view/private', 'Learn more');
    expect(signals).toEqual(['sharedHosting']);
    expect(hasLocalWarning(signals)).toBe(false);
  });
  it('leaves clean and unsupported links alone', () => {
    expect(inspectDestination('https://example.test', 'Help')).toEqual([]);
    expect(inspectDestination('mailto:nobody@example.test', 'Email')).toEqual([]);
    expect(hasLocalWarning([])).toBe(false);
  });
});
