import { describe, expect, it } from 'vitest';
import { normalizeOrigin } from './normalizeOrigin';

describe('normalizeOrigin', () => {
  it.each([
    ['https://example.com', 'https://example.com', 'example.com'],
    ['http://example.com', 'http://example.com', 'example.com'],
    ['https://EXAMPLE.COM', 'https://example.com', 'example.com'],
    ['https://example.com:8443', 'https://example.com:8443', 'example.com'],
    ['https://example.com:443', 'https://example.com', 'example.com'],
    ['https://mail.example.com', 'https://mail.example.com', 'mail.example.com'],
    ['http://127.0.0.1:8000', 'http://127.0.0.1:8000', '127.0.0.1'],
  ])('normalizes %s', (url, origin, hostname) => {
    expect(normalizeOrigin(url)).toEqual({ ok: true, origin, hostname, requestUrl: `${origin}/` });
  });

  it.each([
    'https://example.com/private/account',
    'https://example.com/?token=secret',
    'https://example.com/#private-section',
    'https://user:password@example.com',
    'https://user:password@example.com/private?token=secret#section',
  ])('strips sensitive components from %s', (url) => {
    expect(normalizeOrigin(url)).toEqual(normalizeOrigin('https://example.com'));
  });

  it.each([
    ['http://example.com', 'https://example.com'],
    ['https://example.com', 'https://mail.example.com'],
    ['https://example.com:8443', 'https://example.com:9443'],
  ])('isolates %s from %s', (first, second) => {
    expect(normalizeOrigin(first)).not.toEqual(normalizeOrigin(second));
  });

  it.each(['', 'not-a-url', 'example.com', 'https://', '/relative/path'])(
    'rejects invalid URL %s',
    (url) => {
      expect(normalizeOrigin(url)).toEqual({ ok: false, reason: 'invalid_url' });
    },
  );

  it.each([
    'chrome://settings',
    'about:blank',
    'file:///document.pdf',
    'ftp://example.com',
    'javascript:alert(1)',
    'data:text/html,test',
    'chrome-extension://example/popup.html',
    'moz-extension://example/popup.html',
    'blob:https://example.com/123',
  ])('rejects unsupported URL %s', (url) => {
    expect(normalizeOrigin(url)).toEqual({ ok: false, reason: 'unsupported_protocol' });
  });
});
