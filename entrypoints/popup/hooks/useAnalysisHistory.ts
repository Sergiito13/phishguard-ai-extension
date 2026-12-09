import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';

import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  readHistoryData,
} from '../../../lib/history/analysisHistory';
import type { AnalysisHistoryEntry } from '../../../lib/history/analysisHistory';
import { HistorySynchronization } from '../../../lib/history/analysisHistorySync';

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
  | { type: 'phishguard:history:enable'; enabled: boolean }
  | { type: 'phishguard:history:remove'; id: string }
  | { type: 'phishguard:history:clear' };

async function sendHistoryRequest(message: HistoryMessage): Promise<void> {
  const response: unknown = await browser.runtime.sendMessage(message);
  if (!response || typeof response !== 'object' || (response as { ok?: unknown }).ok !== true) {
    throw new Error('Unable to update local analysis history');
  }
}

export function useAnalysisHistory() {
  const [state, setState] = useState<AnalysisHistoryState>(initialState);
  const syncRef = useRef<HistorySynchronization | null>(null);
  const pendingRef = useRef(0);
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    const sync = new HistorySynchronization(
      readHistoryData,
      ({ enabled, entries }) => {
        setState((previous) => ({ ...previous, status: 'ready', enabled, entries }));
      },
      (error) => {
        console.error('Unable to load local analysis history', error);
        setState((previous) => ({ ...previous, status: 'error', error: true }));
      },
    );
    syncRef.current = sync;
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'local') return;
      if (changes[HISTORY_ENTRIES_KEY] || changes[HISTORY_ENABLED_KEY]) void sync.refresh();
    };
    // Subscribe before the first read so an intervening change invalidates it.
    browser.storage.onChanged.addListener(onChanged);
    void sync.refresh();
    return () => {
      browser.storage.onChanged.removeListener(onChanged);
      sync.dispose();
      if (syncRef.current === sync) syncRef.current = null;
    };
  }, []);

  const mutate = useCallback((message: HistoryMessage): Promise<void> => {
    const sync = syncRef.current;
    if (!sync) return Promise.resolve();
    pendingRef.current++;
    setState((previous) => ({ ...previous, busy: true, error: false }));
    const next = queueRef.current.then(async () => {
      try {
        await sendHistoryRequest(message);
        if (syncRef.current === sync) await sync.refresh();
      } catch (error) {
        console.error('Unable to update history', error);
        if (syncRef.current === sync) {
          await sync.refresh();
          if (syncRef.current === sync) setState((previous) => ({ ...previous, error: true }));
        }
      } finally {
        pendingRef.current--;
        if (syncRef.current === sync) {
          setState((previous) => ({ ...previous, busy: pendingRef.current > 0 }));
        }
      }
    });
    queueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const setEnabled = useCallback(
    (enabled: boolean) => mutate({ type: 'phishguard:history:enable', enabled }),
    [mutate],
  );
  const removeEntry = useCallback(
    (id: string) => mutate({ type: 'phishguard:history:remove', id }),
    [mutate],
  );
  const clearHistory = useCallback(() => mutate({ type: 'phishguard:history:clear' }), [mutate]);

  return { state, setEnabled, removeEntry, clearHistory };
}
