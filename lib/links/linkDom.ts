import { normalizeOrigin } from '../analysis/normalizeOrigin';
import type { LinkVerdict } from './linkWarning';
import { hasLocalWarning, inspectDestination } from './destinationSignals';
import { MAX_PAGE_LINKS, MAX_PAGE_ORIGINS } from './linkBatch';

export interface PageLink {
  anchor: HTMLAnchorElement;
  origin: string;
}
export function visibleLink(anchor: HTMLAnchorElement): boolean {
  if (!anchor.isConnected || anchor.closest('[hidden]') || anchor.hasAttribute('download'))
    return false;
  if (
    typeof anchor.checkVisibility === 'function' &&
    !anchor.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  )
    return false;
  const rect = anchor.getBoundingClientRect();
  const style = anchor.ownerDocument.defaultView?.getComputedStyle(anchor);
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    style?.visibility !== 'hidden' &&
    style?.display !== 'none' &&
    style?.opacity !== '0'
  );
}
export function collectPageLinks(
  document: Document,
  exclusions: readonly string[],
  visible: (anchor: HTMLAnchorElement) => boolean = visibleLink,
): PageLink[] {
  const result: PageLink[] = [];
  const origins = new Set<string>();
  let visited = 0;
  for (const anchor of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (++visited > 2000 || result.length >= MAX_PAGE_LINKS) break;
    if (!visible(anchor)) continue;
    const parsed = normalizeOrigin(anchor.href);
    if (!parsed.ok || exclusions.includes(parsed.origin)) continue;
    if (!origins.has(parsed.origin) && origins.size >= MAX_PAGE_ORIGINS) continue;
    origins.add(parsed.origin);
    result.push({ anchor, origin: parsed.origin });
  }
  return result;
}
/** Per-anchor observation; model results remain cached by origin, not link text. */
export function destinationVerdict(link: PageLink, model?: LinkVerdict): LinkVerdict | undefined {
  const parsed = normalizeOrigin(link.anchor.href);
  if (!parsed.ok || parsed.origin !== link.origin) return;
  const signals = inspectDestination(link.anchor.href, link.anchor.innerText ?? '');
  if (model) return { ...model, signals };
  return hasLocalWarning(signals) ? { origin: link.origin, signals } : undefined;
}
export function modelVerdict(value: unknown) {
  if (!value || typeof value !== 'object') return;
  const item = value as Record<string, unknown>;
  if (typeof item.origin !== 'string' || !item.reply || typeof item.reply !== 'object') return;
  const reply = item.reply as Record<string, unknown>;
  if (reply.ok !== true || !reply.result || typeof reply.result !== 'object') return;
  const result = reply.result as Record<string, unknown>;
  const parsed = typeof result.url === 'string' && normalizeOrigin(result.url);
  if (
    !parsed ||
    !parsed.ok ||
    parsed.origin !== item.origin ||
    (result.prediction !== 'potential_phishing' && result.prediction !== 'not_flagged') ||
    typeof result.phishing_score !== 'number' ||
    !Number.isFinite(result.phishing_score) ||
    result.phishing_score < 0 ||
    result.phishing_score > 1
  )
    return;
  if (
    typeof result.threshold !== 'number' ||
    !Number.isFinite(result.threshold) ||
    result.threshold < 0 ||
    result.threshold > 1
  )
    return;
  return {
    origin: parsed.origin,
    score: result.phishing_score,
    threshold: result.threshold,
    flagged: result.prediction === 'potential_phishing',
  };
}
export function flaggedVerdict(value: unknown): LinkVerdict | undefined {
  const model = modelVerdict(value);
  if (!model?.flagged) return;
  return { origin: model.origin, score: model.score, threshold: model.threshold };
}
