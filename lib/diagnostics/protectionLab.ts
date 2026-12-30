import { hasLocalWarning } from '../links/destinationSignals';
import { BACKGROUND_ANALYSIS_ENABLED_KEY } from '../preferences/analysisPreferences';
import { LINK_SCAN_ENABLED, LINK_SCAN_EXCLUSIONS } from '../preferences/linkScanPreferences';
import { runProtectionDiagnostics } from './protectionDiagnostics';

// Synthetic-only dependencies. Reserved, non-routable fixture origin; no DOM links,
// browser APIs, storage, real permissions, runtime messages or network transport.
export async function runProtectionLab(signal: AbortSignal) {
  const origin = 'https://fixture.invalid';
  const context = { tabId: 1, windowId: 1, origin };
  async function check(mode: 'permission' | 'excluded' | 'private' | 'service') {
    signal.throwIfAborted();
    let requests = 0;
    const result = await runProtectionDiagnostics(
      context,
      {
        tab: async () => ({ id: 1, windowId: 1, active: true, incognito: false, url: origin }),
        privateProcess: () => mode === 'private',
        read: async () => ({
          [BACKGROUND_ANALYSIS_ENABLED_KEY]: true,
          [LINK_SCAN_ENABLED]: true,
          [LINK_SCAN_EXCLUSIONS]: mode === 'excluded' ? [origin] : [],
        }),
        contains: async () => mode !== 'permission',
        // Mock response, not fetch: literal status fixtures exercise production decoding.
        request: async (target) => {
          requests++;
          return target.endsWith('/health')
            ? Response.json({ status: 'healthy' })
            : Response.json({ status: 'not_ready', model: 'unavailable' }, { status: 503 });
        },
      },
      signal,
    );
    signal.throwIfAborted();
    return { result, requests };
  }
  const denied = await check('permission');
  const excluded = await check('excluded');
  const hidden = await check('private');
  const service = await check('service');
  return {
    permission:
      denied.result.local.background === 'unknown' && denied.result.local.links === 'unknown',
    exclusion: excluded.result.scope === 'excluded' && excluded.requests === 0,
    private: hidden.result.scope === 'unavailable' && hidden.requests === 0,
    link:
      hasLocalWarning(['textMismatch']) &&
      !hasLocalWarning(['sharedHosting']) &&
      !hasLocalWarning([]),
    service:
      service.result.liveness === 'healthy' &&
      service.result.model === 'unavailable' &&
      service.requests === 2,
  };
}
