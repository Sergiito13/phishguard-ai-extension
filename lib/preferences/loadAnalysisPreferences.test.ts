import { describe, expect, it } from 'vitest';
import {
  AUTO_ANALYZE_ON_OPEN_KEY as AUTO,
  BACKGROUND_ANALYSIS_ENABLED_KEY as BACKGROUND,
  THREAT_NOTIFICATIONS_ENABLED_KEY as NOTIFICATIONS,
  IN_PAGE_WARNINGS_ENABLED_KEY as WARNINGS,
} from './analysisPreferences';
import { loadAnalysisPreferences, type PreferenceLoadIO } from './loadAnalysisPreferences';

const enabled = { [AUTO]: true, [BACKGROUND]: true, [NOTIFICATIONS]: true, [WARNINGS]: true };
const allGranted = {
  autoAnalyzeOnOpen: true,
  backgroundAnalysisEnabled: true,
  threatNotificationsEnabled: true,
  inPageWarningsEnabled: true,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture(stored: Record<string, unknown> = enabled) {
  const reads: string[][] = [];
  const checks: Parameters<PreferenceLoadIO['contains']>[0][] = [];
  const writes: Record<string, boolean>[] = [];
  const io: PreferenceLoadIO = {
    read: async (keys) => {
      reads.push(keys);
      return stored;
    },
    contains: async (query) => {
      checks.push(query);
      return true;
    },
    write: async (changes) => {
      writes.push(changes);
    },
  };
  const controller = new AbortController();
  return { io, reads, checks, writes, controller };
}

describe('loadAnalysisPreferences', () => {
  it('reads exactly four distinct keys and skips checks and writes by default', async () => {
    const { io, reads, checks, writes, controller } = fixture({});
    expect(await loadAnalysisPreferences(io, controller.signal)).toEqual({
      autoAnalyzeOnOpen: false,
      backgroundAnalysisEnabled: false,
      threatNotificationsEnabled: false,
      inPageWarningsEnabled: false,
    });
    expect(reads).toEqual([[AUTO, BACKGROUND, NOTIFICATIONS, WARNINGS]]);
    expect(checks).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('requires literal true for stored opt-ins', async () => {
    const { io, checks, writes, controller } = fixture({
      [AUTO]: 'true',
      [BACKGROUND]: 1,
      [NOTIFICATIONS]: null,
      [WARNINGS]: {},
    });
    expect(await loadAnalysisPreferences(io, controller.signal)).toEqual({
      autoAnalyzeOnOpen: false,
      backgroundAnalysisEnabled: false,
      threatNotificationsEnabled: false,
      inPageWarningsEnabled: false,
    });
    expect(checks).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('starts all three permission checks before any of them completes', async () => {
    const { io, checks, writes, controller } = fixture();
    const tabs = deferred<boolean>();
    const notifications = deferred<boolean>();
    const warnings = deferred<boolean>();
    io.contains = (query) => {
      checks.push(query);
      if (query.permissions.includes('tabs')) return tabs.promise;
      if (query.permissions.includes('notifications')) return notifications.promise;
      return warnings.promise;
    };
    const pending = loadAnalysisPreferences(io, controller.signal);
    await Promise.resolve();
    expect(checks).toEqual([
      { permissions: ['tabs'] },
      { permissions: ['notifications'] },
      { permissions: ['scripting'], origins: ['http://*/*', 'https://*/*'] },
    ]);
    // Deliberately complete in a different order than invocation.
    warnings.resolve(true);
    notifications.resolve(false);
    tabs.resolve(true);
    expect(await pending).toEqual({ ...allGranted, threatNotificationsEnabled: false });
    expect(writes).toEqual([{ [NOTIFICATIONS]: false }]);
  });

  it('does not write when all enabled permissions are granted', async () => {
    const { io, checks, writes, controller } = fixture();
    expect(await loadAnalysisPreferences(io, controller.signal)).toEqual(allGranted);
    expect(checks).toHaveLength(3);
    expect(writes).toEqual([]);
  });

  it('repairs three revoked permissions in one write without modifying auto-analysis', async () => {
    const { io, writes, controller } = fixture();
    io.contains = async () => false;
    expect(await loadAnalysisPreferences(io, controller.signal)).toEqual({
      ...allGranted,
      backgroundAnalysisEnabled: false,
      threatNotificationsEnabled: false,
      inPageWarningsEnabled: false,
    });
    expect(writes).toEqual([{ [BACKGROUND]: false, [NOTIFICATIONS]: false, [WARNINGS]: false }]);
  });

  it('checks enabled opt-ins independently even when background monitoring is off', async () => {
    const { io, checks, writes, controller } = fixture({ [WARNINGS]: true });
    expect(await loadAnalysisPreferences(io, controller.signal)).toEqual({
      autoAnalyzeOnOpen: false,
      backgroundAnalysisEnabled: false,
      threatNotificationsEnabled: false,
      inPageWarningsEnabled: true,
    });
    expect(checks).toEqual([
      { permissions: ['scripting'], origins: ['http://*/*', 'https://*/*'] },
    ]);
    expect(writes).toEqual([]);
  });

  it('does not repair any opt-in when a permission lookup rejects', async () => {
    const { io, writes, controller } = fixture();
    io.contains = async (query) => {
      if (query.permissions.includes('notifications')) throw new Error('lookup failed');
      return false;
    };
    await expect(loadAnalysisPreferences(io, controller.signal)).rejects.toThrow('lookup failed');
    expect(writes).toEqual([]);
  });

  it('propagates read failures without checks or writes', async () => {
    const { io, checks, writes, controller } = fixture();
    io.read = async () => {
      throw new Error('read failed');
    };
    await expect(loadAnalysisPreferences(io, controller.signal)).rejects.toThrow('read failed');
    expect(checks).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('does not return ready preferences if the repair fails', async () => {
    const { io, controller } = fixture();
    io.contains = async () => false;
    io.write = async () => {
      throw new Error('write failed');
    };
    await expect(loadAnalysisPreferences(io, controller.signal)).rejects.toThrow('write failed');
  });

  it('skips all IPC when already cancelled', async () => {
    const { io, reads, checks, writes, controller } = fixture();
    controller.abort();
    expect(await loadAnalysisPreferences(io, controller.signal)).toBeUndefined();
    expect(reads).toEqual([]);
    expect(checks).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('skips permission checks when cancelled during storage read', async () => {
    const { io, checks, writes, controller } = fixture();
    const read = deferred<Record<string, unknown>>();
    io.read = () => read.promise;
    const pending = loadAnalysisPreferences(io, controller.signal);
    controller.abort();
    read.resolve(enabled);
    expect(await pending).toBeUndefined();
    expect(checks).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('skips repairs when cancelled during permission checks', async () => {
    const { io, writes, controller } = fixture();
    const check = deferred<boolean>();
    io.contains = () => check.promise;
    const pending = loadAnalysisPreferences(io, controller.signal);
    await Promise.resolve();
    controller.abort();
    check.resolve(false);
    expect(await pending).toBeUndefined();
    expect(writes).toEqual([]);
  });

  it('does not publish an obsolete snapshot when cancelled during a dispatched write', async () => {
    const { io, controller } = fixture();
    const started = deferred<void>();
    const write = deferred<void>();
    io.contains = async () => false;
    io.write = () => {
      started.resolve(undefined);
      return write.promise;
    };
    const pending = loadAnalysisPreferences(io, controller.signal);
    await started.promise;
    controller.abort();
    write.resolve(undefined);
    expect(await pending).toBeUndefined();
  });
});
