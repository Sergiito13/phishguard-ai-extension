import { describe, expect, it, vi } from 'vitest';
import { HistorySynchronization, type HistorySnapshot } from './analysisHistorySync';

const empty: HistorySnapshot = { enabled: false, entries: [] };
const populated: HistorySnapshot = {
  enabled: true,
  entries: [
    {
      id: '1',
      origin: 'https://example.com',
      hostname: 'example.com',
      checkedAt: 1,
      prediction: 'not_flagged',
      score: 0.1,
      modelVersion: 'v1',
    },
  ],
};
function deferred() {
  let resolve!: (value: HistorySnapshot) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<HistorySnapshot>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function setup() {
  const read = vi.fn<() => Promise<HistorySnapshot>>();
  const publish = vi.fn();
  const fail = vi.fn();
  return { read, publish, fail, sync: new HistorySynchronization(read, publish, fail) };
}
describe('HistorySynchronization', () => {
  it('publishes the initial snapshot', async () => {
    const { read, publish, sync } = setup();
    read.mockResolvedValue(populated);
    await sync.refresh();
    expect(publish).toHaveBeenCalledWith(populated);
  });
  it('does not resurrect cleared entries or old consent', async () => {
    const { read, publish, sync } = setup();
    const old = deferred();
    read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(empty);
    const first = sync.refresh();
    await sync.refresh();
    old.resolve(populated);
    await first;
    expect(publish.mock.calls).toEqual([[empty]]);
  });
  it('ignores stale errors after a newer success', async () => {
    const { read, publish, fail, sync } = setup();
    const old = deferred();
    read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(empty);
    const first = sync.refresh();
    await sync.refresh();
    old.reject(new Error('old'));
    await first;
    expect(publish).toHaveBeenCalledTimes(1);
    expect(fail).not.toHaveBeenCalled();
  });
  it('reports the current read error and permits recovery', async () => {
    const { read, publish, fail, sync } = setup();
    read.mockRejectedValueOnce(new Error('storage')).mockResolvedValueOnce(populated);
    await sync.refresh();
    await sync.refresh();
    expect(fail).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(populated);
  });
  it('ignores pending success after disposal', async () => {
    const { read, publish, sync } = setup();
    const work = deferred();
    read.mockReturnValue(work.promise);
    const pending = sync.refresh();
    sync.dispose();
    work.resolve(populated);
    await pending;
    expect(publish).not.toHaveBeenCalled();
  });
  it('ignores pending errors after disposal', async () => {
    const { read, fail, sync } = setup();
    const work = deferred();
    read.mockReturnValue(work.promise);
    const pending = sync.refresh();
    sync.dispose();
    work.reject(new Error('closed'));
    await pending;
    expect(fail).not.toHaveBeenCalled();
  });
  it('does not read after disposal', async () => {
    const { read, sync } = setup();
    sync.dispose();
    await sync.refresh();
    expect(read).not.toHaveBeenCalled();
  });
});
