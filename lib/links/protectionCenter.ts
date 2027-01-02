import { normalizeOrigin } from '../analysis/normalizeOrigin';
import { MAX_PAGE_LINKS } from './linkBatch';
import type { DestinationSignal } from './destinationSignals';

export const PROTECTION_READ = 'phishguard:links:center';
export const PROTECTION_LOCATE = 'phishguard:links:locate';
export const PROTECTION_FORMS = 'phishguard:forms:inspect';
export const MAX_FORMS = 40;
export interface FormSnapshot {
  ok: true;
  forms: number;
  http: number;
  crossOrigin: number;
  unknown: number;
  limited: boolean;
}
export const MODEL_STATES = ['flagged', 'notFlagged', 'pending', 'unavailable', 'limited'] as const;
export type ModelState = (typeof MODEL_STATES)[number];
const SIGNALS: readonly DestinationSignal[] = [
  'textMismatch',
  'brandMismatch',
  'brandImitation',
  'internationalDomain',
  'hiddenDestination',
  'sharedHosting',
];

export interface ProtectionRow {
  id: number;
  origin: string;
  state: ModelState;
  signals: DestinationSignal[];
}
export interface ProtectionSnapshot {
  ok: true;
  snapshot: string;
  rows: ProtectionRow[];
}
type Locate = { snapshot: string; id: number };
export type ProtectionRequest = {
  type: typeof PROTECTION_READ | typeof PROTECTION_LOCATE | typeof PROTECTION_FORMS;
  tabId: number;
  windowId: number;
  origin: string;
  locate?: Locate;
};

const record = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const id = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
const originOnly = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 2048) return false;
  const parsed = normalizeOrigin(value);
  return parsed.ok && parsed.origin === value;
};
/** Only bounded counters may leave the content script. */
export function parseFormSnapshot(value: unknown): FormSnapshot | undefined {
  const data = record(value);
  if (
    !data ||
    data.ok !== true ||
    !id(data.forms) ||
    data.forms > MAX_FORMS ||
    !id(data.http) ||
    data.http > data.forms ||
    !id(data.crossOrigin) ||
    data.crossOrigin > data.forms ||
    !id(data.unknown) ||
    data.unknown > data.forms ||
    typeof data.limited !== 'boolean'
  )
    return;
  return {
    ok: true,
    forms: data.forms,
    http: data.http,
    crossOrigin: data.crossOrigin,
    unknown: data.unknown,
    limited: data.limited,
  };
}
export function parseLocate(value: unknown): Locate | undefined {
  const data = record(value);
  if (!data || !uuid(data.snapshot) || !id(data.id) || data.id >= MAX_PAGE_LINKS) return;
  return { snapshot: data.snapshot, id: data.id };
}
export function parseProtectionRequest(value: unknown): ProtectionRequest | undefined {
  const data = record(value);
  if (!data || !id(data.tabId) || !id(data.windowId) || !originOnly(data.origin)) return;
  const context = { tabId: data.tabId, windowId: data.windowId, origin: data.origin };
  if (data.type === PROTECTION_READ || data.type === PROTECTION_FORMS)
    return { type: data.type, ...context };
  if (data.type === PROTECTION_LOCATE) {
    const locate = parseLocate(data.locate);
    if (locate) return { type: data.type, ...context, locate };
  }
}

/** Copy only the finite, bounded projection; never accept page text or destination paths. */
export function parseProtectionSnapshot(value: unknown): ProtectionSnapshot | undefined {
  const data = record(value);
  if (
    !data ||
    data.ok !== true ||
    !uuid(data.snapshot) ||
    !Array.isArray(data.rows) ||
    data.rows.length > MAX_PAGE_LINKS
  )
    return;
  const rows: ProtectionRow[] = [];
  for (const raw of data.rows) {
    const row = record(raw);
    if (
      !row ||
      row.id !== rows.length ||
      !originOnly(row.origin) ||
      !MODEL_STATES.includes(row.state as ModelState) ||
      !Array.isArray(row.signals) ||
      row.signals.length > SIGNALS.length ||
      !row.signals.every((signal) => SIGNALS.includes(signal as DestinationSignal))
    )
      return;
    rows.push({
      id: rows.length,
      origin: row.origin,
      state: row.state as ModelState,
      signals: [...new Set(row.signals)] as DestinationSignal[],
    });
  }
  return { ok: true, snapshot: data.snapshot, rows };
}
export type ProtectionFilter = ModelState | 'all' | 'risk' | 'cautions';

export function canLocateProtectionRow(row: ProtectionRow) {
  return row.state === 'flagged' || row.signals.some((signal) => signal !== 'sharedHosting');
}

export function filterProtectionRows(rows: readonly ProtectionRow[], filter: ProtectionFilter) {
  return rows.filter((row) => {
    if (filter === 'all') return true;
    if (filter === 'risk')
      return canLocateProtectionRow(row) || row.state === 'unavailable' || row.state === 'limited';
    if (filter === 'cautions') return row.signals.some((signal) => signal !== 'sharedHosting');
    return row.state === filter;
  });
}

export function protectionCounts(rows: readonly ProtectionRow[]) {
  const counts = {
    reviewed: 0,
    flagged: 0,
    cautions: 0,
    pending: 0,
    unavailable: 0,
    limited: 0,
    origins: new Set(rows.map((row) => row.origin)).size,
    notFlagged: 0,
  };
  for (const row of rows) {
    counts[row.state]++;
    if (row.state === 'flagged' || row.state === 'notFlagged') counts.reviewed++;
    if (row.signals.some((signal) => signal !== 'sharedHosting')) counts.cautions++;
  }
  return counts;
}
