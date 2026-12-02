import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';

import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  parseHistoryEntries,
  readHistoryData,
} from '../../../lib/history/analysisHistory';
import type { AnalysisHistoryEntry } from '../../../lib/history/analysisHistory';
import type { AnalysisResponse } from '../../../types/analysis';

export interface AnalysisHistoryState {
  status: 'loading' | 'ready' | 'error';
  enabled: boolean;
  entries: AnalysisHistoryEntry[];
  busy: boolean;
  error: boolean;
}

const initialState: AnalysisHistoryState = {
  status: 'loading',
  enabled: false,
  entries: [],
  busy: false,
  error: false,
};

type HistoryMessage =
  | { type: 'phishguard:history:record'; result: AnalysisResponse }
  | { type: 'phishguard:history:enable'; enabled: boolean }
  | { type: 'phishguard:history:remove'; id: string }
  | { type: 'phishguard:history:clear' };

async function sendHistoryRequest(message: HistoryMessage): Promise<void> {
  // The background owns ALL history writes, avoiding competing read-modify-writes.
  const response: unknown = await browser.runtime.sendMessage(message);
  if (!response || typeof response !== 'object' || (response as { ok?: unknown }).ok !== true) {
    throw new Error('Unable to update local analysis history');
  }
}

export function useAnalysisHistory() {
  const [state, setState] = useState<AnalysisHistoryState>(initialState);

  useEffect(() => {
    let cancelled = false;
    void readHistoryData()
      .then(({ enabled, entries }) => {
        if (!cancelled) {
          setState((previous) => ({
            ...previous,
            status: 'ready',
            enabled,
            entries: previous.entries.length ? previous.entries : entries,
          }));
        }
      })
      .catch((error: unknown) => {
        console.error('Unable to load local analysis history', error);
        if (!cancelled) setState((previous) => ({ ...previous, status: 'error', error: true }));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Background scans may append entries while the popup is mounted.
  useEffect(() => {
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'local') return;
      if (changes[HISTORY_ENTRIES_KEY]) {
        setState((previous) => ({
          ...previous,
          entries: parseHistoryEntries(changes[HISTORY_ENTRIES_KEY]?.newValue),
        }));
      }
      if (changes[HISTORY_ENABLED_KEY]) {
        setState((previous) => ({
          ...previous,
          enabled: changes[HISTORY_ENABLED_KEY]?.newValue === true,
        }));
      }
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => browser.storage.onChanged.removeListener(onChanged);
  }, []);

  const recordAnalysis = useCallback(async (result: AnalysisResponse) => {
    try {
      await sendHistoryRequest({ type: 'phishguard:history:record', result });
    } catch (error) {
      console.error('Unable to save analysis to local history', error);
      setState((previous) => ({ ...previous, error: true }));
    }
  }, []);

  const setEnabled = useCallback(async (enabled: boolean) => {
    setState((previous) => ({ ...previous, busy: true, error: false }));
    try {
      await sendHistoryRequest({ type: 'phishguard:history:enable', enabled });
      setState((previous) => ({ ...previous, enabled }));
    } catch (error) {
      console.error('Unable to update history preference', error);
      setState((previous) => ({ ...previous, error: true }));
    } finally {
      setState((previous) => ({ ...previous, busy: false }));
    }
  }, []);

  const removeEntry = useCallback(async (id: string) => {
    setState((previous) => ({ ...previous, busy: true, error: false }));
    try {
      await sendHistoryRequest({ type: 'phishguard:history:remove', id });
      setState((previous) => ({
        ...previous,
        entries: previous.entries.filter((entry) => entry.id !== id),
      }));
    } catch (error) {
      console.error('Unable to remove history entry', error);
      setState((previous) => ({ ...previous, error: true }));
    } finally {
      setState((previous) => ({ ...previous, busy: false }));
    }
  }, []);

  const clearHistory = useCallback(async () => {
    setState((previous) => ({ ...previous, busy: true, error: false }));
    try {
      await sendHistoryRequest({ type: 'phishguard:history:clear' });
      setState((previous) => ({ ...previous, entries: [] }));
    } catch (error) {
      console.error('Unable to clear local history', error);
      setState((previous) => ({ ...previous, error: true }));
    } finally {
      setState((previous) => ({ ...previous, busy: false }));
    }
  }, []);

  return { state, recordAnalysis, setEnabled, removeEntry, clearHistory };
}
