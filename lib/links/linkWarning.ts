import { normalizeOrigin } from '../analysis/normalizeOrigin';
import { inPageAlert as esAlert, linkScan as es } from '../../i18n/locales/es.json';
import { inPageAlert as enAlert, linkScan as en } from '../../i18n/locales/en.json';

export interface LinkVerdict {
  origin: string;
  score: number;
  threshold: number;
}
export function strings(language: string) {
  return language.startsWith('es') ? { alert: esAlert, link: es } : { alert: enAlert, link: en };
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

/** Existing PhishGuard brand mark, rendered without loading a website asset. */
export function linkBrand(size = 18): HTMLSpanElement {
  const brand = document.createElement('span');
  brand.style.cssText =
    'display:inline-flex;align-items:center;gap:5px;color:#87e9d0;font-weight:700;white-space:nowrap;letter-spacing:-.02em;';
  const ns = 'http://www.w3.org/2000/svg';
  const logo = document.createElementNS(ns, 'svg');
  logo.setAttribute('viewBox', '0 0 80 80');
  logo.setAttribute('aria-hidden', 'true');
  logo.style.cssText = 'flex:none;width:' + size + 'px;height:' + size + 'px;fill:currentColor;';
  for (const d of [
    'M 10.8 43.2 L 41.2 12.8 Q 43.6 10.4 47.1 10.4 H 71.0 Q 75.2 10.4 72.4 15.0 L 55.8 31.6 H 47.4 L 30.8 48.2 H 15.0 Q 9.6 48.2 10.8 43.2 Z',
    'M 11.7 64.8 L 27.5 49.0 H 35.9 L 52.4 32.5 H 68.2 Q 74.2 32.5 72.5 37.8 L 42.9 67.4 Q 40.4 70.2 36.9 70.2 H 16.1 Q 9.1 70.2 11.7 64.8 Z',
  ]) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    logo.append(path);
  }
  brand.append(logo, document.createTextNode('PhishGuard AI'));
  return brand;
}

export function linkBadge(language: string): HTMLSpanElement {
  const badge = document.createElement('span');
  badge.style.cssText =
    'position:absolute;display:inline-flex;align-items:center;gap:7px;background:#0a2423;color:#f17c84;border:1px solid #f17c84;border-radius:6px;padding:3px 7px;box-shadow:0 3px 10px #0003;font:700 11px/1.3 "Geist Sans",Inter,system-ui,sans-serif;white-space:nowrap;pointer-events:none;';
  const verdict = document.createElement('span');
  verdict.style.cssText = 'border-left:1px solid #f17c8460;padding-left:7px;';
  verdict.textContent = strings(language).link.badge;
  badge.append(linkBrand(14), verdict);
  return badge;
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
  const panel = document.createElement('section');
  panel.setAttribute('role', 'alertdialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', alert.title);
  panel.style.cssText =
    'width:min(420px,100%);box-sizing:border-box;background:#0a2423;border:1px solid #f17c84;border-top:4px solid #f17c84;border-radius:17px;padding:22px;box-shadow:0 16px 42px #0008;';
  const title = document.createElement('h2');
  title.textContent = alert.title;
  title.style.cssText = 'font-size:20px;margin:6px 0;color:#f3fbf9';
  const brand = linkBrand(26);
  brand.style.cssText +=
    'font-size:16px;padding-bottom:10px;border-bottom:1px solid #87e9d020;display:flex;';
  const domain = document.createElement('p');
  domain.textContent = verdict.origin;
  domain.style.cssText = 'color:#f17c84;overflow-wrap:anywhere;font-weight:700;';
  const reason = document.createElement('p');
  reason.textContent = linkReason(verdict, language);
  const advice = document.createElement('p');
  advice.textContent = alert.advice;
  advice.style.cssText = 'background:#f17c8417;padding:10px;border-radius:8px;';
  const note = document.createElement('p');
  note.textContent = `${alert.experimental} ${alert.disclaimer}`;
  note.style.cssText = 'color:#b6cbc6;font-size:12px;';
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:12px;justify-content:space-between;margin-top:18px';
  const cancel = document.createElement('button');
  const proceed = document.createElement('button');
  cancel.type = proceed.type = 'button';
  cancel.textContent = link.cancel;
  proceed.textContent = link.continue;
  cancel.style.cssText =
    'flex:1;background:#87e9d0;color:#071c1c;border:0;border-radius:9px;padding:10px;cursor:pointer;font:600 13px system-ui;';
  proceed.style.cssText =
    'flex:1;background:transparent;color:#f3fbf9;border:1px solid #f17c84;border-radius:9px;padding:10px;cursor:pointer;font:600 13px system-ui;';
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
  panel.append(brand, title, domain, reason, advice, note, actions);
  backdrop.append(panel);
  root.append(backdrop);
  cancel.focus();
  return () => close(false);
}
