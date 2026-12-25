import { LINK_SCAN_ENABLED, LINK_SCAN_EXCLUSIONS, exclusionsFromStorage } from '../preferences/linkScanPreferences';
import { parseHistoryEntries } from '../history/analysisHistory';
import { matchesHistoryContext, type HistoryContext, type HistoryTab } from '../history/historyAccess';
import { readHistoryRetentionDays } from '../history/historyRetention';
import {
  AUTO_ANALYZE_ON_OPEN_KEY,
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
} from '../preferences/analysisPreferences';
import { StorageDeadline } from '../storage/storageDeadline';

const preferenceKeys = [
  LINK_SCAN_ENABLED,
  LINK_SCAN_EXCLUSIONS,
  AUTO_ANALYZE_ON_OPEN_KEY,
  BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY,
  IN_PAGE_WARNINGS_ENABLED_KEY,
];

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid local export data');
  }
  return value as Record<string, unknown>;
}

/** Closed, versioned schema. Never serialize storage or IPC objects wholesale. */
export function buildLocalDataExport(stored: unknown, reply: unknown, language: unknown, now = Date.now()) {
  const values = record(stored);
  const response = record(reply);
  if (response.ok !== true) throw new Error('History unavailable');
  const history = record(response.history);
  if (typeof history.enabled !== 'boolean' || !Array.isArray(history.entries)) {
    throw new Error('Invalid history response');
  }
  const retentionDays = readHistoryRetentionDays(history.retentionDays);
  const entries = parseHistoryEntries(history.entries, retentionDays, now);
  return {
    schemaVersion: 1,
    exportedAt: new Date(now).toISOString(),
    preferences: {
      autoAnalyzeOnOpen: values[AUTO_ANALYZE_ON_OPEN_KEY] === true,
      backgroundAnalysisEnabled: values[BACKGROUND_ANALYSIS_ENABLED_KEY] === true,
      threatNotificationsEnabled: values[THREAT_NOTIFICATIONS_ENABLED_KEY] === true,
      inPageWarningsEnabled: values[IN_PAGE_WARNINGS_ENABLED_KEY] === true,
      pageLinkScanEnabled: values[LINK_SCAN_ENABLED] === true,
      pageLinkScanExclusions: exclusionsFromStorage(values[LINK_SCAN_EXCLUSIONS]),
      interfaceLanguage: language === 'en' || language === 'es' ? language : null,
      historyEnabled: history.enabled,
      historyRetentionDays: retentionDays,
    },
    history: entries.map(({ origin, checkedAt, prediction, score }) => ({
      origin, checkedAt, prediction, score,
    })),
  };
}

export interface LocalExportIO {
  activeTab: () => Promise<HistoryTab | undefined>;
  privateProcess: () => boolean | undefined;
  readPreferences: (keys: string[]) => Promise<unknown>;
  readHistory: (context: HistoryContext) => Promise<unknown>;
  readLanguage: () => unknown;
  download: (filename: string, json: string) => void;
}

/** One explicit request; context checks before reads and immediately before download.
 * The deadline fences a native request until it actually settles. Late data cannot
 * initiate another read or download after an expired or disposed attempt.
 */
export async function exportLocalData(
  context: HistoryContext | undefined,
  io: LocalExportIO,
  current: () => boolean,
  deadline: StorageDeadline,
  now: () => number = Date.now,
): Promise<void> {
  let active = true;
  const live = () => active && current();
  async function check() {
    if (!context || !live() || io.privateProcess() === true) {
      throw new Error('Local export context unavailable');
    }
    const tab = await io.activeTab();
    if (!live() || !matchesHistoryContext(context, tab, io.privateProcess())) {
      throw new Error('Local export context unavailable');
    }
  }
  try {
    const file = await deadline.run(async () => {
      await check();
      if (!context || !live()) throw new Error('Local export ended');
      const reply = await io.readHistory(context);
      await check();
      if (!live()) throw new Error('Local export ended');
      const stored = await io.readPreferences([...preferenceKeys]);
      await check();
      if (!live()) throw new Error('Local export ended');
      const language = io.readLanguage();
      const timestamp = now();
      return {
        filename: `phishguard-data-${new Date(timestamp).toISOString().slice(0, 10)}.json`,
        json: JSON.stringify(buildLocalDataExport(stored, reply, language, timestamp), null, 2) + '\n',
      };
    });
    if (!live() || io.privateProcess() === true) throw new Error('Local export ended');
    io.download(file.filename, file.json);
  } finally {
    active = false;
  }
}
