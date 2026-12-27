import { normalizeOrigin } from '../analysis/normalizeOrigin';

/** Local, bounded observations, never a remote model input or proof of fraud. */
export type DestinationSignal =
  | 'textMismatch'
  | 'brandMismatch'
  | 'brandImitation'
  | 'internationalDomain'
  | 'hiddenDestination'
  | 'sharedHosting';

const brands = [
  { name: 'google', domains: ['google.com', 'google.es'] },
  {
    name: 'microsoft',
    domains: ['microsoft.com', 'microsoftonline.com', 'live.com', 'office.com'],
  },
  { name: 'paypal', domains: ['paypal.com', 'paypal.es'] },
  { name: 'apple', domains: ['apple.com', 'icloud.com'] },
  { name: 'amazon', domains: ['amazon.com', 'amazon.es', 'amazon.co.uk'] },
] as const;
const shorteners = ['bit.ly', 'tinyurl.com', 't.co', 'ow.ly', 'is.gd', 'cutt.ly', 'rebrand.ly'];
const sharedHosts = ['sites.google.com', 'github.com', 'docs.google.com', 'notion.site'];

const hostName = (host: string) => host.toLowerCase().replace(/\.$/, '');
const within = (host: string, domain: string) => host === domain || host.endsWith('.' + domain);
const related = (a: string, b: string) => within(a, b) || within(b, a);

function visibleHost(text: string): string | undefined {
  const value = text.trim();
  if (!/^(?:https?:\/\/|www\.|[\w-]+\.[a-z]{2,}(?:[/:?#]|$))/i.test(value)) return;
  if (/\s/.test(value)) return;
  const parsed = normalizeOrigin(/^https?:\/\//i.test(value) ? value : 'https://' + value);
  return parsed.ok ? hostName(parsed.hostname) : undefined;
}

/** Conservative similarity: adjacent insertion, deletion or substitution. */
function nearBrand(label: string, brand: string): boolean {
  if (label === brand) return false;
  if (Math.abs(label.length - brand.length) > 1 || label.length < 4) return false;
  let a = 0;
  let b = 0;
  let edits = 0;
  while (a < label.length && b < brand.length) {
    if (label[a] === brand[b]) {
      a++;
      b++;
    } else {
      if (++edits > 1) return false;
      if (label.length >= brand.length) a++;
      if (label.length <= brand.length) b++;
    }
  }
  return edits + label.length - a + brand.length - b <= 1;
}

export function inspectDestination(href: string, visibleText: string): DestinationSignal[] {
  const parsed = normalizeOrigin(href);
  if (!parsed.ok) return [];
  const host = hostName(parsed.hostname);
  const text = visibleText.slice(0, 256).trim();
  const shown = visibleHost(text);
  const signals = new Set<DestinationSignal>();
  if (shown && !related(shown, host)) signals.add('textMismatch');
  const labels = host.split('.');
  const brandText = text.toLowerCase();
  for (const brand of brands) {
    if (brand.domains.some((domain) => within(host, domain))) continue;
    if (brandText === brand.name) signals.add('brandMismatch');
    if (
      brand.domains.some(
        (domain) => host.startsWith(domain + '.') || host.includes('.' + domain + '.'),
      ) ||
      labels.slice(0, -1).some((label) => {
        const compact = label.replace(/-/g, '');
        return compact === brand.name || nearBrand(compact, brand.name);
      })
    )
      signals.add('brandImitation');
  }
  if (labels.some((label) => label.startsWith('xn--'))) signals.add('internationalDomain');
  if (
    shorteners.some((domain) => within(host, domain)) ||
    (within(host, 'google.com') && new URL(href).pathname === '/url')
  )
    signals.add('hiddenDestination');
  if (sharedHosts.some((domain) => within(host, domain))) signals.add('sharedHosting');
  return [...signals];
}

/** No local observation is presented as a model prediction. Shared hosting
 * alone is not actionable, because origin-only classification cannot see content. */
export function hasLocalWarning(signals: readonly DestinationSignal[]): boolean {
  return signals.some((signal) => signal !== 'sharedHosting');
}
