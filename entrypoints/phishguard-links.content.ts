import { browser } from 'wxt/browser';
import {
  eventAnchor,
  destinationFor,
  linkResultCard,
  linkBadge,
  positionLinkBadge,
  showLinkWarning,
  type LinkVerdict,
  type LinkCopy,
} from '../lib/links/linkWarning';
import { normalizeOrigin } from '../lib/analysis/normalizeOrigin';
import { isWarningSender, warningBackgroundUrls } from '../lib/analysis/warningMessages';
import { collectPageLinks, destinationVerdict, modelVerdict } from '../lib/links/linkDom';
import { inspectDestination } from '../lib/links/destinationSignals';
import { inspectLoginForms } from '../lib/links/formInspector';
import {
  PROTECTION_READ,
  PROTECTION_LOCATE,
  PROTECTION_FORMS,
  parseLocate,
} from '../lib/links/protectionCenter';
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
    let copy: LinkCopy | undefined;
    let lifecycle: AbortController | undefined;
    let host: HTMLDivElement | undefined;
    let shadow: ShadowRoot | undefined;
    let observer: MutationObserver | undefined;
    const seen = new Set<string>();
    const reviewed = new Map<string, number>();
    let pending: string[] = [];
    let snapshot = '';
    let snapshotDocument = '';
    let locations: { anchor: HTMLAnchorElement; href: string; origin: string }[] = [];
    let highlight: HTMLDivElement | undefined;
    let highlightTimer: ReturnType<typeof setTimeout> | undefined;
    function clearHighlight() {
      highlight?.remove();
      highlight = undefined;
      if (highlightTimer) clearTimeout(highlightTimer);
    }
    const flagged = new Map<string, LinkVerdict & { expiresAt: number }>();
    let positionFrame = 0;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let tooltip: HTMLDivElement | undefined;
    let closeWarning: (() => void) | undefined;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const marks = new Map<HTMLAnchorElement, HTMLDivElement>();
    const localMarks = new Map<HTMLAnchorElement, boolean>();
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
      localMarks.clear();
      seen.clear();
      reviewed.clear();
      pending = [];
      snapshot = '';
      snapshotDocument = '';
      locations = [];
      clearHighlight();
      flagged.clear();
      token = '';
      copy = undefined;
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
      const links = collectPageLinks(document, exclusions)
        .filter((link) => seen.has(link.origin))
        .flatMap((link) => {
          const verdict = destinationVerdict(link, flagged.get(link.origin));
          return verdict ? [{ anchor: link.anchor, verdict }] : [];
        });
      const keep = new Set(links.map((link) => link.anchor));
      for (const [anchor, mark] of marks)
        if (!keep.has(anchor)) {
          mark.remove();
          marks.delete(anchor);
          localMarks.delete(anchor);
        }
      for (const { anchor, verdict } of links) {
        let mark = marks.get(anchor);
        if (!mark) {
          mark = document.createElement('div');
          mark.style.cssText =
            'position:absolute;box-sizing:border-box;pointer-events:none;border-bottom:2px dashed #e77984;';
          mark.append(linkBadge(copy!, verdict.score === undefined));
          localMarks.set(anchor, verdict.score === undefined);
          ensureOverlay().append(mark);
          marks.set(anchor, mark);
        } else if (localMarks.get(anchor) !== (verdict.score === undefined)) {
          mark.replaceChildren(linkBadge(copy!, verdict.score === undefined));
          localMarks.set(anchor, verdict.score === undefined);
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
          localMarks.delete(anchor);
          continue;
        }
        const r = anchor.getBoundingClientRect();
        mark.style.left = `${r.left - 2}px`;
        mark.style.top = `${r.top - 2}px`;
        mark.style.width = `${r.width + 4}px`;
        mark.style.height = `${r.height + 4}px`;
        mark.hidden = r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth;
        const badge = mark.firstElementChild as HTMLElement | null;
        if (!mark.hidden && badge) positionLinkBadge(badge, r, innerWidth, innerHeight);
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
      pending = origins;
      origins.forEach((origin) => seen.add(origin));
      draw();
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
            const verdict = modelVerdict(item);
            if (!verdict || !origins.includes(verdict.origin)) continue;
            const expiresAt = Date.now() + 10 * 60 * 1000;
            if (verdict.flagged) flagged.set(verdict.origin, { ...verdict, expiresAt });
            else reviewed.set(verdict.origin, expiresAt);
          }
        }
        draw();
        expireFlags();
      } catch {
        /* Keep local cautions, never invent a model verdict. */
      } finally {
        if (token === before) {
          busy = false;
          pending = [];
        }
      }
    }
    function markedAnchor(event: Event) {
      const anchor = eventAnchor(event);
      if (!anchor || !marks.has(anchor)) return;
      const parsed = normalizeOrigin(anchor.href);
      if (!parsed.ok || exclusions.includes(parsed.origin) || !seen.has(parsed.origin)) return;
      const model = flagged.get(parsed.origin);
      const verdict = destinationVerdict(
        { anchor, origin: parsed.origin },
        model && model.expiresAt > Date.now() ? model : undefined,
      );
      return verdict && destinationFor(anchor, verdict) ? { anchor, verdict } : undefined;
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
        'position:absolute;width:min(330px,calc(100vw - 16px));pointer-events:none;';
      tooltip.append(linkResultCard(marked.verdict, language, copy!));
      const r = marked.anchor.getBoundingClientRect();
      ensureOverlay().append(tooltip);
      const width = tooltip.offsetWidth;
      const height = tooltip.offsetHeight;
      tooltip.style.left = Math.max(4, Math.min(r.left, innerWidth - width - 4)) + 'px';
      tooltip.style.top =
        Math.max(4, r.bottom + height + 27 < innerHeight ? r.bottom + 27 : r.top - height - 8) +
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
        copy!,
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
    browser.runtime.onMessage.addListener((value: unknown, sender, sendResponse) => {
      if (
        !isWarningSender(sender, browser.runtime.id, backgroundUrls) ||
        !value ||
        typeof value !== 'object'
      )
        return;
      const data = value as Record<string, unknown>;
      if (
        (data.type === PROTECTION_READ ||
          data.type === PROTECTION_LOCATE ||
          data.type === PROTECTION_FORMS) &&
        token &&
        data.token === token &&
        data.origin === location.origin &&
        !lifecycle?.signal.aborted
      ) {
        if (data.type === PROTECTION_FORMS) {
          sendResponse(inspectLoginForms(document, exclusions) ?? { ok: false });
          return false;
        }
        if (data.type === PROTECTION_READ) {
          snapshot = crypto.randomUUID();
          snapshotDocument = location.href;
          locations = collectPageLinks(document, exclusions).map((link) => ({
            ...link,
            href: link.anchor.href,
          }));
          sendResponse({
            ok: true,
            snapshot,
            rows: locations.map(({ anchor, origin, href }, id) => {
              const now = Date.now();
              const state =
                (flagged.get(origin)?.expiresAt ?? 0) > now
                  ? 'flagged'
                  : (reviewed.get(origin) ?? 0) > now
                    ? 'notFlagged'
                    : pending.includes(origin)
                      ? 'pending'
                      : seen.has(origin)
                        ? 'unavailable'
                        : seen.size >= MAX_PAGE_ORIGINS
                          ? 'limited'
                          : 'pending';
              return {
                id,
                origin,
                state,
                signals: inspectDestination(href, anchor.innerText ?? ''),
              };
            }),
          });
          return false;
        }
        const locate = parseLocate(data.locate);
        const link = locate && locate.snapshot === snapshot && locations[locate.id];
        if (
          !link ||
          snapshotDocument !== location.href ||
          link.anchor.href !== link.href ||
          exclusions.includes(link.origin) ||
          !collectPageLinks(document, exclusions).some((item) => item.anchor === link.anchor)
        ) {
          sendResponse({ ok: false });
          return false;
        }
        const model = flagged.get(link.origin);
        if (!destinationVerdict(link, model && model.expiresAt > Date.now() ? model : undefined)) {
          sendResponse({ ok: false });
          return false;
        }
        clearHighlight();
        hideTip();
        link.anchor.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        const r = link.anchor.getBoundingClientRect();
        highlight = document.createElement('div');
        highlight.style.cssText =
          'position:absolute;pointer-events:none;border:3px solid #87e9d0;border-radius:6px;left:' +
          (r.left - 4) +
          'px;top:' +
          (r.top - 4) +
          'px;width:' +
          (r.width + 2) +
          'px;height:' +
          (r.height + 2) +
          'px';
        ensureOverlay().append(highlight);
        highlightTimer = setTimeout(clearHighlight, 3000);
        sendResponse({ ok: true });
        return false;
      }
      if (data.type === LINK_STOP && data.token === token) {
        clear();
        return;
      }
      if (
        data.type !== LINK_START ||
        data.origin !== location.origin ||
        typeof data.token !== 'string' ||
        typeof data.language !== 'string' ||
        !data.copy ||
        typeof data.copy !== 'object'
      )
        return;
      clear();
      token = data.token;
      language = data.language.toLowerCase();
      copy = data.copy as LinkCopy;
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
        characterData: true,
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
