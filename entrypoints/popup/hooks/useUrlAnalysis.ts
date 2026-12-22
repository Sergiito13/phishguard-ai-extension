import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { AnalysisApiError } from '../../../lib/api/analysisContract';
import {
  planPopupRecovery,
  shouldStartAnalysis,
  type PopupRecoveryState,
} from '../../../lib/analysis/recoveryActions';
import { analysisPrivacy, makeBoundAnalysisMessage, matchesNavigation } from '../../../lib/analysis/analysisContext';
import { ANALYSIS_PORT, requestOverPort } from '../../../lib/analysis/analysisPort';
import type { AnalysisResponse } from '../../../types/analysis';
import type { ActiveTabState } from './useActiveTab';

export type UrlAnalysisState =
  | PopupRecoveryState
  | { status: 'scanning' }
  | { status: 'success'; result: AnalysisResponse };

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
      if (!context || !shouldStartAnalysis(context, pending.current)) return;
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
        if (
          !matchesNavigation(message, tab) ||
          analysisPrivacy(tab, browser.extension.inIncognitoContext) !==
            (context.historyContext === undefined)
        ) {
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
        publish(planPopupRecovery(error));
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

  const reset = useCallback(() => {
    pending.current?.controller.abort();
    pending.current = null;
    setSnapshot({ context: undefined, state: idle });
  }, []);

  return { state, analyze, reset };
}
