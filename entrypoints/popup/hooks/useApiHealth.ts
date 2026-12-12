import { useCallback, useEffect, useRef, useState } from 'react';

import { createHealthClient, type ApiHealthResult } from '../../../lib/api/healthClient';

export type ApiHealthState = { status: 'checking' } | ApiHealthResult;

// The lazy settings module lives only in this popup document. No state is
// transferred to the background, other windows or persistent storage.
const health = createHealthClient();

export function useApiHealth() {
  const [state, setState] = useState<ApiHealthState>({ status: 'checking' });
  const controllerRef = useRef<AbortController | null>(null);

  const runCheck = useCallback(async (forceRefresh: boolean) => {
    // The existing check already satisfies a concurrent request.
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ status: 'checking' });

    try {
      const result = await health.check(controller.signal, forceRefresh);
      if (controllerRef.current === controller && !controller.signal.aborted) setState(result);
    } catch {
      if (controllerRef.current === controller && !controller.signal.aborted) {
        setState({ status: 'disconnected' });
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }, []);

  const checkConnection = useCallback(() => runCheck(true), [runCheck]);

  useEffect(() => {
    void runCheck(false);
    return () => {
      const controller = controllerRef.current;
      controllerRef.current = null;
      controller?.abort();
    };
  }, [runCheck]);

  return { state, checkConnection };
}
