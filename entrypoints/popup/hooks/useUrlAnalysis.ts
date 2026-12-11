import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { AnalysisApiError } from '../../../lib/api/analysisContract';
import { makeBoundAnalysisMessage, matchesNavigation } from '../../../lib/analysis/analysisContext';
import { ANALYSIS_PORT, requestOverPort } from '../../../lib/analysis/analysisPort';
import type { AnalysisResponse } from '../../../types/analysis';
import type { ActiveTabState } from './useActiveTab';

export type UrlAnalysisState =
  | { status: 'idle' }
  | { status: 'scanning' }
  | { status: 'success'; result: AnalysisResponse }
  | { status: 'error'; translationKey: string; interpolation?: Record<string, string | number> };

const idle: UrlAnalysisState = { status: 'idle' };

export function useUrlAnalysis(website: ActiveTabState) {
  const context = website.status === 'ready' ? website : undefined;
  const [snapshot, setSnapshot] = useState<{ context: typeof context; state: UrlAnalysisState }>({
    context: undefined,
    state: idle,
  });
  const pending = useRef<{ context: typeof context; controller: AbortController } | null>(null);
  const state = context && snapshot.context === context ? snapshot.state : idle;

  const analyze = useCallback(
    async (forceRefresh = false) => {
      if (!context) return;
      pending.current?.controller.abort();
      const controller = new AbortController();
      const request = { context, controller };
      pending.current = request;
      const current = () => pending.current === request && !controller.signal.aborted;
      const publish = (next: UrlAnalysisState) => {
        if (current()) setSnapshot({ context, state: next });
      };
      publish({ status: 'scanning' });
      try {
        const message = makeBoundAnalysisMessage(context.tabId, context.url, forceRefresh);
        if (!message) throw new AnalysisApiError('errors.invalidUrl');
        const port = browser.runtime.connect({ name: ANALYSIS_PORT });
        const reply = await requestOverPort(port, message, controller.signal);
        if (!current()) return;
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        if (!current()) return;
        if (!matchesNavigation(message, tab)) {
          publish(idle);
          return;
        }
        if (!reply.ok) throw new AnalysisApiError(reply.translationKey, reply.interpolation);
        if (
          !matchesNavigation(message, { id: context.tabId, active: true, url: reply.result?.url })
        ) {
          throw new AnalysisApiError('errors.invalidResponse');
        }
        publish({ status: 'success', result: reply.result });
      } catch (error) {
        if (!current()) return;
        if (error instanceof AnalysisApiError) {
          publish({
            status: 'error',
            translationKey: error.translationKey,
            interpolation: error.interpolation,
          });
        } else {
          publish({ status: 'error', translationKey: 'errors.unexpected' });
        }
      } finally {
        if (pending.current === request) pending.current = null;
      }
    },
    [context],
  );

  useEffect(
    () => () => {
      if (pending.current?.context === context) pending.current?.controller.abort();
    },
    [context],
  );

  return { state, analyze };
}
