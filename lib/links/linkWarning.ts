import type { DestinationSignal } from './destinationSignals';
import { normalizeOrigin } from '../analysis/normalizeOrigin';
import logoMarkup from '../../assets/brand-source/phishguard-icon-gradient.svg?raw';
import localEs from './destination-es.json';
import localEn from './destination-en.json';

export type LinkVerdict = { origin: string; signals?: readonly DestinationSignal[] } & (
  { score: number; threshold: number } | { score?: undefined; threshold?: undefined }
);
export type LinkCopy = typeof localEn;
export function strings(language: string) {
  return language.startsWith('es') ? localEs : localEn;
}
export function linkReason(verdict: LinkVerdict, language: string) {
  const { link } = strings(language);
  const locale = language.startsWith('es') ? 'es-ES' : 'en-GB';
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  const reasons = (verdict.signals ?? []).map((signal) => link.signals[signal]);
  if (verdict.score !== undefined)
    reasons.unshift(
      link.reason
        .replace('{{score}}', percent.format(verdict.score))
        .replace('{{threshold}}', percent.format(verdict.threshold)),
    );
  else reasons.unshift(link.localOnly);
  return reasons.join(' ');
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
export function linkBrand(width = 24): SVGElement {
  const logo = new DOMParser().parseFromString(logoMarkup, 'image/svg+xml').documentElement;
  const svg = document.importNode(logo, true) as unknown as SVGElement;
  svg.removeAttribute('aria-labelledby');
  svg.setAttribute('aria-label', 'PhishGuard AI');
  svg.style.cssText = 'display:block;flex:none;width:' + width + 'px;height:auto;';
  return svg;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text?: string) {
  const element = document.createElement(tag);
  element.style.cssText = css;
  if (text !== undefined) element.textContent = text;
  return element;
}
const dangerSurface = 'rgba(241,124,132,.08)';
const dangerBorder = 'rgba(241,124,132,.25)';
// Same Iconoir-style warning triangle as the popup status icon.
function warningIcon(size: number) {
  const icon = make(
    'span',
    'display:grid;place-items:center;flex:none;color:#f17c84;border:1px solid ' +
      dangerBorder +
      ';background:' +
      dangerSurface +
      ';border-radius:12px;width:' +
      size +
      'px;height:' +
      size +
      'px;',
  );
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

/**
 * The web background's rising curves, kept in the detail card.
 */
function waveShape(paths: readonly [string, string, string?][], viewBox: string): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
  for (const [d, fill, stroke] of paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', fill);
    if (stroke) {
      path.setAttribute('stroke', stroke);
      path.setAttribute('vector-effect', 'non-scaling-stroke');
    }
    svg.append(path);
  }
  return svg;
}

/**
 * Compact protection seal: the mark is drawn over the page, without adding
 * elements to the original link or changing its layout.
 */
export function linkBadge(copy: LinkCopy, localOnly = false): HTMLSpanElement {
  const badge = make('span', 'position:absolute;inset:0;pointer-events:none;');
  badge.setAttribute('data-phishguard-seal', '');
  const icon = make(
    'span',
    'position:absolute;display:grid;place-items:center;box-sizing:border-box;width:32px;height:32px;border-radius:11px;background:linear-gradient(145deg,#134b45,#071c1c);border:1px solid #87e9d044;box-shadow:0 3px 8px #082a2626;',
  );
  const symbol = linkBrand(24);

  const alert = make('span', '', '!');
  alert.setAttribute('aria-hidden', 'true');
  alert.style.cssText =
    'position:absolute;right:-4px;bottom:-3px;box-sizing:border-box;display:grid;place-items:center;width:16px;height:16px;background:#e77984;color:#fff;border:2px solid #f7faf9;border-radius:50%;font:800 10px/1 system-ui;';
  icon.append(symbol, alert);
  const caption = make(
    'span',
    'position:absolute;display:inline-flex;align-items:center;gap:4px;padding:1px 3px;border-radius:3px;background:#f7faf9e8;color:#a03946;font:650 11px/1.3 "Geist Sans",system-ui,sans-serif;white-space:nowrap;box-sizing:border-box;max-width:calc(100vw - 8px);',
  );
  const brand = make('span', 'font-weight:500;color:#56706b;', '· PhishGuard AI');
  caption.append(
    document.createTextNode(localOnly ? copy.link.localBadge : copy.link.badge),
    brand,
  );
  badge.append(icon, caption);
  return badge;
}

export function positionLinkBadge(
  badge: HTMLElement,
  rect: DOMRect,
  viewportWidth: number,
  viewportHeight: number,
) {
  const icon = badge.firstElementChild as HTMLElement;
  const caption = badge.lastElementChild as HTMLElement;
  const width = icon.offsetWidth;
  const height = icon.offsetHeight;
  const onLeft = rect.right + width + 8 > viewportWidth && rect.left >= width + 8;
  const x = onLeft ? -width - 7 : rect.width + 7;
  icon.style.left =
    Math.max(4 - rect.left, Math.min(x, viewportWidth - rect.left - width - 4)) + 'px';
  icon.style.top =
    Math.max(
      4 - rect.top,
      Math.min((rect.height - height) / 2 - 5, viewportHeight - rect.top - height - 4),
    ) + 'px';
  caption.style.left =
    Math.max(4 - rect.left, Math.min(0, viewportWidth - rect.left - caption.offsetWidth - 4)) +
    'px';
  caption.style.top =
    (rect.bottom + caption.offsetHeight + 4 <= viewportHeight
      ? rect.height + 5
      : -caption.offsetHeight - 3) + 'px';
}

/** The popup's result banner, site and score adapted to the inline card. */
export function linkResultCard(
  verdict: LinkVerdict,
  language: string,
  texts: LinkCopy,
): HTMLElement {
  const { alert, link } = texts;
  const card = make(
    'section',
    'display:grid;gap:8px;box-sizing:border-box;padding:14px;background:radial-gradient(ellipse at 85% 0%,rgba(66,198,173,.08),transparent 55%),#071c1c;color:#f3fbf9;border:1px solid rgba(135,233,208,.24);border-radius:16px;box-shadow:0 12px 32px #0005;font:12px/1.45 "Geist Sans",system-ui,sans-serif;',
  );
  const header = make(
    'header',
    'position:relative;isolation:isolate;overflow:hidden;padding-bottom:8px;border-bottom:1px solid rgba(135,233,208,.12);',
  );
  const art = waveShape(
    [
      ['M249 0 C201 6 195 20 170 21 C133 24 121 13 96 24 C70 35 41 35 0 42 H249Z', '#12605c50'],
      ['M0 41 C54 38 75 29 99 24 S144 31 173 24 S218 4 249 4', 'none', '#53dace70'],
    ],
    '0 0 249 45',
  );
  art.style.zIndex = '-1';
  const wordmark = make(
    'div',
    'display:flex;align-items:center;gap:7px;color:#f5faf8;font:650 19px/1.3 "Geist Sans",system-ui,sans-serif;',
  );
  wordmark.append(linkBrand(40), document.createTextNode('PhishGuard AI'));
  header.append(art, wordmark);
  const domain = make(
    'div',
    'background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.09);border-radius:12px;padding:8px 10px;color:#f3fbf9;font-weight:600;overflow-wrap:anywhere;',
  );
  domain.textContent = verdict.origin;
  const banner = make(
    'div',
    'display:flex;align-items:flex-start;gap:10px;padding:11px;border:1px solid ' +
      dangerBorder +
      ';border-radius:16px;background:' +
      dangerSurface +
      ';',
  );
  const copy = document.createElement('div');
  const title = make(
    'div',
    'font-weight:650;font-size:14px;line-height:1.3;color:#f17c84;',
    verdict.score === undefined ? link.localTitle : alert.title,
  );
  const reason = make(
    'div',
    'color:#a0b9b3;font-size:11px;margin:4px 0;',
    verdict.score === undefined ? link.localOnly : alert.description,
  );
  const experimental = make(
    'div',
    'color:#f17c84;font-size:10px;',
    verdict.score === undefined ? link.localClassification : link.classification,
  );
  copy.append(title, reason, experimental);
  banner.append(warningIcon(35), copy);
  card.append(header, domain, banner);
  if (verdict.signals?.length) {
    const list = make(
      'ul',
      'margin:0;padding:0 0 0 16px;color:#dcece8;font-size:11px;display:grid;gap:4px;',
    );
    for (const signal of verdict.signals) {
      const item = make('li', '', link.signals[signal]);
      list.append(item);
    }
    card.append(list);
  }
  if (verdict.score === undefined) return card;
  const overview = make('div', 'display:flex;align-items:center;gap:14px;padding:2px 6px;');
  const ring = document.createElement('div');
  const progress = verdict.score * 100;
  ring.style.cssText =
    'width:72px;height:72px;flex:none;box-sizing:border-box;padding:6px;border-radius:50%;background:conic-gradient(#f17c84 ' +
    progress +
    '%,rgba(255,255,255,.08) ' +
    progress +
    '%);';
  const inner = make(
    'div',
    'display:grid;place-content:center;text-align:center;width:100%;height:100%;border-radius:50%;background:#0c2827;font-size:20px;font-weight:700;letter-spacing:-.04em;',
  );
  const number = new Intl.NumberFormat(language.startsWith('es') ? 'es-ES' : 'en-GB', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  inner.textContent = number.format(verdict.score);
  ring.append(inner);
  const facts = make('div', 'flex:1;color:#a0b9b3;font-size:11px;');
  const score = make('strong', 'color:#f3fbf9;display:block;font-size:12px;', alert.score);
  const threshold = make('div', '', alert.threshold + ': ' + number.format(verdict.threshold));
  facts.append(score, threshold, document.createTextNode(alert.disclaimer));
  overview.append(ring, facts);
  card.append(overview);
  return card;
}

export function showLinkWarning(
  root: ShadowRoot,
  anchor: HTMLAnchorElement,
  verdict: LinkVerdict,
  language: string,
  texts: LinkCopy,
  newTab: boolean,
  stillEnabled: () => boolean,
): () => void {
  const destination = destinationFor(anchor, verdict);
  if (!destination) return () => undefined;
  const { alert, link } = texts;
  const previous = anchor;
  const backdrop = make(
    'div',
    'position:fixed;inset:0;display:grid;place-items:center;background:rgba(5,15,16,.62);pointer-events:auto;font:14px/1.5 system-ui;color:#f3fbf9;padding:16px;box-sizing:border-box;',
  );
  const panel = linkResultCard(verdict, language, texts);
  panel.setAttribute('role', 'alertdialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', verdict.score === undefined ? link.localTitle : alert.title);
  panel.style.cssText += 'width:min(380px,100%);max-height:calc(100vh - 32px);overflow:auto;';
  const advice = make(
    'p',
    'margin:0;background:' +
      dangerSurface +
      ';border:1px solid ' +
      dangerBorder +
      ';padding:10px;border-radius:12px;color:#a0b9b3;font-size:11px;',
    alert.advice,
  );
  const note = make(
    'p',
    'color:#a0b9b3;font-size:10px;margin:0;',
    verdict.score === undefined ? link.localOnly : alert.experimental,
  );
  const actions = make('div', 'display:flex;gap:12px;justify-content:space-between;margin-top:4px');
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
