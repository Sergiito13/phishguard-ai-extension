import { normalizeOrigin } from '../analysis/normalizeOrigin';
import logoMarkup from '../../public/brand/phishguard-logo-dark.svg?raw';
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

/**
 * The web background's rising curves, adapted to a compact warning ribbon.
 * Coral is reserved for the phishing verdict; teal identifies PhishGuard.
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

/** Translucent wave highlight over the bottom of the link; never covers its text. */
export function linkWave(): SVGElement {
  const wave = waveShape(
    [
      ['M0 15 C22 15 31 12 45 13 C65 15 78 7 100 5 L100 20 H0Z', '#f17c8450'],
      ['M0 17 C26 17 33 12 48 14 S81 10 100 6', 'none', '#f17c84'],
      ['M0 19 C24 19 39 15 52 16 S82 14 100 10', 'none', '#53dace'],
    ],
    '0 0 100 20',
  );
  wave.style.cssText += 'inset:auto 0 -3px;height:12px;';
  return wave;
}

export function linkBadge(language: string): HTMLSpanElement {
  const badge = document.createElement('span');
  badge.style.cssText =
    'position:absolute;isolation:isolate;display:inline-flex;align-items:center;gap:7px;padding:4px 11px 5px 16px;font:650 12px/1 "Geist Sans",system-ui,sans-serif;white-space:nowrap;pointer-events:none;';
  // Sweep up from the left to form the silhouette itself, echoing BackgroundArt.tsx.
  const wave = waveShape(
    [
      ['M0 27 C13 26 15 4 38 3 H233 Q249 3 249 15 Q249 30 233 30 H0Z', '#071c1c'],
      [
        'M249 4 C205 7 193 16 164 17 C135 18 123 11 101 17 C78 24 48 25 0 27 C13 26 15 4 38 3 H233 Q249 3 249 4Z',
        '#12605c',
      ],
      ['M0 28 C43 28 67 26 100 25 C128 24 145 28 166 25 C197 24 213 22 245 21', 'none', '#53dace'],
      [
        'M0 30 C57 29 85 24 115 25 C163 27 188 23 211 21 Q233 17 249 13 L249 15 Q249 30 233 30Z',
        '#f17c8455',
      ],
    ],
    '0 0 249 32',
  );
  wave.style.zIndex = '-1';
  const verdict = document.createElement('span');
  verdict.style.cssText = 'color:#ffb1b5;font-weight:700;text-shadow:0 1px 3px #071c1c;';
  verdict.textContent = strings(language).link.badge;
  badge.append(linkBrand(88), verdict, wave);
  return badge;
}

/** The popup's result banner, site and score adapted to the inline card. */
export function linkResultCard(verdict: LinkVerdict, language: string): HTMLElement {
  const { alert, link } = strings(language);
  const card = document.createElement('section');
  card.style.cssText =
    'display:grid;gap:8px;box-sizing:border-box;padding:14px;background:radial-gradient(ellipse at 85% 0%,rgba(66,198,173,.08),transparent 55%),#071c1c;color:#f3fbf9;border:1px solid rgba(135,233,208,.24);border-radius:16px;box-shadow:0 12px 32px #0005;font:12px/1.45 "Geist Sans",system-ui,sans-serif;';
  const header = document.createElement('header');
  header.style.cssText =
    'position:relative;isolation:isolate;overflow:hidden;padding-bottom:8px;border-bottom:1px solid rgba(135,233,208,.12);';
  const art = waveShape(
    [
      ['M249 0 C201 6 195 20 170 21 C133 24 121 13 96 24 C70 35 41 35 0 42 H249Z', '#12605c50'],
      ['M0 41 C54 38 75 29 99 24 S144 31 173 24 S218 4 249 4', 'none', '#53dace70'],
    ],
    '0 0 249 45',
  );
  art.style.zIndex = '-1';
  header.append(art, linkBrand());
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
  reason.textContent = alert.description;
  reason.style.cssText = 'color:#a0b9b3;font-size:11px;margin:4px 0;';
  const experimental = document.createElement('div');
  experimental.textContent = link.classification;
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
  threshold.textContent = alert.threshold + ': ' + number.format(verdict.threshold);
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
