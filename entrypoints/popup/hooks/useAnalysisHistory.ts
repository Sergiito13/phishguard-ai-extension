import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';

import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  HISTORY_LIMIT,
  parseHistoryEntries,
  readHistoryData,
  toHistoryEntry,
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

export function useAnalysisHistory() {
  const [state, setState] = useState<AnalysisHistoryState>(initialState);
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  // Serialize all writes to avoid losing an analysis during a delete/toggle.
  const enqueue = useCallback((operation: () => Promise<void>) => {
    const next = queueRef.current.then(operation);
    queueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void readHistoryData()
      .then(({ enabled, entries }) => {
        if (!cancelled) {
          setState((previous) => ({
            ...previous,
            status: 'ready',
            enabled,
            // Avoid overwriting an analysis recorded while the initial read was pending.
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

  const recordAnalysis = useCallback(
    async (result: AnalysisResponse) => {
      try {
        await enqueue(async () => {
          // Check the persisted opt-in each time, so disabling always stops new saves.
          const { enabled, entries } = await readHistoryData();
          if (!enabled) return;
          const item = toHistoryEntry(result);
          const updated = [item, ...entries].slice(0, HISTORY_LIMIT);
          await browser.storage.local.set({ [HISTORY_ENTRIES_KEY]: updated });
          setState((previous) => ({ ...previous, entries: updated }));
        });
      } catch (error) {
        console.error('Unable to save analysis to local history', error);
        setState((previous) => ({ ...previous, error: true }));
      }
    },
    [enqueue],
  );

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      setState((previous) => ({ ...previous, busy: true, error: false }));
      try {
        await enqueue(async () => {
          await browser.storage.local.set({ [HISTORY_ENABLED_KEY]: enabled });
          setState((previous) => ({ ...previous, enabled }));
        });
      } catch (error) {
        console.error('Unable to update history preference', error);
        setState((previous) => ({ ...previous, error: true }));
      } finally {
        setState((previous) => ({ ...previous, busy: false }));
      }
    },
    [enqueue],
  );

  const removeEntry = useCallback(
    async (id: string) => {
      setState((previous) => ({ ...previous, busy: true, error: false }));
      try {
        await enqueue(async () => {
          const stored = await browser.storage.local.get(HISTORY_ENTRIES_KEY);
          const updated = parseHistoryEntries(stored[HISTORY_ENTRIES_KEY]).filter(
            (entry) => entry.id !== id,
          );
          await browser.storage.local.set({ [HISTORY_ENTRIES_KEY]: updated });
          setState((previous) => ({ ...previous, entries: updated }));
        });
      } catch (error) {
        console.error('Unable to remove history entry', error);
        setState((previous) => ({ ...previous, error: true }));
      } finally {
        setState((previous) => ({ ...previous, busy: false }));
      }
    },
    [enqueue],
  );

  const clearHistory = useCallback(async () => {
    setState((previous) => ({ ...previous, busy: true, error: false }));
    try {
      await enqueue(async () => {
        await browser.storage.local.set({ [HISTORY_ENTRIES_KEY]: [] });
        setState((previous) => ({ ...previous, entries: [] }));
      });
    } catch (error) {
      console.error('Unable to clear local history', error);
      setState((previous) => ({ ...previous, error: true }));
    } finally {
      setState((previous) => ({ ...previous, busy: false }));
    }
  }, [enqueue]);

  return { state, recordAnalysis, setEnabled, removeEntry, clearHistory };
}
