import { browser } from 'wxt/browser';

// Built as an executable WXT entrypoint, but NOT automatically injected everywhere.
// Background loads it only after a phishing classification and explicit user consent.
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: 'runtime',

  main() {
    type WarningTexts = {
      eyebrow: string;
      title: string;
      description: string;
      advice: string;
      experimental: string;
      showDetails: string;
      hideDetails: string;
      dismiss: string;
      score: string;
      model: string;
      threshold: string;
      calibration: string;
      calibrated: string;
      uncalibrated: string;
      disclaimer: string;
    };
    type WarningPayload = {
      origin: string;
      hostname: string;
      score: number | null;
      threshold: number | null;
      modelVersion: string | null;
      calibrated: boolean;
      language: string;
      texts: WarningTexts;
    };
    type WarningMessage =
      | { type: 'phishguard:warning-show'; payload: WarningPayload }
      | { type: 'phishguard:warning-hide' };

    const windowState = globalThis as typeof globalThis & {
      __phishguardWarningScriptInstalled?: boolean;
    };
    // executeScript may be called more than once for the same document.
    if (windowState.__phishguardWarningScriptInstalled) return;
    windowState.__phishguardWarningScriptInstalled = true;

    let host: HTMLDivElement | null = null;

    const css = `
      :host {
        all: initial;
        position: fixed !important;
        z-index: 2147483647 !important;
        top: 20px !important;
        right: 20px !important;
        width: min(410px, calc(100vw - 32px)) !important;
        box-sizing: border-box !important;
        color-scheme: dark;
        font-family: 'Geist Sans', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        pointer-events: auto;
      }
      *, *::before, *::after { box-sizing: border-box; }
      .card {
        position: relative; overflow: hidden;
        border: 1px solid rgba(241,124,132,.48);
        border-radius: 17px;
        background: #0a2423;
        color: #f3fbf9;
        box-shadow: 0 16px 42px rgba(0,0,0,.4);
        padding: 18px;
        font-size: 13px;
        line-height: 1.5;
      }
      .accent { position:absolute; inset:0 0 auto; height:3px; background:#f17c84; }
      .brand { display:flex; align-items:center; justify-content:space-between; gap:8px; padding-bottom:14px; border-bottom:1px solid rgba(135,233,208,.12); }
      .brand-name { display:flex; align-items:center; gap:8px; min-width:0; color:#f3fbf9; font-size:15px; font-weight:700; letter-spacing:-.02em; }
      .brand svg { width:27px; height:27px; flex:none; }
      .eyebrow { color:#f17c84; font-size:10px; font-weight:700; letter-spacing:.11em; text-transform:uppercase; }
      .heading { display:flex; align-items:flex-start; gap:11px; margin-top:17px; }
      .warning-icon { flex:none; width:39px; height:39px; display:grid; place-items:center; border-radius:11px; border:1px solid rgba(241,124,132,.28); background:rgba(241,124,132,.08); color:#f17c84; }
      .warning-icon svg { width:22px; height:22px; }
      h2 { margin:0 0 5px; font-size:18px; font-weight:700; line-height:1.25; color:#f3fbf9; letter-spacing:-.025em; }
      .domain { overflow-wrap:anywhere; font-size:12px; font-weight:600; color:#f17c84; }
      .description { margin:12px 0 0; color:#b6cbc6; font-size:12px; line-height:1.55; }
      .advice { margin:11px 0 0; padding:11px 12px; border:1px solid rgba(241,124,132,.17); border-radius:10px; background:rgba(241,124,132,.06); font-size:12px; color:#f3fbf9; line-height:1.55; }
      .experimental { margin:11px 0 0; font-size:10px; color:#9cb7b0; line-height:1.5; }
      .buttons { display:flex; align-items:center; gap:9px; margin-top:16px; }
      button { appearance:none; cursor:pointer; padding:10px 12px; min-height:38px; border-radius:10px; font:inherit; font-size:12px; font-weight:700; line-height:1.3; }
      .details-button { flex:1; background:#87e9d0; color:#071c1c; border:1px solid #87e9d0; }
      .details-button:hover { background:#a6fae3; }
      .dismiss-button { flex:1; background:rgba(255,255,255,.035); border:1px solid rgba(255,255,255,.15); color:#d5e5e0; }
      .dismiss-button:hover { background:rgba(255,255,255,.09); }
      button:focus-visible { outline:2px solid #a6fae3; outline-offset:3px; }
      .details { margin-top:13px; padding:12px; border:1px solid rgba(135,233,208,.14); border-radius:11px; background:rgba(255,255,255,.025); }
      .details dl { display:grid; grid-template-columns:1fr auto; gap:8px 12px; margin:0; align-items:baseline; }
      .details dt { color:#9bb8b0; font-size:11px; }
      .details dd { margin:0; text-align:right; color:#f3fbf9; font-weight:600; font-size:11px; overflow-wrap:anywhere; }
      .details p { margin:12px 0 0; font-size:10px; color:#9bb8b0; }
      [hidden] { display:none !important; }
      @media (max-width: 460px) { :host { top:10px !important; right:10px !important; width:calc(100vw - 20px) !important; } .card { padding:14px; } h2 { font-size:16px; } }
      @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition:none !important; animation:none !important; } }
    `;

    function close() {
      host?.remove();
      host = null;
    }

    function svg(markup: string): HTMLSpanElement {
      const wrapper = document.createElement('span');
      // All SVG markup is hard-coded below. Never insert page-controlled text as HTML.
      wrapper.innerHTML = markup;
      return wrapper;
    }

    function show(data: WarningPayload) {
      if (location.origin !== data.origin) return;
      close();

      const root = document.createElement('div');
      root.id = 'phishguard-ai-warning-host';
      const shadow = root.attachShadow({ mode: 'closed' });
      const styles = document.createElement('style');
      styles.textContent = css;

      const card = document.createElement('section');
      card.className = 'card';
      card.setAttribute('role', 'alert');
      card.setAttribute('aria-label', data.texts.title);

      const accent = document.createElement('div');
      accent.className = 'accent';
      accent.setAttribute('aria-hidden', 'true');
      card.append(accent);

      const brand = document.createElement('div');
      brand.className = 'brand';
      const brandName = document.createElement('div');
      brandName.className = 'brand-name';
      brandName.append(
        svg(
          `<svg viewBox="0 0 80 80" aria-hidden="true"><g fill="#87E9D0"><path d="M 10.8 43.2 L 41.2 12.8 Q 43.6 10.4 47.1 10.4 H 71.0 Q 75.2 10.4 72.4 15.0 L 55.8 31.6 H 47.4 L 30.8 48.2 H 15.0 Q 9.6 48.2 10.8 43.2 Z"/><path d="M 11.7 64.8 L 27.5 49.0 H 35.9 L 52.4 32.5 H 68.2 Q 74.2 32.5 72.5 37.8 L 42.9 67.4 Q 40.4 70.2 36.9 70.2 H 16.1 Q 9.1 70.2 11.7 64.8 Z"/></g></svg>`,
        ),
      );
      const brandLabel = document.createElement('span');
      brandLabel.textContent = 'PhishGuard AI';
      brandName.append(brandLabel);
      const eyebrow = document.createElement('span');
      eyebrow.className = 'eyebrow';
      eyebrow.textContent = data.texts.eyebrow;
      brand.append(brandName, eyebrow);

      const heading = document.createElement('div');
      heading.className = 'heading';
      const icon = document.createElement('div');
      icon.className = 'warning-icon';
      icon.append(
        svg(
          `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9a2 2 0 0 1 3.4 0l8 13.5A2 2 0 0 1 20 20.5H4a2 2 0 0 1-1.7-3.1z"/><path d="M12 9v5.5"/><circle cx="12" cy="17" r=".65" fill="currentColor" stroke="none"/></svg>`,
        ),
      );
      const headline = document.createElement('div');
      const title = document.createElement('h2');
      title.textContent = data.texts.title;
      const domain = document.createElement('div');
      domain.className = 'domain';
      domain.textContent = data.hostname;
      headline.append(title, domain);
      heading.append(icon, headline);

      const description = document.createElement('p');
      description.className = 'description';
      description.textContent = data.texts.description;
      const advice = document.createElement('p');
      advice.className = 'advice';
      advice.textContent = data.texts.advice;
      const experimental = document.createElement('p');
      experimental.className = 'experimental';
      experimental.textContent = data.texts.experimental;

      const buttons = document.createElement('div');
      buttons.className = 'buttons';
      const detailsButton = document.createElement('button');
      detailsButton.type = 'button';
      detailsButton.className = 'details-button';
      detailsButton.textContent = data.texts.showDetails;
      detailsButton.setAttribute('aria-expanded', 'false');
      const dismissButton = document.createElement('button');
      dismissButton.type = 'button';
      dismissButton.className = 'dismiss-button';
      dismissButton.textContent = data.texts.dismiss;
      buttons.append(detailsButton, dismissButton);

      const details = document.createElement('div');
      details.className = 'details';
      details.id = 'phishguard-ai-warning-details';
      details.hidden = true;
      detailsButton.setAttribute('aria-controls', details.id);
      const detailList = document.createElement('dl');
      const locale = data.language.toLowerCase().startsWith('es') ? 'es-ES' : 'en-GB';
      function row(label: string, value: string) {
        const dt = document.createElement('dt');
        dt.textContent = label;
        const dd = document.createElement('dd');
        dd.textContent = value;
        detailList.append(dt, dd);
      }
      function score(value: number | null) {
        return typeof value === 'number'
          ? value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 })
          : '—';
      }
      row(data.texts.score, score(data.score));
      row(data.texts.threshold, score(data.threshold));
      row(data.texts.model, data.modelVersion ?? '—');
      row(
        data.texts.calibration,
        data.calibrated ? data.texts.calibrated : data.texts.uncalibrated,
      );
      const disclaimer = document.createElement('p');
      disclaimer.textContent = data.texts.disclaimer;
      details.append(detailList, disclaimer);

      detailsButton.addEventListener('click', () => {
        details.hidden = !details.hidden;
        const expanded = !details.hidden;
        detailsButton.textContent = expanded ? data.texts.hideDetails : data.texts.showDetails;
        detailsButton.setAttribute('aria-expanded', String(expanded));
      });
      dismissButton.addEventListener('click', () => {
        close();
        void browser.runtime
          .sendMessage({ type: 'phishguard:warning-dismiss', origin: data.origin })
          .catch(() => undefined);
      });

      card.append(brand, heading, description, advice, experimental, buttons, details);
      shadow.append(styles, card);
      host = root;
      (document.body ?? document.documentElement).append(root);
    }

    browser.runtime.onMessage.addListener((message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const data = message as Partial<WarningMessage>;
      if (data.type === 'phishguard:warning-hide') {
        close();
      } else if (data.type === 'phishguard:warning-show' && 'payload' in data && data.payload) {
        show(data.payload as WarningPayload);
      }
    });
  },
});
