import { describe, expect, it, vi } from 'vitest';
import { API_BASE_URL, API_PRIVACY_OPTIONS } from '../api/analysisContract';
import { BACKGROUND_ANALYSIS_ENABLED_KEY } from '../preferences/analysisPreferences';
import { LINK_SCAN_ENABLED, LINK_SCAN_EXCLUSIONS } from '../preferences/linkScanPreferences';
import {
  createProtectionDiagnosticSession,
  runProtectionDiagnostics,
  type DiagnosticIO,
} from './protectionDiagnostics';

const url = 'https://example.test';
const context = { tabId: 7, windowId: 2, origin: url };
function fixture(overrides: Partial<DiagnosticIO> = {}) {
  const request = vi.fn(async (target: string) =>
    target.endsWith('/health')
      ? Response.json({ status: 'healthy', version: '1' })
      : Response.json({ status: 'ready', model: 'preflight_verified' }),
  );
  const io: DiagnosticIO = {
    tab: async () => ({ id: 7, windowId: 2, active: true, incognito: false, url }),
    privateProcess: () => false,
    read: async () => ({ [BACKGROUND_ANALYSIS_ENABLED_KEY]: true, [LINK_SCAN_ENABLED]: true }),
    contains: async () => true,
    request,
    ...overrides,
  };
  return { io, request };
}
const signal = () => new AbortController().signal;

describe('manual protection diagnostic', () => {
  it('checks one fixed endpoint pair, with no page data or credentials', async () => {
    const { io, request } = fixture();
    const result = await runProtectionDiagnostics(context, io, signal());
    expect(result.local.background).toBe('active');
    expect(result.local.links).toBe('optIn');
    expect(result.local.automatic).toBe('off');
    expect(result.liveness).toBe('healthy');
    expect(result.model).toBe('preflight');
    expect(request.mock.calls.map((x) => x[0])).toEqual([
      API_BASE_URL + '/health',
      API_BASE_URL + '/readiness',
    ]);
    for (const [, init] of request.mock.calls as unknown as [string, RequestInit][]) {
      expect(init).toMatchObject({ ...API_PRIVACY_OPTIONS, method: 'GET' });
      expect(init.body).toBeUndefined();
      expect(init.headers).toBeUndefined();
    }
  });
  it.each([
    [200, { status: 'ready', model: 'loaded_verified' }, 'loaded'],
    [503, { status: 'not_ready', model: 'unavailable' }, 'unavailable'],
    [503, { status: 'not_ready', model: 'unknown' }, 'notReadyUnknown'],
    [404, {}, 'legacy'],
    [405, {}, 'legacy'],
    [200, { status: 'ready', model: 'invented' }, 'unknown'],
    [503, { status: 'ready', model: 'loaded_verified' }, 'unknown'],
    [200, { status: 'not_ready', model: 'unavailable' }, 'unknown'],
    [302, {}, 'unknown'],
  ] as const)(
    'validates HTTP %s and body before interpreting readiness',
    async (status, body, expected) => {
      const { io } = fixture({
        request: async (target) =>
          target.endsWith('/health')
            ? Response.json({ status: 'healthy' })
            : Response.json(body, { status }),
      });
      expect((await runProtectionDiagnostics(context, io, signal())).model).toBe(expected);
    },
  );
  it('does not contact the API in private, excluded or stale contexts', async () => {
    for (const overrides of [
      { privateProcess: () => true },
      { tab: async () => ({ id: 8, windowId: 2, incognito: false, active: true, url }) },
      { tab: async () => ({ id: 7, windowId: 2, incognito: true, active: true, url }) },
      { read: async () => ({ [LINK_SCAN_EXCLUSIONS]: [url] }) },
      {
        read: async () => {
          throw Error('storage');
        },
      },
    ]) {
      const { io, request } = fixture(overrides);
      const result = await runProtectionDiagnostics(context, io, signal());
      expect(result.liveness).toBe('notChecked');
      expect(request).not.toHaveBeenCalled();
    }
  });
  it('does not turn denied/lost permissions into an active status', async () => {
    const { io } = fixture({ contains: async () => false });
    const result = await runProtectionDiagnostics(context, io, signal());
    expect(result.local.background).toBe('unknown');
    expect(result.local.links).toBe('unknown');
  });
  it('does not contact readiness after an invalid health response', async () => {
    const request = vi.fn(async () => new Response('invalid'));
    const { io } = fixture({ request });
    const result = await runProtectionDiagnostics(context, io, signal());
    expect(result.liveness).toBe('unknown');
    expect(result.model).toBe('notChecked');
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('bounds response body sizes and time including uncooperative transport', async () => {
    const { io } = fixture({ request: async () => new Response('x'.repeat(5000)) });
    expect((await runProtectionDiagnostics(context, io, signal())).liveness).toBe('unknown');
    const stalled = fixture({ request: () => new Promise(() => {}) });
    const result = await runProtectionDiagnostics(context, stalled.io, signal(), 5);
    expect(result.liveness).toBe('unknown');
  });
  it('aborts and fences in-flight work without issuing readiness for stale navigation', async () => {
    const abort = new AbortController();
    const request = vi.fn(async () => {
      abort.abort();
      return Response.json({ status: 'healthy' });
    });
    const { io } = fixture({ request });
    await expect(runProtectionDiagnostics(context, io, abort.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
});

it('runs one explicit session check; invalidation and close fence stalled attempts', async () => {
  let resolve!: (value: Response) => void;
  let requested!: () => void;
  const started = new Promise<void>((r) => {
    requested = r;
  });
  const request = vi.fn(() => {
    requested();
    return new Promise<Response>((r) => {
      resolve = r;
    });
  });
  const { io } = fixture({ request });
  const publish = vi.fn();
  const session = createProtectionDiagnosticSession(io, publish);
  const first = session.check(context);
  const duplicate = session.check(context);
  await started;
  expect(request).toHaveBeenCalledTimes(1);
  session.invalidate();
  await Promise.all([first, duplicate]);
  resolve(Response.json({ status: 'healthy' }));
  await Promise.resolve();
  expect(publish.mock.calls.map((x) => x[0])).toEqual([
    { status: 'checking' },
    { status: 'changed' },
  ]);
  session.dispose();
  await session.check(context);
  expect(request).toHaveBeenCalledTimes(1);
});

it('does not claim API or model were checked if local IPC timed out', async () => {
  const { io, request } = fixture({ read: () => new Promise(() => {}) });
  const result = await runProtectionDiagnostics(context, io, signal(), 5);
  expect(result).toMatchObject({ scope: 'timeout', liveness: 'notChecked', model: 'notChecked' });
  expect(request).not.toHaveBeenCalled();
});
