import { normalizeOrigin } from '../analysis/normalizeOrigin';
import logoMarkup from '../../public/brand/phishguard-logo-dark.svg?raw';
import {
  inPageAlert as esAlert,
  linkScan as es,
  result as esResult,
} from '../../i18n/locales/es.json';
import {
  inPageAlert as enAlert,
  linkScan as en,
  result as enResult,
} from '../../i18n/locales/en.json';

export interface LinkVerdict {
  origin: string;
  score: number;
  threshold: number;
}
export function strings(language: string) {
  return language.startsWith('es')
    ? { alert: esAlert, link: es, result: esResult }
    : { alert: enAlert, link: en, result: enResult };
}
export function linkReason(verdict: LinkVerdict, language: string) {
  const { link } = strings(language);
  const locale = language.startsWith('es') ? 'es-ES' : 'en-GB';
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  return link.reason
    .replace('{{score}}', percent.format(verdict.score))
    .replace('{{threshold}}', percent.format(verdict.threshold));
}
export function destinationFor(
  anchor: HTMLAnchorElement,
  verdict: LinkVerdict,
): string | undefined {
  const parsed = normalizeOrigin(anchor.href);
  return anchor.isConnected &&
    !anchor.hasAttribute('download') &&
    parsed.ok &&
    parsed.origin === verdict.origin
    ? anchor.href
    : undefined;
}
export function eventAnchor(event: Event): HTMLAnchorElement | undefined {
  for (const node of event.composedPath()) {
    if (node instanceof HTMLAnchorElement && node.hasAttribute('href')) return node;
  }
}
/** The already-displayed URL must still be the same at confirmation time. */
export function confirmDestination(
  anchor: HTMLAnchorElement,
  verdict: LinkVerdict,
  original: string,
  navigate: (url: string) => void,
): boolean {
  if (destinationFor(anchor, verdict) !== original) return false;
  navigate(original);
  return true;
}

/**
 * Small versions of the existing popup analysis result and web classification
 * badge. The official wordmark is embedded from the original asset, rather
 * than fetched in a website context.
 */
export function linkBrand(width = 175): SVGElement {
  const logo = new DOMParser().parseFromString(logoMarkup, 'image/svg+xml').documentElement;
  const svg = document.importNode(logo, true) as unknown as SVGElement;
  svg.removeAttribute('aria-labelledby');
  svg.setAttribute('aria-label', 'PhishGuard AI');
  svg.style.cssText = 'display:block;flex:none;width:' + width + 'px;height:auto;';
  return svg;
}

const dangerSurface = 'rgba(241,124,132,.08)';
const dangerBorder = 'rgba(241,124,132,.25)';
// Same Iconoir-style warning triangle as the popup status icon.
function warningIcon(size: number) {
  const icon = document.createElement('span');
  icon.style.cssText =
    'display:grid;place-items:center;flex:none;color:#f17c84;border:1px solid ' +
    dangerBorder +
    ';background:' +
    dangerSurface +
    ';border-radius:12px;width:' +
    size +
    'px;height:' +
    size +
    'px;';
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText =
    'width:65%;height:65%;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;';
  const path = document.createElementNS(ns, 'path');
  path.setAttribute(
    'd',
    'M12 9v5m0 3h.01M10.3 3.9a2 2 0 0 1 3.4 0l8 13.5A2 2 0 0 1 20 20.5H4a2 2 0 0 1-1.7-3.1z',
  );
  svg.append(path);
  icon.append(svg);
  return icon;
}

export function linkBadge(language: string): HTMLSpanElement {
  const badge = document.createElement('span');
  badge.style.cssText =
    'position:absolute;display:inline-flex;align-items:center;gap:6px;background:#071c1c;border:1px solid rgba(135,233,208,.12);border-radius:99px;padding:2px 6px 2px 3px;box-shadow:0 2px 8px #0002;font:600 12px/1 "Geist Sans",system-ui,sans-serif;white-space:nowrap;pointer-events:none;';
  const verdict = document.createElement('span');
  // From the website's .classification-badge--danger.
  verdict.style.cssText =
    'display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border-radius:99px;background:rgba(255,109,121,.24);color:#ff9ca3;';
  verdict.textContent = strings(language).link.badge;
  badge.append(linkBrand(83), verdict);
  return badge;
}

/** The popup's result banner, site and score adapted to the inline card. */
export function linkResultCard(verdict: LinkVerdict, language: string): HTMLElement {
  const { alert, result } = strings(language);
  const card = document.createElement('section');
  card.style.cssText =
    'display:grid;gap:8px;box-sizing:border-box;padding:14px;background:radial-gradient(ellipse at 85% 0%,rgba(66,198,173,.08),transparent 55%),#071c1c;color:#f3fbf9;border:1px solid rgba(135,233,208,.24);border-radius:16px;box-shadow:0 12px 32px #0005;font:12px/1.45 "Geist Sans",system-ui,sans-serif;';
  const header = document.createElement('header');
  header.style.cssText = 'padding-bottom:8px;border-bottom:1px solid rgba(135,233,208,.12);';
  header.append(linkBrand());
  const domain = document.createElement('div');
  domain.style.cssText =
    'background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.09);border-radius:12px;padding:8px 10px;color:#f3fbf9;font-weight:600;overflow-wrap:anywhere;';
  domain.textContent = verdict.origin;
  const banner = document.createElement('div');
  banner.style.cssText =
    'display:flex;align-items:flex-start;gap:10px;padding:11px;border:1px solid ' +
    dangerBorder +
    ';border-radius:16px;background:' +
    dangerSurface +
    ';';
  const copy = document.createElement('div');
  const title = document.createElement('div');
  title.textContent = alert.title;
  title.style.cssText = 'font-weight:650;font-size:14px;line-height:1.3;color:#f3fbf9;';
  const reason = document.createElement('div');
  reason.textContent = result.phishingDescription;
  reason.style.cssText = 'color:#a0b9b3;font-size:11px;margin:4px 0;';
  const experimental = document.createElement('div');
  experimental.textContent = result.experimental;
  experimental.style.cssText = 'color:#f17c84;font-size:10px;';
  copy.append(title, reason, experimental);
  banner.append(warningIcon(35), copy);
  const overview = document.createElement('div');
  overview.style.cssText = 'display:flex;align-items:center;gap:14px;padding:2px 6px;';
  const ring = document.createElement('div');
  const progress = verdict.score * 100;
  ring.style.cssText =
    'width:72px;height:72px;flex:none;box-sizing:border-box;padding:6px;border-radius:50%;background:conic-gradient(#f17c84 ' +
    progress +
    '%,rgba(255,255,255,.08) ' +
    progress +
    '%);';
  const inner = document.createElement('div');
  inner.style.cssText =
    'display:grid;place-content:center;text-align:center;width:100%;height:100%;border-radius:50%;background:#0c2827;font-size:20px;font-weight:700;letter-spacing:-.04em;';
  const number = new Intl.NumberFormat(language.startsWith('es') ? 'es-ES' : 'en-GB', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  inner.textContent = number.format(verdict.score);
  ring.append(inner);
  const facts = document.createElement('div');
  facts.style.cssText = 'flex:1;color:#a0b9b3;font-size:11px;';
  const score = document.createElement('strong');
  score.textContent = alert.score;
  score.style.cssText = 'color:#f3fbf9;display:block;font-size:12px;';
  const threshold = document.createElement('div');
  threshold.textContent = result.threshold + ': ' + number.format(verdict.threshold);
  facts.append(score, threshold, document.createTextNode(alert.disclaimer));
  overview.append(ring, facts);
  card.append(header, domain, banner, overview);
  return card;
}

export function showLinkWarning(
  root: ShadowRoot,
  anchor: HTMLAnchorElement,
  verdict: LinkVerdict,
  language: string,
  newTab: boolean,
  stillEnabled: () => boolean,
): () => void {
  const destination = destinationFor(anchor, verdict);
  if (!destination) return () => undefined;
  const { alert, link } = strings(language);
  const previous = anchor;
  const backdrop = document.createElement('div');
  backdrop.style.cssText =
    'position:fixed;inset:0;display:grid;place-items:center;background:rgba(5,15,16,.62);pointer-events:auto;font:14px/1.5 system-ui;color:#f3fbf9;padding:16px;box-sizing:border-box;';
  const panel = linkResultCard(verdict, language);
  panel.setAttribute('role', 'alertdialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', alert.title);
  panel.style.cssText += 'width:min(380px,100%);max-height:calc(100vh - 32px);overflow:auto;';
  const advice = document.createElement('p');
  advice.textContent = alert.advice;
  advice.style.cssText =
    'margin:0;background:' +
    dangerSurface +
    ';border:1px solid ' +
    dangerBorder +
    ';padding:10px;border-radius:12px;color:#a0b9b3;font-size:11px;';
  const note = document.createElement('p');
  note.textContent = alert.experimental;
  note.style.cssText = 'color:#a0b9b3;font-size:10px;margin:0;';
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:12px;justify-content:space-between;margin-top:4px';
  const cancel = document.createElement('button');
  const proceed = document.createElement('button');
  cancel.type = proceed.type = 'button';
  cancel.textContent = link.cancel;
  proceed.textContent = link.continue;
  cancel.style.cssText =
    'flex:1;background:#87e9d0;color:#071c1c;border:0;border-radius:12px;padding:10px;cursor:pointer;font:600 13px system-ui;';
  proceed.style.cssText =
    'flex:1;background:transparent;color:#f3fbf9;border:1px solid #f17c84;border-radius:12px;padding:10px;cursor:pointer;font:600 13px system-ui;';
  function close(restore = true) {
    backdrop.remove();
    if (restore && previous.isConnected) previous.focus({ preventScroll: true });
  }
  cancel.onclick = () => close();
  proceed.onclick = () => {
    if (stillEnabled())
      confirmDestination(anchor, verdict, destination, (url) => {
        close(false);
        if (newTab) window.open(url, '_blank', 'noopener,noreferrer');
        else location.assign(url);
      });
    close(false);
  };
  backdrop.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      if (root.activeElement === cancel) proceed.focus();
      else cancel.focus();
    }
  });
  actions.append(cancel, proceed);
  panel.append(advice, note, actions);
  backdrop.append(panel);
  root.append(backdrop);
  cancel.focus();
  return () => close(false);
}
