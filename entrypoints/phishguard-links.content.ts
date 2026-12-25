import { browser } from 'wxt/browser';
import {
  eventAnchor,
  destinationFor,
  linkReason,
  linkBrand,
  linkBadge,
  strings,
  showLinkWarning,
  type LinkVerdict,
} from '../lib/links/linkWarning';
import { normalizeOrigin } from '../lib/analysis/normalizeOrigin';
import { isWarningSender, warningBackgroundUrls } from '../lib/analysis/warningMessages';
import { collectPageLinks, flaggedVerdict } from '../lib/links/linkDom';
import {
  LINK_BATCH_REQUEST,
  LINK_START,
  LINK_SCAN_ENABLED,
  LINK_SCAN_EXCLUSIONS,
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
    const flagged = new Map<string, LinkVerdict & { expiresAt: number }>();
    let positionFrame = 0;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let tooltip: HTMLDivElement | undefined;
    let closeWarning: (() => void) | undefined;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const marks = new Map<HTMLAnchorElement, HTMLDivElement>();
    function clear() {
      lifecycle?.abort();
      closeWarning?.();
      closeWarning = undefined;
      tooltip = undefined;
      observer?.disconnect();
      if (timer) clearTimeout(timer);
      if (expiryTimer) clearTimeout(expiryTimer);
      if (positionFrame) cancelAnimationFrame(positionFrame);
      positionFrame = 0;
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
      if (shadow && host) {
        if (!host.isConnected) document.documentElement.append(host);
        return shadow;
      }
      host = document.createElement('div');
      host.style.cssText =
        'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483645!important;pointer-events:none!important;';
      shadow = host.attachShadow({ mode: 'closed' });
      document.documentElement.append(host);
      return shadow;
    }
    function draw() {
      if (!token) return;
      for (const [origin, verdict] of flagged)
        if (verdict.expiresAt <= Date.now()) flagged.delete(origin);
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
            'position:absolute;box-sizing:border-box;pointer-events:none;border:1px solid #f17c84;border-radius:5px;background:#f17c8412;box-shadow:0 0 0 2px #f17c8430;';
          mark.append(linkBadge(language));
          ensureOverlay().append(mark);
          marks.set(anchor, mark);
        }
      }
      positionMarks();
    }
    function positionMarks() {
      positionFrame = 0;
      for (const [anchor, mark] of marks) {
        if (!anchor.isConnected) {
          mark.remove();
          marks.delete(anchor);
          continue;
        }
        const r = anchor.getBoundingClientRect();
        mark.style.left = `${r.left - 2}px`;
        mark.style.top = `${r.top - 2}px`;
        mark.style.width = `${r.width + 4}px`;
        mark.style.height = `${r.height + 4}px`;
        mark.hidden = r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth;
        const badge = mark.firstElementChild as HTMLElement | null;
        if (!mark.hidden && badge) {
          const width = badge.offsetWidth;
          const height = badge.offsetHeight;
          const beside = r.right + width + 10 <= innerWidth;
          const left = beside
            ? r.width + 10
            : Math.max(4 - r.left, Math.min(0, innerWidth - r.left - width - 6));
          badge.style.left = left + 'px';
          badge.style.top =
            (beside
              ? (r.height + 4 - height) / 2
              : r.top > height + 6
                ? -height - 5
                : r.height + 8) + 'px';
        }
      }
    }
    function schedulePosition() {
      if (!positionFrame) positionFrame = requestAnimationFrame(positionMarks);
    }
    function expireFlags() {
      if (expiryTimer) clearTimeout(expiryTimer);
      if (!flagged.size) return;
      const next = Math.min(...[...flagged.values()].map((value) => value.expiresAt));
      expiryTimer = setTimeout(
        () => {
          draw();
          expireFlags();
        },
        Math.max(1, next - Date.now()),
      );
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
            const verdict = flaggedVerdict(item);
            if (verdict && origins.includes(verdict.origin))
              flagged.set(verdict.origin, { ...verdict, expiresAt: Date.now() + 10 * 60 * 1000 });
          }
        }
        draw();
        expireFlags();
      } catch {
        /* No verdict, never mark an unclassified link. */
      } finally {
        if (token === before) busy = false;
      }
    }
    function markedAnchor(event: Event) {
      const anchor = eventAnchor(event);
      if (!anchor || !marks.has(anchor)) return;
      const parsed = normalizeOrigin(anchor.href);
      const verdict = parsed.ok ? flagged.get(parsed.origin) : undefined;
      return verdict && verdict.expiresAt > Date.now() && destinationFor(anchor, verdict)
        ? { anchor, verdict }
        : undefined;
    }
    function hideTip() {
      tooltip?.remove();
      tooltip = undefined;
    }
    function showTip(event: Event) {
      const marked = markedAnchor(event);
      if (!marked) return;
      hideTip();
      tooltip = document.createElement('div');
      tooltip.setAttribute('role', 'tooltip');
      tooltip.style.cssText =
        'position:absolute;width:min(310px,calc(100vw - 16px));box-sizing:border-box;padding:13px;border-radius:12px;background:#0a2423;color:#f3fbf9;font:12px/1.45 "Geist Sans",Inter,system-ui,sans-serif;box-shadow:0 8px 26px #0005;border:1px solid #f17c84;border-top:3px solid #f17c84;pointer-events:none;';
      const brand = linkBrand(22);
      brand.style.cssText += 'font-size:13px;';
      const heading = document.createElement('strong');
      heading.textContent = strings(language).alert.title;
      heading.style.cssText = 'display:block;color:#f17c84;font-size:14px;margin:9px 0 4px;';
      const reason = document.createElement('div');
      reason.textContent = linkReason(marked.verdict, language);
      reason.style.color = '#b6cbc6';
      const note = document.createElement('div');
      note.textContent = strings(language).alert.disclaimer;
      note.style.cssText = 'color:#9cb7b0;font-size:10px;margin-top:8px;';
      tooltip.append(brand, heading, reason, note);
      const r = marked.anchor.getBoundingClientRect();
      ensureOverlay().append(tooltip);
      const width = tooltip.offsetWidth;
      const height = tooltip.offsetHeight;
      tooltip.style.left = Math.max(4, Math.min(r.left, innerWidth - width - 4)) + 'px';
      tooltip.style.top =
        Math.max(4, r.bottom + height + 10 < innerHeight ? r.bottom + 10 : r.top - height - 8) +
        'px';
    }
    function intercept(event: MouseEvent) {
      if (
        !event.isTrusted ||
        !(event.button === 0 || (event.type === 'auxclick' && event.button === 1))
      )
        return;
      const marked = markedAnchor(event);
      if (!marked) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      hideTip();
      closeWarning?.();
      const before = token;
      const newTab =
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.button === 1 ||
        marked.anchor.target.toLowerCase() === '_blank';
      closeWarning = showLinkWarning(
        ensureOverlay(),
        marked.anchor,
        marked.verdict,
        language,
        newTab,
        () => token === before && !lifecycle?.signal.aborted,
      );
    }
    function schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void scan(), 350);
    }
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && (LINK_SCAN_ENABLED in changes || LINK_SCAN_EXCLUSIONS in changes))
        clear();
    });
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
      window.addEventListener('scroll', schedulePosition, { capture: true, passive: true, signal });
      window.addEventListener('resize', schedulePosition, { passive: true, signal });
      window.addEventListener('pagehide', clear, { once: true, signal });
      window.addEventListener('mouseover', showTip, { capture: true, signal });
      window.addEventListener('focusin', showTip, { capture: true, signal });
      window.addEventListener('mouseout', hideTip, { capture: true, signal });
      window.addEventListener('focusout', hideTip, { capture: true, signal });
      window.addEventListener('click', intercept, { capture: true, signal });
      window.addEventListener('auxclick', intercept, { capture: true, signal });
      void scan();
    });
  },
});
