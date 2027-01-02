import { browser } from 'wxt/browser';
import { isPopupSender, matchesHistoryContext } from '../history/historyAccess';
import {
  PROTECTION_READ,
  PROTECTION_LOCATE,
  PROTECTION_FORMS,
  parseProtectionRequest,
  parseFormSnapshot,
} from './protectionCenter';
import type { AnalysisCoordinator } from '../analysis/analysisCoordinator';
import type { LinkCopy } from './linkWarning';
import { analysisPrivacy } from '../analysis/analysisContext';
import { normalizeOrigin } from '../analysis/normalizeOrigin';
import { INTERFACE_LANGUAGE_KEY } from '../preferences/analysisPreferences';
import {
  analyzeLinkBatch,
  exclusionsFromStorage,
  LINK_BATCH_REQUEST,
  LINK_PERMISSIONS,
  LINK_SCAN_ENABLED,
  LINK_SCAN_EXCLUSIONS,
  LINK_START,
  LINK_STOP,
  MAX_PAGE_ORIGINS,
  parseLinkBatch,
} from './linkBatch';

type Session = {
  token: string;
  origin: string;
  controller: AbortController;
  seen: Set<string>;
  busy: boolean;
};
const MAX_SESSIONS = 32;
const unavailable = { ok: false, translationKey: 'errors.unexpected' } as const;

/** Runtime-only documents; no host registration or storage until consent and permissions. */
export function installLinkBackground(
  coordinator: AnalysisCoordinator,
  prepare: () => Promise<void> | undefined,
  capture: () => number | undefined,
  current: (ticket: number | undefined) => boolean,
  getCopy: (language: string) => Promise<LinkCopy>,
) {
  if (browser.extension.inIncognitoContext) return () => undefined;
  const sessions = new Map<number, Session>();
  const generation = new Map<number, number>();
  let revision = 0;
  async function preferences() {
    const stored = await browser.storage.local.get([
      LINK_SCAN_ENABLED,
      LINK_SCAN_EXCLUSIONS,
      INTERFACE_LANGUAGE_KEY,
    ]);
    const enabled =
      stored[LINK_SCAN_ENABLED] === true && (await browser.permissions.contains(LINK_PERMISSIONS));
    return {
      enabled,
      exclusions: exclusionsFromStorage(stored[LINK_SCAN_EXCLUSIONS]),
      language:
        typeof stored[INTERFACE_LANGUAGE_KEY] === 'string'
          ? stored[INTERFACE_LANGUAGE_KEY]
          : browser.i18n.getUILanguage(),
    };
  }
  function stop(tabId: number) {
    const session = sessions.get(tabId);
    sessions.delete(tabId);
    generation.delete(tabId);
    if (!session) return;
    session.controller.abort();
    void browser.tabs
      .sendMessage(tabId, { type: LINK_STOP, token: session.token }, { frameId: 0 })
      .catch(() => undefined);
  }
  function stopAll() {
    revision++;
    generation.clear();
    for (const id of [...sessions.keys()]) stop(id);
    coordinator.cancelAll();
  }
  const regular = (tab: { incognito?: boolean }) =>
    analysisPrivacy(tab, browser.extension.inIncognitoContext) === false;
  async function stillCurrent(tabId: number, session: Session, ticket: number | undefined) {
    if (session.controller.signal.aborted || sessions.get(tabId) !== session || !current(ticket))
      return false;
    try {
      const [tab, prefs] = await Promise.all([browser.tabs.get(tabId), preferences()]);
      const parsed = tab.url && normalizeOrigin(tab.url);
      return Boolean(
        sessions.get(tabId) === session &&
        !session.controller.signal.aborted &&
        current(ticket) &&
        tab.active &&
        regular(tab) &&
        tab.status !== 'loading' &&
        parsed &&
        parsed.ok &&
        parsed.origin === session.origin &&
        prefs.enabled &&
        !prefs.exclusions.includes(session.origin),
      );
    } catch {
      return false;
    }
  }
  async function start(tabId: number) {
    if (sessions.has(tabId) || generation.has(tabId) || generation.size >= MAX_SESSIONS) return;
    const id = ++revision;
    generation.set(tabId, id);
    try {
      const [tab, prefs] = await Promise.all([browser.tabs.get(tabId), preferences()]);
      const origin = tab.url && normalizeOrigin(tab.url);
      if (
        generation.get(tabId) !== id ||
        !tab.active ||
        tab.status === 'loading' ||
        !regular(tab) ||
        !prefs.enabled ||
        !origin ||
        !origin.ok ||
        prefs.exclusions.includes(origin.origin)
      )
        return;
      if (sessions.size >= MAX_SESSIONS) stop(sessions.keys().next().value!);
      const session = {
        token: crypto.randomUUID(),
        origin: origin.origin,
        controller: new AbortController(),
        seen: new Set<string>(),
        busy: false,
      };
      sessions.set(tabId, session);
      const copy = await getCopy(prefs.language);
      if (!(await stillCurrent(tabId, session, capture()))) {
        if (sessions.get(tabId) === session) stop(tabId);
        return;
      }
      await browser.scripting.executeScript({
        target: { tabId, allFrames: false },
        files: ['/content-scripts/phishguard-links.js'],
      });
      if (!(await stillCurrent(tabId, session, capture()))) {
        if (sessions.get(tabId) === session) stop(tabId);
        return;
      }
      await browser.tabs.sendMessage(
        tabId,
        {
          type: LINK_START,
          token: session.token,
          origin: session.origin,
          exclusions: prefs.exclusions,
          language: prefs.language,
          copy,
        },
        { frameId: 0 },
      );
    } catch {
      if (generation.get(tabId) === id) stop(tabId);
    } finally {
      if (generation.get(tabId) === id) generation.delete(tabId);
    }
  }
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (change.url !== undefined || change.status === 'loading') stop(tabId);
    if (
      tab.active &&
      tab.status !== 'loading' &&
      (change.status === 'complete' || change.url !== undefined)
    )
      void start(tabId);
  });
  browser.tabs.onActivated.addListener(({ tabId }) => void start(tabId));
  browser.tabs.onRemoved.addListener(stop);
  browser.runtime.onMessage.addListener((value: unknown, sender, sendResponse) => {
    if (
      !value ||
      typeof value !== 'object' ||
      (value as Record<string, unknown>).type !== LINK_BATCH_REQUEST
    )
      return;
    const request = parseLinkBatch(value);
    const tabId = sender.tab?.id;
    const origin = sender.url && normalizeOrigin(sender.url);
    const session = tabId === undefined ? undefined : sessions.get(tabId);
    if (
      !request ||
      tabId === undefined ||
      !session ||
      request.token !== session.token ||
      sender.id !== browser.runtime.id ||
      sender.frameId !== 0 ||
      !sender.tab ||
      !regular(sender.tab) ||
      !origin ||
      !origin.ok ||
      origin.origin !== session.origin ||
      session.busy
    ) {
      sendResponse(unavailable);
      return false;
    }
    session.busy = true;
    const ticket = capture();
    void (async () => {
      try {
        if (!(await stillCurrent(tabId, session, ticket))) return unavailable;
        await prepare();
        if (!(await stillCurrent(tabId, session, ticket))) return unavailable;
        const prefs = await preferences();
        const origins = request.origins
          .filter((origin) => !prefs.exclusions.includes(origin) && !session.seen.has(origin))
          .slice(0, MAX_PAGE_ORIGINS - session.seen.size);
        origins.forEach((origin) => session.seen.add(origin));
        const reply = await analyzeLinkBatch(
          origins,
          (origin, signal) => coordinator.analyze(origin, { signal }),
          session.controller.signal,
          () => stillCurrent(tabId, session, ticket),
        );
        return (await stillCurrent(tabId, session, ticket)) ? reply : unavailable;
      } catch {
        return unavailable;
      } finally {
        session.busy = false;
      }
    })().then(sendResponse);
    return true;
  });
  browser.runtime.onMessage.addListener((value: unknown, sender, sendResponse) => {
    const type = value && typeof value === 'object' && (value as Record<string, unknown>).type;
    if (type !== PROTECTION_READ && type !== PROTECTION_LOCATE && type !== PROTECTION_FORMS) return;
    const request = parseProtectionRequest(value);
    if (
      !request ||
      !isPopupSender(sender, browser.runtime.id, browser.runtime.getURL('/popup.html'))
    ) {
      sendResponse({ ok: false });
      return false;
    }
    const session = sessions.get(request.tabId);
    const ticket = capture();
    if (!session || session.origin !== request.origin) {
      sendResponse({ ok: false });
      return false;
    }
    let formDocument: string | undefined;
    const active = async () => {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      return (
        matchesHistoryContext(request, tab, browser.extension.inIncognitoContext) &&
        (request.type !== PROTECTION_FORMS ||
          Boolean(tab?.url && (formDocument ??= tab.url) === tab.url)) &&
        (await stillCurrent(request.tabId, session, ticket))
      );
    };
    void (async () => {
      try {
        if (!(await active())) return { ok: false };
        const reply: unknown = await browser.tabs.sendMessage(
          request.tabId,
          {
            type: request.type,
            token: session.token,
            origin: session.origin,
            ...(request.locate && { locate: request.locate }),
          },
          { frameId: 0 },
        );
        if (!(await active())) return { ok: false };
        // Reply is projected by the authorized top-frame script and validated by the
        // popup before rendering; no other extension or webpage can supply it.
        return (
          (request.type === PROTECTION_FORMS ? parseFormSnapshot(reply) : reply) ?? { ok: false }
        );
      } catch {
        return { ok: false };
      }
    })().then(sendResponse);
    return true;
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (
      area !== 'local' ||
      !(
        LINK_SCAN_ENABLED in changes ||
        LINK_SCAN_EXCLUSIONS in changes ||
        INTERFACE_LANGUAGE_KEY in changes
      )
    )
      return;
    stopAll();
    void browser.tabs
      .query({ active: true, currentWindow: true })
      .then((tabs) => {
        const id = tabs[0]?.id;
        if (id !== undefined) void start(id);
      })
      .catch(() => undefined);
  });
  browser.permissions.onRemoved.addListener(() => {
    stopAll();
    void browser.permissions
      .contains(LINK_PERMISSIONS)
      .then((granted) => {
        if (!granted) return browser.storage.local.set({ [LINK_SCAN_ENABLED]: false });
      })
      .catch(() => undefined);
  });
  return stopAll;
}
