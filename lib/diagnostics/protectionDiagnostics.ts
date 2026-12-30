import { API_BASE_URL, API_PRIVACY_OPTIONS } from '../api/analysisContract';
import {
  matchesHistoryContext,
  type HistoryContext,
  type HistoryTab,
} from '../history/historyAccess';
import { normalizeOrigin } from '../analysis/normalizeOrigin';
import {
  AUTO_ANALYZE_ON_OPEN_KEY,
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
} from '../preferences/analysisPreferences';
import {
  LINK_PERMISSIONS,
  LINK_SCAN_ENABLED,
  LINK_SCAN_EXCLUSIONS,
  exclusionsFromStorage,
} from '../preferences/linkScanPreferences';
import type { PreferenceLoadIO } from '../preferences/loadAnalysisPreferences';

export const DIAGNOSTIC_KEYS = [
  AUTO_ANALYZE_ON_OPEN_KEY,
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
  LINK_SCAN_ENABLED,
  LINK_SCAN_EXCLUSIONS,
];
const MAX_BODY_BYTES = 4096;
export const DIAGNOSTIC_TIMEOUT_MS = 6000;

type LocalMode = 'active' | 'optIn' | 'off' | 'unknown' | 'excluded';
type Local = Record<'automatic' | 'background' | 'warnings' | 'notifications' | 'links', LocalMode>;
type Liveness = 'notChecked' | 'healthy' | 'unknown';
type Model =
  'notChecked' | 'preflight' | 'loaded' | 'unavailable' | 'notReadyUnknown' | 'legacy' | 'unknown';
export interface ProtectionDiagnostic {
  local: Local;
  liveness: Liveness;
  model: Model;
  scope: 'regular' | 'unavailable' | 'excluded' | 'timeout';
}
export const emptyDiagnostic = (): ProtectionDiagnostic => ({
  local: {
    automatic: 'unknown',
    background: 'unknown',
    warnings: 'unknown',
    notifications: 'unknown',
    links: 'unknown',
  },
  liveness: 'notChecked',
  model: 'notChecked',
  scope: 'unavailable',
});

export type DiagnosticContext = HistoryContext & { origin: string };
export type DiagnosticIO = {
  tab: () => Promise<(HistoryTab & { url?: string }) | undefined>;
  privateProcess: () => boolean | undefined;
  read: (keys: string[]) => Promise<Record<string, unknown>>;
  contains: PreferenceLoadIO['contains'];
  request: (url: string, init: RequestInit) => Promise<Response>;
};
function cancelled() {
  return new DOMException('Diagnostic cancelled', 'AbortError');
}
function assertLive(signal: AbortSignal) {
  if (signal.aborted) throw cancelled();
}
async function contextMatches(
  context: DiagnosticContext | undefined,
  io: DiagnosticIO,
  signal: AbortSignal,
) {
  assertLive(signal);
  if (!context || io.privateProcess() === true) return false;
  const tab = await io.tab();
  assertLive(signal);
  const url = tab?.url && normalizeOrigin(tab.url);
  return (
    matchesHistoryContext(context, tab, io.privateProcess()) &&
    Boolean(url && url.ok && url.origin === context.origin)
  );
}
function storedMode(value: unknown): LocalMode {
  return value === true ? 'optIn' : value === false || value === undefined ? 'off' : 'unknown';
}
async function permissionMode(
  value: unknown,
  io: DiagnosticIO,
  query: Parameters<DiagnosticIO['contains']>[0],
  active: LocalMode,
): Promise<LocalMode> {
  const mode = storedMode(value);
  if (mode !== 'optIn') return mode;
  try {
    return (await io.contains(query)) === true ? active : 'unknown';
  } catch {
    return 'unknown';
  }
}
async function localModes(
  values: Record<string, unknown>,
  io: DiagnosticIO,
  excluded: boolean,
): Promise<Local> {
  const [background, warnings, notifications, links] = await Promise.all([
    permissionMode(
      values[BACKGROUND_ANALYSIS_ENABLED_KEY],
      io,
      { permissions: ['tabs'] },
      'active',
    ),
    permissionMode(
      values[IN_PAGE_WARNINGS_ENABLED_KEY],
      io,
      { permissions: ['scripting'], origins: ['http://*/*', 'https://*/*'] },
      'optIn',
    ),
    permissionMode(
      values[THREAT_NOTIFICATIONS_ENABLED_KEY],
      io,
      { permissions: ['notifications'] },
      'optIn',
    ),
    permissionMode(values[LINK_SCAN_ENABLED], io, LINK_PERMISSIONS, 'optIn'),
  ]);
  return {
    automatic: storedMode(values[AUTO_ANALYZE_ON_OPEN_KEY]),
    background,
    warnings,
    notifications,
    links: excluded ? 'excluded' : links,
  };
}

/** Bounded JSON response: no raw body or arbitrary backend text leaves this function. */
async function bodyRecord(
  response: Response,
  signal: AbortSignal,
): Promise<Record<string, unknown> | undefined> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  let done = false;
  try {
    while (!done) {
      assertLive(signal);
      const item = await reader.read();
      done = item.done;
      if (item.value) {
        bytes += item.value.byteLength;
        if (bytes > MAX_BODY_BYTES) return;
        text += decoder.decode(item.value, { stream: true });
      }
    }
    text += decoder.decode();
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } finally {
    // Do not wait for an uncooperative response to cancel.
    if (!done) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
async function health(io: DiagnosticIO, signal: AbortSignal): Promise<Liveness> {
  try {
    const response = await io.request(API_BASE_URL + '/health', {
      ...API_PRIVACY_OPTIONS,
      method: 'GET',
      signal,
    });
    if (response.redirected || response.status !== 200) return 'unknown';
    return (await bodyRecord(response, signal))?.status === 'healthy' ? 'healthy' : 'unknown';
  } catch {
    return 'unknown';
  }
}
async function readiness(io: DiagnosticIO, signal: AbortSignal): Promise<Model> {
  try {
    const response = await io.request(API_BASE_URL + '/readiness', {
      ...API_PRIVACY_OPTIONS,
      method: 'GET',
      signal,
    });
    if (response.redirected) return 'unknown';
    if (response.status === 404 || response.status === 405) return 'legacy';
    if (response.status !== 200 && response.status !== 503) return 'unknown';
    const value = await bodyRecord(response, signal);
    if (response.status === 200 && value?.status === 'ready') {
      if (value.model === 'preflight_verified') return 'preflight';
      if (value.model === 'loaded_verified') return 'loaded';
    }
    if (response.status === 503 && value?.status === 'not_ready') {
      if (value.model === 'unavailable') return 'unavailable';
      if (value.model === 'unknown') return 'notReadyUnknown';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Explicit diagnostic only. This never calls analyze or modifies its breaker/cache,
 * storage, permissions, history, or any protection opt-in. The API receives no tab data. */
export async function runProtectionDiagnostics(
  context: DiagnosticContext | undefined,
  io: DiagnosticIO,
  parent: AbortSignal,
  timeoutMs = DIAGNOSTIC_TIMEOUT_MS,
): Promise<ProtectionDiagnostic> {
  assertLive(parent);
  const controller = new AbortController();
  const signal = controller.signal;
  let snapshot = emptyDiagnostic();
  let healthStarted = false;
  let modelStarted = false;
  let stop: (reason: unknown) => void = () => undefined;
  const cancelledPromise = new Promise<never>((_, reject) => {
    stop = reject;
  });
  const abort = () => {
    controller.abort();
    stop(cancelled());
  };
  parent.addEventListener('abort', abort, { once: true });
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<ProtectionDiagnostic>((resolve) => {
    timer = setTimeout(() => {
      resolve({
        ...snapshot,
        liveness:
          healthStarted && snapshot.liveness === 'notChecked' ? 'unknown' : snapshot.liveness,
        model: modelStarted && snapshot.model === 'notChecked' ? 'unknown' : snapshot.model,
        scope: 'timeout',
      });
      controller.abort();
    }, timeoutMs);
  });
  const work = async (): Promise<ProtectionDiagnostic> => {
    if (!(await contextMatches(context, io, signal))) return snapshot;
    const values = await io.read([...DIAGNOSTIC_KEYS]);
    assertLive(signal);
    const raw = values[LINK_SCAN_EXCLUSIONS];
    if (raw !== undefined && !Array.isArray(raw)) return snapshot;
    const excluded = !!context && exclusionsFromStorage(raw).includes(context.origin);
    const local = await localModes(values, io, excluded);
    if (!(await contextMatches(context, io, signal))) return emptyDiagnostic();
    snapshot = { ...snapshot, local, scope: excluded ? 'excluded' : 'regular' };
    if (excluded) return snapshot;
    healthStarted = true;
    const live = await health(io, signal);
    if (!(await contextMatches(context, io, signal))) return emptyDiagnostic();
    snapshot = { ...snapshot, liveness: live };
    if (live !== 'healthy') return snapshot;
    modelStarted = true;
    const model = await readiness(io, signal);
    if (!(await contextMatches(context, io, signal))) return emptyDiagnostic();
    return { ...snapshot, model };
  };
  try {
    if (parent.aborted) abort();
    return await Promise.race([
      cancelledPromise,
      timeout,
      work().catch((error) => {
        if (signal.aborted) throw error;
        return emptyDiagnostic();
      }),
    ]);
  } finally {
    clearTimeout(timer!);
    parent.removeEventListener('abort', abort);
    controller.abort();
  }
}

export type DiagnosticState =
  { status: 'idle' | 'checking' | 'changed' } | { status: 'done'; result: ProtectionDiagnostic };

/** One view-owned flight. Invalidation permits a fresh explicit attempt, but cannot
 * allow a late result or queued second request from the prior view. */
export function createProtectionDiagnosticSession(
  io: DiagnosticIO,
  publish: (state: DiagnosticState) => void,
  timeoutMs = DIAGNOSTIC_TIMEOUT_MS,
) {
  let active: AbortController | undefined;
  let disposed = false;
  async function check(context: DiagnosticContext | undefined) {
    if (disposed || active || !context) return;
    const controller = new AbortController();
    active = controller;
    publish({ status: 'checking' });
    try {
      const result = await runProtectionDiagnostics(context, io, controller.signal, timeoutMs);
      if (active === controller && !disposed && !controller.signal.aborted)
        publish({ status: 'done', result });
    } catch {
      // Cancellation is not a verdict.
    } finally {
      if (active === controller) active = undefined;
    }
  }
  function invalidate() {
    if (disposed) return;
    active?.abort();
    active = undefined;
    publish({ status: 'changed' });
  }
  function dispose() {
    disposed = true;
    active?.abort();
    active = undefined;
  }
  return { check, invalidate, dispose };
}
