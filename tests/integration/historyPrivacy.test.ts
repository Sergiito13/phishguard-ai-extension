import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnalysisCoordinator } from '../../lib/analysis/analysisCoordinator';
import { AnalysisCache } from '../../lib/analysis/analysisCache';
import { createAnalysisClient } from '../../lib/api/analysis';
import { AnalysisHistoryService } from '../../lib/history/analysisHistoryService';
import {
  HISTORY_ENABLED_KEY,
  HISTORY_ENTRIES_KEY,
  parseHistoryEntries,
} from '../../lib/history/analysisHistory';
import {
  HistorySynchronization,
  type HistorySnapshot,
} from '../../lib/history/analysisHistorySync';
import { URL, response, pendingFetch, deferred } from './helpers';
vi.mock('wxt/browser', () => ({ browser: {} }));
function setup(enabled = true) {
  const data: Record<string, unknown> = { [HISTORY_ENABLED_KEY]: enabled };
  const storage = {
    get: vi.fn(async () => structuredClone(data)),
    set: vi.fn(async (values: Record<string, unknown>) => {
      Object.assign(data, structuredClone(values));
    }),
  };
  const history = new AnalysisHistoryService(storage);
  const coordinator = new AnalysisCoordinator(new AnalysisCache(), createAnalysisClient(), history);
  const entries = () => parseHistoryEntries(data[HISTORY_ENTRIES_KEY]);
  const snapshot = () => ({ enabled: data[HISTORY_ENABLED_KEY] === true, entries: entries() });
  return { history, coordinator, entries, snapshot, storage, data };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe('History and privacy integration', () => {
  it('records a shared network flight once and never records a cache hit', async () => {
    const s = setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response()),
    );
    await Promise.all([
      s.coordinator.analyze(`${URL}private?token=secret`),
      s.coordinator.analyze(URL),
    ]);
    await s.coordinator.analyze(URL);
    expect(s.entries()).toHaveLength(1);
    expect(s.storage.set).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(s.data)).not.toContain('secret');
    expect(s.entries()[0]?.origin).toBe('https://example.com');
  });
  it('records nothing when consent is disabled at flight creation', async () => {
    const s = setup(false);
    const n = pendingFetch();
    const pending = s.coordinator.analyze(URL);
    await n.started.promise;
    await s.history.setEnabled(true);
    n.work.resolve(response());
    await pending;
    expect(s.entries()).toEqual([]);
  });
  it('clear during HTTP invalidates the pending recording', async () => {
    const s = setup();
    const n = pendingFetch();
    const pending = s.coordinator.analyze(URL);
    await n.started.promise;
    await s.history.clear();
    n.work.resolve(response());
    await pending;
    expect(s.entries()).toEqual([]);
  });
  it('disable and reenable during HTTP invalidates old consent', async () => {
    const s = setup();
    const n = pendingFetch();
    const pending = s.coordinator.analyze(URL);
    await n.started.promise;
    await s.history.setEnabled(false);
    await s.history.setEnabled(true);
    n.work.resolve(response());
    await pending;
    expect(s.entries()).toEqual([]);
  });
  it('an isolated private coordinator does not use regular cache or history', async () => {
    const s = setup();
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetcher);
    await s.coordinator.analyze(URL);
    const isolated = new AnalysisCoordinator(new AnalysisCache(), createAnalysisClient());
    expect((await isolated.analyze(URL, { forceRefresh: true })).source).toBe('network');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(s.storage.set).toHaveBeenCalledTimes(1);
    expect(s.entries()).toHaveLength(1);
  });
  it('a stale snapshot cannot resurrect cleared history', async () => {
    const s = setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response()),
    );
    await s.coordinator.analyze(URL);
    const old = s.snapshot();
    const delayed = deferred<HistorySnapshot>();
    const read = vi.fn(async () => s.snapshot()).mockImplementationOnce(() => delayed.promise);
    const publish = vi.fn();
    const sync = new HistorySynchronization(read, publish, vi.fn());
    const first = sync.refresh();
    await s.history.clear();
    await sync.refresh();
    delayed.resolve(old);
    await first;
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith({ enabled: true, entries: [] });
    sync.dispose();
  });
});
