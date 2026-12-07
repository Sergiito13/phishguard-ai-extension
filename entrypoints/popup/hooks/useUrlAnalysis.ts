import { useCallback, useEffect, useRef, useState } from 'react';

import { browser } from 'wxt/browser';
import { AnalysisApiError } from '../../../lib/api/analysis';
import { makeAnalysisMessage } from '../../../lib/analysis/analysisMessages';
import { ANALYSIS_PORT, requestOverPort } from '../../../lib/analysis/analysisPort';
import type { AnalysisResponse } from '../../../types/analysis';

export type UrlAnalysisState =
  | { status: 'idle' }
  | { status: 'scanning' }
  | { status: 'success'; result: AnalysisResponse }
  | {
      status: 'error';
      translationKey: string;
      interpolation?: Record<string, string | number>;
    };

export function useUrlAnalysis() {
  const [state, setState] = useState<UrlAnalysisState>({ status: 'idle' });
  const controllerRef = useRef<AbortController | null>(null);

  const analyze = useCallback(async (url: string, forceRefresh = false) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ status: 'scanning' });

    try {
      const message = makeAnalysisMessage(url, forceRefresh);
      if (!message) throw new AnalysisApiError('errors.invalidUrl');
      const port = browser.runtime.connect({ name: ANALYSIS_PORT });
      const reply = await requestOverPort(port, message, controller.signal);
      if (!reply.ok) throw new AnalysisApiError(reply.translationKey, reply.interpolation);
      const result = reply.result;
      if (!controller.signal.aborted) setState({ status: 'success', result });
    } catch (error) {
      if (controller.signal.aborted) return;

      if (error instanceof AnalysisApiError) {
        setState({
          status: 'error',
          translationKey: error.translationKey,
          interpolation: error.interpolation,
        });
      } else {
        console.error('Unexpected URL analysis error', error);
        setState({ status: 'error', translationKey: 'errors.unexpected' });
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }, []);

  useEffect(() => () => controllerRef.current?.abort(), []);

  return { state, analyze };
}
