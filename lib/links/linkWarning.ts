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
  const brand = document.createElement('strong');
  brand.textContent = 'PhishGuard AI';
  brand.style.color = '#87e9d0';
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
