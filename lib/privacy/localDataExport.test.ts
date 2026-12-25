import { LINK_SCAN_ENABLED, LINK_SCAN_EXCLUSIONS } from '../preferences/linkScanPreferences';
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { buildLocalDataExport, exportLocalData, type LocalExportIO } from './localDataExport';
import { StorageDeadline } from '../storage/storageDeadline';
import type { HistoryTab } from '../history/historyAccess';
import {
  AUTO_ANALYZE_ON_OPEN_KEY, BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY, IN_PAGE_WARNINGS_ENABLED_KEY,
} from '../preferences/analysisPreferences';

const now = Date.UTC(2026, 11, 22, 8);
const context = { tabId: 7, windowId: 4 };
const regularTab = { id: 7, windowId: 4, active: true, incognito: false };
const keys = [
  LINK_SCAN_ENABLED, LINK_SCAN_EXCLUSIONS,
  AUTO_ANALYZE_ON_OPEN_KEY, BACKGROUND_ANALYSIS_ENABLED_KEY,
  THREAT_NOTIFICATIONS_ENABLED_KEY, IN_PAGE_WARNINGS_ENABLED_KEY,
];
const stored = {
  [AUTO_ANALYZE_ON_OPEN_KEY]: true,
  [BACKGROUND_ANALYSIS_ENABLED_KEY]: false,
  [THREAT_NOTIFICATIONS_ENABLED_KEY]: true,
  [IN_PAGE_WARNINGS_ENABLED_KEY]: false,
  [LINK_SCAN_ENABLED]: true,
  [LINK_SCAN_EXCLUSIONS]: ['https://excluded.test/path?token=SECRET'],
  unrelated: 'DO-NOT-EXPORT',
};
function entry(origin = 'https://fixture.example.test', checkedAt = now) {
  return {
    id: 'INTERNAL-ID',
    origin,
    hostname: new URL(origin).hostname,
    checkedAt,
    prediction: 'not_flagged',
    score: 0.1,
    modelVersion: 'INTERNAL-MODEL',
    requestUrl: 'https://fixture.example.test/private?token=SECRET',
    token: 'SECRET',
  };
}
function reply(entries: unknown[] = [entry()], enabled = true, retentionDays: unknown = 0) {
  return { ok: true, history: { enabled, entries, retentionDays, internal: 'SECRET' } };
}
function fixture() {
  const calls: string[] = [];
  const files: { filename: string; json: string }[] = [];
  const io: LocalExportIO = {
    activeTab: async () => { calls.push('tab'); return regularTab; },
    privateProcess: () => false,
    readHistory: async (value) => { calls.push('history'); assert.deepEqual(value, context); return reply(); },
    readPreferences: async (value) => { calls.push('preferences'); assert.deepEqual(value, keys); return stored; },
    readLanguage: () => { calls.push('language'); return 'es'; },
    download: (filename, json) => { calls.push('download'); files.push({ filename, json }); },
  };
  return { io, calls, files };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const run = (io: LocalExportIO, current = () => true, deadline = new StorageDeadline()) =>
  exportLocalData(context, io, current, deadline, () => now);

describe('PRIV-008 schema and minimization', () => {
  it('exports only the versioned schema and allowed fields', () => {
    const data = buildLocalDataExport(stored, reply(), 'es', now);
    assert.deepEqual(data, {
      schemaVersion: 1, exportedAt: '2026-12-22T08:00:00.000Z',
      preferences: {
        autoAnalyzeOnOpen: true, backgroundAnalysisEnabled: false,
        threatNotificationsEnabled: true, inPageWarningsEnabled: false,
        pageLinkScanEnabled: true, pageLinkScanExclusions: ['https://excluded.test'],
        interfaceLanguage: 'es', historyEnabled: true, historyRetentionDays: 0,
      },
      history: [{ origin: 'https://fixture.example.test', checkedAt: now, prediction: 'not_flagged', score: 0.1 }],
    });
    assert.doesNotMatch(JSON.stringify(data), /SECRET|INTERNAL|DO-NOT-EXPORT|requestUrl|token/);
  });
  it('exports empty defaults without inventing a language', () => {
    const data = buildLocalDataExport({}, { ok: true, history: { enabled: false, entries: [] } }, null, now);
    assert.deepEqual(data.preferences, {
      autoAnalyzeOnOpen: false, backgroundAnalysisEnabled: false,
      threatNotificationsEnabled: false, inPageWarningsEnabled: false,
      pageLinkScanEnabled: false, pageLinkScanExclusions: [],
      interfaceLanguage: null, historyEnabled: false, historyRetentionDays: 0,
    });
    assert.deepEqual(data.history, []);
  });
  it('does not coerce stored values or export an unsupported language', () => {
    const data = buildLocalDataExport({ [AUTO_ANALYZE_ON_OPEN_KEY]: 'true' }, reply(), 'SECRET', now);
    assert.equal(data.preferences.autoAnalyzeOnOpen, false);
    assert.equal(data.preferences.interfaceLanguage, null);
  });
  it('retains existing history when recording is disabled', () => {
    const data = buildLocalDataExport(stored, reply([entry()], false), 'es', now);
    assert.equal(data.preferences.historyEnabled, false);
    assert.equal(data.history.length, 1);
  });
  it('drops non-origin URLs, credentials, query, fragment and unsupported schemes', () => {
    const invalid = [
      'https://fixture.example.test/path',
      'https://user:password@fixture.example.test',
      'https://fixture.example.test?token=secret',
      'https://fixture.example.test#secret',
      'file:///local/private.txt',
      'ftp://fixture.example.test',
    ];
    const data = buildLocalDataExport(stored, reply(invalid.map((url) => entry(url))), 'es', now);
    assert.deepEqual(data.history, []);
  });
  it('drops invalid classification, score, hostname and time', () => {
    const entries = [
      { ...entry(), score: 2 },
      { ...entry(), score: NaN },
      { ...entry(), prediction: 'unknown' },
      { ...entry(), hostname: 'other.example.test' },
      { ...entry(), checkedAt: Infinity },
      null, 'SECRET',
    ];
    assert.deepEqual(buildLocalDataExport(stored, reply(entries), 'es', now).history, []);
  });
  it('honors expiry at the retention boundary', () => {
    const day = 86_400_000;
    const entries = [entry('https://recent.example.test', now - 7 * day + 1), entry('https://old.example.test', now - 7 * day)];
    const data = buildLocalDataExport(stored, reply(entries, true, 7), 'es', now);
    assert.equal(data.preferences.historyRetentionDays, 7);
    assert.deepEqual(data.history.map((item) => item.origin), ['https://recent.example.test']);
  });
  it('applies the canonical count limit and deduplication', () => {
    const entries = Array.from({ length: 60 }, (_, i) => entry(`https://host-${i}.example.test`, now - i));
    entries.push(entry('https://host-0.example.test', now - 100));
    const data = buildLocalDataExport(stored, reply(entries), 'es', now);
    assert.equal(data.history.length, 50);
    assert.equal(data.history[0]?.origin, 'https://host-0.example.test');
    assert.equal(data.history[49]?.origin, 'https://host-49.example.test');
  });
  it('rejects malformed or denied history responses', () => {
    for (const value of [null, [], { ok: false }, { ok: true }, { ok: true, history: { enabled: true } }, { ok: true, history: { enabled: 'yes', entries: [] } }]) {
      assert.throws(() => buildLocalDataExport(stored, value, 'es', now));
    }
  });
  it('rejects non-record preferences instead of claiming a complete export', () => {
    for (const value of [null, [], 'SECRET']) {
      assert.throws(() => buildLocalDataExport(value, reply(), 'en', now));
    }
  });
});

describe('PRIV-008 guarded local export', () => {
  it('reads the scoped keys and protected history once, then requests one JSON download', async () => {
    const f = fixture();
    await run(f.io);
    assert.deepEqual(f.calls, ['tab', 'history', 'tab', 'preferences', 'tab', 'language', 'download']);
    assert.equal(f.files.length, 1);
    assert.equal(f.files[0]?.filename, 'phishguard-data-2026-12-22.json');
    assert.deepEqual(JSON.parse(f.files[0]?.json ?? ''), buildLocalDataExport(stored, reply(), 'es', now));
  });
  it('does not read or download without a regular context', async () => {
    const f = fixture();
    await assert.rejects(exportLocalData(undefined, f.io, () => true, new StorageDeadline()));
    assert.deepEqual(f.calls, []);
  });
  it('rejects a private process before IPC or storage', async () => {
    const f = fixture();
    f.io.privateProcess = () => true;
    await assert.rejects(run(f.io));
    assert.deepEqual(f.calls, []);
  });
  it('rejects a private active tab even in a normal process', async () => {
    const f = fixture();
    f.io.activeTab = async () => ({ ...regularTab, incognito: true });
    await assert.rejects(run(f.io));
    assert.deepEqual(f.calls, []);
  });
  it('rejects unknown, inactive or different tabs', async () => {
    const tabs: Array<HistoryTab | undefined> = [undefined, { id: 7, windowId: 4, active: true }, { ...regularTab, active: false }, { ...regularTab, id: 8 }, { ...regularTab, windowId: 5 }];
    for (const tab of tabs) {
      const f = fixture();
      f.io.activeTab = async () => tab;
      await assert.rejects(run(f.io));
      assert.deepEqual(f.calls, []);
    }
  });
  it('stops after history when the active context changes', async () => {
    const f = fixture();
    let queries = 0;
    f.io.activeTab = async () => ++queries === 1 ? regularTab : { ...regularTab, id: 8 };
    await assert.rejects(run(f.io));
    assert.deepEqual(f.calls, ['history']);
    assert.deepEqual(f.files, []);
  });
  it('stops after preferences when the active context changes', async () => {
    const f = fixture();
    let queries = 0;
    f.io.activeTab = async () => ++queries < 3 ? regularTab : { ...regularTab, incognito: true };
    await assert.rejects(run(f.io));
    assert.deepEqual(f.calls, ['history', 'preferences']);
    assert.deepEqual(f.files, []);
  });
  it('does not download after popup disposal during the history read', async () => {
    const f = fixture();
    const pending = deferred<unknown>();
    let live = true;
    f.io.readHistory = () => pending.promise;
    const work = run(f.io, () => live);
    await turn();
    live = false;
    pending.resolve(reply());
    await assert.rejects(work);
    assert.deepEqual(f.calls, ['tab']);
    assert.deepEqual(f.files, []);
  });
  it('does not download after popup disposal during preferences read', async () => {
    const f = fixture();
    const pending = deferred<unknown>();
    let live = true;
    f.io.readPreferences = () => pending.promise;
    const work = run(f.io, () => live);
    await turn();
    live = false;
    pending.resolve(stored);
    await assert.rejects(work);
    assert.deepEqual(f.files, []);
  });
  it('rejects a history error without attempting preference reads', async () => {
    const f = fixture();
    f.io.readHistory = async () => { throw new Error('fixture'); };
    await assert.rejects(run(f.io));
    assert.deepEqual(f.calls, ['tab']);
  });
  it('rejects preference or language read failure without a partial file', async () => {
    const f = fixture();
    f.io.readPreferences = async () => { throw new Error('fixture'); };
    await assert.rejects(run(f.io));
    assert.deepEqual(f.files, []);
    const language = fixture();
    language.io.readLanguage = () => { throw new Error('fixture'); };
    await assert.rejects(run(language.io));
    assert.deepEqual(language.files, []);
  });
  it('rejects a malformed history reply without a partial file', async () => {
    const f = fixture();
    f.io.readHistory = async () => ({ ok: false });
    await assert.rejects(run(f.io));
    assert.deepEqual(f.files, []);
  });
  it('propagates synchronous download failure', async () => {
    const f = fixture();
    f.io.download = () => { throw new Error('fixture'); };
    await assert.rejects(run(f.io));
  });
  it('rejects concurrent attempts while the same deadline is occupied', async () => {
    const f = fixture();
    const pending = deferred<unknown>();
    const deadline = new StorageDeadline();
    f.io.readHistory = () => pending.promise;
    const first = run(f.io, () => true, deadline);
    await turn();
    await assert.rejects(run(f.io, () => true, deadline));
    pending.resolve(reply());
    await first;
    assert.equal(f.files.length, 1);
  });
  it('times out a pending read, fences retry and never downloads late data', async () => {
    const f = fixture();
    const pending = deferred<unknown>();
    const deadline = new StorageDeadline();
    f.io.readHistory = () => pending.promise;
    await assert.rejects(run(f.io, () => true, deadline), /timed out/);
    await assert.rejects(run(f.io, () => true, deadline), /pending/);
    pending.resolve(reply());
    await turn();
    assert.deepEqual(f.calls, ['tab']);
    assert.deepEqual(f.files, []);
    assert.equal(deadline.pending, false);
    f.io.readHistory = async () => reply();
    await run(f.io, () => true, deadline);
    assert.equal(f.files.length, 1);
  });
});
