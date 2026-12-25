import { browser } from 'wxt/browser';
import { isWarningSender, warningBackgroundUrls } from '../lib/analysis/warningMessages';
import { collectPageLinks, flaggedOrigin } from '../lib/links/linkDom';
import {
  LINK_BATCH_REQUEST,
  LINK_START,
  LINK_STOP,
  MAX_PAGE_ORIGINS,
  exclusionsFromStorage,
} from '../lib/links/linkBatch';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: 'runtime',
  main() {
    const state = globalThis as typeof globalThis & { __phishguardLinksInstalled?: boolean };
    if (state.__phishguardLinksInstalled) return;
    state.__phishguardLinksInstalled = true;
    let token = '';
    let exclusions: string[] = [];
    let language = 'en';
    let lifecycle: AbortController | undefined;
    let host: HTMLDivElement | undefined;
    let shadow: ShadowRoot | undefined;
    let observer: MutationObserver | undefined;
    const seen = new Set<string>();
    const flagged = new Set<string>();
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const marks = new Map<HTMLAnchorElement, HTMLDivElement>();
    function clear() {
      lifecycle?.abort();
      observer?.disconnect();
      if (timer) clearTimeout(timer);
      host?.remove();
      host = undefined;
      shadow = undefined;
      marks.clear();
      seen.clear();
      flagged.clear();
      token = '';
      busy = false;
    }
    function ensureOverlay() {
      if (shadow) return shadow;
      host = document.createElement('div');
      host.style.cssText =
        'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483645!important;pointer-events:none!important;';
      shadow = host.attachShadow({ mode: 'closed' });
      document.documentElement.append(host);
      return shadow;
    }
    function draw() {
      if (!token) return;
      const links = collectPageLinks(document, exclusions).filter((link) =>
        flagged.has(link.origin),
      );
      const keep = new Set(links.map((link) => link.anchor));
      for (const [anchor, mark] of marks)
        if (!keep.has(anchor)) {
          mark.remove();
          marks.delete(anchor);
        }
      for (const { anchor } of links) {
        let mark = marks.get(anchor);
        if (!mark) {
          mark = document.createElement('div');
          mark.style.cssText =
            'position:absolute;box-sizing:border-box;pointer-events:none;border:1px solid #d74b60;border-radius:4px;box-shadow:0 0 0 2px #d74b6020;';
          const badge = document.createElement('span');
          badge.textContent = language.startsWith('es') ? '⚠ Riesgo' : '⚠ Risk';
          badge.style.cssText =
            'position:absolute;top:-15px;right:-2px;background:#a7253b;color:white;padding:2px 5px;border-radius:4px;font:600 10px system-ui;white-space:nowrap;';
          mark.append(badge);
          ensureOverlay().append(mark);
          marks.set(anchor, mark);
        }
        const r = anchor.getBoundingClientRect();
        mark.style.left = `${r.left - 2}px`;
        mark.style.top = `${r.top - 2}px`;
        mark.style.width = `${r.width + 4}px`;
        mark.style.height = `${r.height + 4}px`;
        mark.hidden = r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth;
      }
    }
    async function scan() {
      if (!token || busy) return;
      const before = token;
      const links = collectPageLinks(document, exclusions);
      const origins = [...new Set(links.map((link) => link.origin))]
        .filter((origin) => !seen.has(origin))
        .slice(0, MAX_PAGE_ORIGINS - seen.size);
      if (!origins.length) {
        draw();
        return;
      }
      busy = true;
      origins.forEach((origin) => seen.add(origin));
      try {
        const response: unknown = await browser.runtime.sendMessage({
          type: LINK_BATCH_REQUEST,
          token: before,
          origins,
        });
        if (token !== before) return;
        if (
          response &&
          typeof response === 'object' &&
          (response as { ok?: unknown }).ok === true &&
          Array.isArray((response as { items?: unknown }).items)
        ) {
          for (const item of (response as { items: unknown[] }).items) {
            const origin = flaggedOrigin(item);
            if (origin && origins.includes(origin)) flagged.add(origin);
          }
        }
        draw();
      } catch {
        /* No verdict, never mark an unclassified link. */
      } finally {
        if (token === before) busy = false;
      }
    }
    function schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void scan(), 350);
    }
    const backgroundUrls = warningBackgroundUrls(
      browser.runtime.getURL('/'),
      browser.runtime.getManifest().background,
    );
    browser.runtime.onMessage.addListener((value: unknown, sender) => {
      if (
        !isWarningSender(sender, browser.runtime.id, backgroundUrls) ||
        !value ||
        typeof value !== 'object'
      )
        return;
      const data = value as Record<string, unknown>;
      if (data.type === LINK_STOP && data.token === token) {
        clear();
        return;
      }
      if (
        data.type !== LINK_START ||
        data.origin !== location.origin ||
        typeof data.token !== 'string' ||
        typeof data.language !== 'string'
      )
        return;
      clear();
      token = data.token;
      language = data.language.toLowerCase();
      exclusions = exclusionsFromStorage(data.exclusions);
      if (exclusions.includes(location.origin)) {
        clear();
        return;
      }
      lifecycle = new AbortController();
      const { signal } = lifecycle;
      observer = new MutationObserver((records) => {
        if (
          records.some((r) => r.target !== host && !Array.from(r.addedNodes).includes(host as Node))
        )
          schedule();
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['href', 'hidden', 'style', 'class'],
      });
      window.addEventListener('scroll', draw, { capture: true, passive: true, signal });
      window.addEventListener('resize', draw, { passive: true, signal });
      window.addEventListener('pagehide', clear, { once: true, signal });
      void scan();
    });
  },
});
