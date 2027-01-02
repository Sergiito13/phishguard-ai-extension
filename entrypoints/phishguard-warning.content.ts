import css from '../lib/analysis/warning.css?inline';
import { browser } from 'wxt/browser';
import {
  isWarningSender,
  parseWarningMessage,
  warningBackgroundUrls,
  type WarningPayload,
} from '../lib/analysis/warningMessages';

// Built as an executable WXT entrypoint, but NOT automatically injected everywhere.
// Background loads it only after a phishing classification and explicit user consent.
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: 'runtime',

  main() {
    const windowState = globalThis as typeof globalThis & {
      __phishguardWarningScriptInstalled?: boolean;
    };
    // executeScript may be called more than once for the same document.
    if (windowState.__phishguardWarningScriptInstalled) return;
    windowState.__phishguardWarningScriptInstalled = true;

    let host: HTMLDivElement | null = null;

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
      dismissButton.addEventListener('click', (event) => {
        if (!event.isTrusted || host !== root) return;
        close();
        void browser.runtime
          .sendMessage({
            type: 'phishguard:warning-dismiss',
            origin: data.origin,
            warningId: data.warningId,
          })
          .catch(() => undefined);
      });

      card.append(brand, heading, description, advice, experimental, buttons, details);
      shadow.append(styles, card);
      host = root;
      (document.body ?? document.documentElement).append(root);
    }

    const backgroundUrls = warningBackgroundUrls(
      browser.runtime.getURL('/'),
      browser.runtime.getManifest().background,
    );
    browser.runtime.onMessage.addListener((message: unknown, sender) => {
      if (!isWarningSender(sender, browser.runtime.id, backgroundUrls)) return;
      const data = parseWarningMessage(message, location.origin);
      if (!data) return;
      if (data.type === 'phishguard:warning-hide') {
        close();
      } else {
        show(data.payload);
      }
    });
  },
});
