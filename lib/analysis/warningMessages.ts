import { normalizeOrigin } from './normalizeOrigin';
import { isWarningId } from './warningDismissal';

const TEXT_KEYS = [
  'eyebrow',
  'title',
  'description',
  'advice',
  'experimental',
  'showDetails',
  'hideDetails',
  'dismiss',
  'score',
  'model',
  'threshold',
  'calibration',
  'calibrated',
  'uncalibrated',
  'disclaimer',
] as const;

type WarningTexts = Record<(typeof TEXT_KEYS)[number], string>;

export interface WarningPayload {
  origin: string;
  warningId: string;
  hostname: string;
  score: number | null;
  threshold: number | null;
  modelVersion: string | null;
  calibrated: boolean;
  language: string;
  texts: WarningTexts;
}

export type WarningMessage =
  | { type: 'phishguard:warning-show'; payload: WarningPayload }
  | { type: 'phishguard:warning-hide' };

interface WarningSender {
  id?: string;
  tab?: unknown;
  url?: string;
}

interface BackgroundManifest {
  service_worker?: string;
  page?: string;
  scripts?: readonly string[];
}

/** Resolve browser-generated background page and worker URLs from the manifest. */
export function warningBackgroundUrls(
  extensionRoot: string,
  background: BackgroundManifest | undefined,
): string[] {
  const paths = [background?.service_worker, background?.page];
  if (background?.scripts?.length && !background.page) {
    paths.push('_generated_background_page.html');
  }
  return paths
    .filter((path): path is string => typeof path === 'string' && path.length > 0)
    .map((path) => new URL(path, extensionRoot).href);
}

/** Sender metadata belongs to the browser, not to the message payload. */
export function isWarningSender(
  sender: WarningSender,
  extensionId: string,
  backgroundUrls: readonly string[],
): boolean {
  if (
    !extensionId ||
    backgroundUrls.length === 0 ||
    sender.id !== extensionId ||
    sender.tab !== undefined
  ) {
    return false;
  }
  // Some browser/worker contexts do not report a sender URL. When present,
  // require an exact background URL, not merely an extension-origin prefix.
  return sender.url === undefined || backgroundUrls.includes(sender.url);
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  return value as Record<string, unknown>;
}

function text(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength && value.trim().length > 0;
}

function score(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1)
  );
}

/** Reject invalid messages before touching the DOM; copy only known fields. */
export function parseWarningMessage(
  value: unknown,
  currentOrigin: string,
): WarningMessage | undefined {
  const message = record(value);
  if (!message) return;
  if (message.type === 'phishguard:warning-hide') {
    if (Object.keys(message).length !== 1) return;
    return { type: message.type };
  }
  if (message.type !== 'phishguard:warning-show') return;
  const data = record(message.payload);
  if (!data || typeof data.origin !== 'string' || !isWarningId(data.warningId)) return;
  const normalized = normalizeOrigin(data.origin);
  if (
    !normalized.ok ||
    normalized.origin !== data.origin ||
    data.origin !== currentOrigin ||
    data.hostname !== normalized.hostname ||
    !score(data.score) ||
    !score(data.threshold) ||
    (data.modelVersion !== null && !text(data.modelVersion, 512)) ||
    typeof data.calibrated !== 'boolean' ||
    !text(data.language, 128)
  ) {
    return;
  }
  const rawTexts = record(data.texts);
  if (!rawTexts) return;
  const texts = {} as WarningTexts;
  for (const key of TEXT_KEYS) {
    const value = rawTexts[key];
    if (!text(value, 2048)) return;
    texts[key] = value;
  }
  return {
    type: message.type,
    payload: {
      origin: normalized.origin,
      warningId: data.warningId,
      hostname: normalized.hostname,
      score: data.score,
      threshold: data.threshold,
      modelVersion: data.modelVersion,
      calibrated: data.calibrated,
      language: data.language,
      texts,
    },
  };
}
