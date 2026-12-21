import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';

import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  parseHistoryEntries,
  type AnalysisHistoryEntry,
} from '../../../lib/history/analysisHistory';
import { HistorySynchronization } from '../../../lib/history/analysisHistorySync';
import { HISTORY_RETENTION_KEY, readHistoryRetentionDays, type HistoryRetentionDays } from '../../../lib/history/historyRetention';
import {
  matchesHistoryContext,
  type HistoryCommand,
  type HistoryContext,
} from '../../../lib/history/historyAccess';

export interface AnalysisHistoryState {
  status: 'loading' | 'ready' | 'error' | 'unavailable';
  enabled: boolean;
  entries: AnalysisHistoryEntry[];
  retentionDays?: HistoryRetentionDays;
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
const unavailableState: AnalysisHistoryState = { ...initialState, status: 'unavailable' };

type HistorySession = {
  context: HistoryContext;
  sync: HistorySynchronization;
  pending: number;
  queue: Promise<void>;
  update: (fn: (previous: AnalysisHistoryState) => AnalysisHistoryState) => void;
};

async function ensureCurrentContext(context: HistoryContext) {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!matchesHistoryContext(context, tab, browser.extension.inIncognitoContext)) {
    throw new Error('History context unavailable');
  }
}

async function sendHistoryRequest(
  context: HistoryContext,
  command: HistoryCommand,
  current: () => boolean,
): Promise<Record<string, unknown>> {
  if (!current()) throw new Error('History session ended');
  await ensureCurrentContext(context);
  if (!current()) throw new Error('History session ended');
  const response: unknown = await browser.runtime.sendMessage({ ...command, context });
  if (!current()) throw new Error('History session ended');
  await ensureCurrentContext(context);
  if (!current() || !response || typeof response !== 'object' || Array.isArray(response)) {
    throw new Error('History request rejected');
  }
  const reply = response as Record<string, unknown>;
  if (reply.ok !== true) throw new Error('History request rejected');
  return reply;
}

export function useAnalysisHistory(context: HistoryContext | undefined) {
  const [snapshot, setSnapshot] = useState<{
    context: HistoryContext;
    state: AnalysisHistoryState;
  }>();
  const sessionRef = useRef<HistorySession | null>(null);
  // Never expose an earlier tab's snapshot, even before effect cleanup runs.
  const state = !context
    ? unavailableState
    : snapshot?.context === context
      ? snapshot.state
      : initialState;

  // Invalidate sessions during commit, before a hidden view can publish stale work.
  useLayoutEffect(() => {
    if (!context) return;
    const update: HistorySession['update'] = (fn) => {
      setSnapshot((previous) => ({
        context,
        state: fn(previous?.context === context ? previous.state : initialState),
      }));
    };
    const sync = new HistorySynchronization(
      async () => {
        const reply = await sendHistoryRequest(
          context,
          { type: 'phishguard:history:read' },
          current,
        );
        const value = reply.history;
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw new Error('Invalid history response');
        }
        const data = value as Record<string, unknown>;
        if (typeof data.enabled !== 'boolean' || !Array.isArray(data.entries)) {
          throw new Error('Invalid history response');
        }
        const retentionDays = readHistoryRetentionDays(data.retentionDays);
        return { enabled: data.enabled, entries: parseHistoryEntries(data.entries, retentionDays), retentionDays };
      },
      ({ enabled, entries, retentionDays }) => {
        if (current())
          update((previous) => ({ ...previous, status: 'ready', enabled, entries, retentionDays: retentionDays ?? 0, error: false }));
      },
      () => {
        if (current())
          update((previous) => ({
            ...initialState,
            status: 'error',
            busy: previous.busy,
            error: true,
          }));
      },
    );
    const session: HistorySession = { context, sync, pending: 0, queue: Promise.resolve(), update };
    function current() {
      return sessionRef.current === session;
    }
    sessionRef.current = session;
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'local') return;
      if (changes[HISTORY_ENTRIES_KEY] || changes[HISTORY_ENABLED_KEY] || changes[HISTORY_RETENTION_KEY]) void sync.refresh();
    };
    // Private and unknown contexts never subscribe or request history.
    browser.storage.onChanged.addListener(onChanged);
    void sync.refresh();
    return () => {
      if (current()) sessionRef.current = null;
      sync.dispose();
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, [context]);

  const mutate = useCallback(
    (command: HistoryCommand): Promise<void> => {
      const session = sessionRef.current;
      if (!context || session?.context !== context) return Promise.resolve();
      const current = () => sessionRef.current === session;
      session.pending++;
      session.update((previous) => ({ ...previous, busy: true, error: false }));
      const next = session.queue.then(async () => {
        if (!current()) return;
        try {
          await sendHistoryRequest(context, command, current);
          if (current()) await session.sync.refresh();
        } catch {
          if (current()) {
            await session.sync.refresh();
            if (current()) session.update((previous) => ({ ...previous, error: true }));
          }
        } finally {
          session.pending--;
          if (current()) session.update((previous) => ({ ...previous, busy: session.pending > 0 }));
        }
      });
      session.queue = next.catch(() => undefined);
      return next;
    },
    [context],
  );

  const setEnabled = useCallback(
    (enabled: boolean) => mutate({ type: 'phishguard:history:enable', enabled }),
    [mutate],
  );
  const removeEntry = useCallback(
    (id: string) => mutate({ type: 'phishguard:history:remove', id }),
    [mutate],
  );
  const clearHistory = useCallback(() => mutate({ type: 'phishguard:history:clear' }), [mutate]);

  const setRetentionDays = useCallback(
    (days: HistoryRetentionDays) => mutate({ type: 'phishguard:history:retention', days }),
    [mutate],
  );
  return { state, setEnabled, removeEntry, clearHistory, setRetentionDays };
}
