import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  AUTO_ANALYZE_ON_OPEN_KEY as AUTO,
  BACKGROUND_ANALYSIS_ENABLED_KEY as BACKGROUND,
  THREAT_NOTIFICATIONS_ENABLED_KEY as NOTIFICATIONS,
  IN_PAGE_WARNINGS_ENABLED_KEY as WARNINGS,
} from './analysisPreferences';
import { createPreferencesRecovery, initialPreferencesState } from './preferencesRecovery';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture(data: Record<string, unknown> = {}) {
  type IO = Parameters<typeof createPreferencesRecovery>[0];
  const counts = { reads: 0, checks: 0, prompts: 0, writes: 0 };
  const states = [initialPreferencesState];
  const io: IO = {
    async read() {
      counts.reads++;
      return { ...data };
    },
    async contains() {
      counts.checks++;
      return true;
    },
    async request() {
      counts.prompts++;
      return true;
    },
    async write(values) {
      counts.writes++;
      Object.assign(data, values);
    },
  };
  const recovery = createPreferencesRecovery(io, (state) => states.push(state));
  return { io, recovery, counts, data, states, state: () => states.at(-1)! };
}

describe('preference recovery', () => {
  it('recovers from an initial read failure without prompting', async () => {
    const f = fixture({ [AUTO]: true });
    const read = f.io.read;
    f.io.read = async () => {
      throw new Error('read failed');
    };
    await f.recovery.load();
    assert.equal(f.state().status, 'error');
    assert.equal(f.state().autoAnalyzeOnOpen, false);
    await f.recovery.change('backgroundAnalysisEnabled', true);
    f.io.read = read;
    await f.recovery.load();
    assert.equal(f.state().status, 'ready');
    assert.equal(f.state().autoAnalyzeOnOpen, true);
    assert.equal(f.counts.prompts, 0);
    assert.equal(f.counts.writes, 0);
  });

  it('preserves the last confirmed state after a failed write and allows another user action', async () => {
    const f = fixture({ [AUTO]: true });
    await f.recovery.load();
    const write = f.io.write;
    f.io.write = async () => {
      throw new Error('write failed');
    };
    await f.recovery.change('autoAnalyzeOnOpen', false);
    assert.equal(f.state().status, 'error');
    assert.equal(f.state().autoAnalyzeOnOpen, true);
    f.io.write = write;
    await f.recovery.load();
    assert.equal(f.counts.writes, 0);
    await f.recovery.change('autoAnalyzeOnOpen', false);
    assert.equal(f.state().status, 'ready');
    assert.equal(f.state().autoAnalyzeOnOpen, false);
    assert.equal(f.counts.writes, 1);
  });

  it('reads back an ambiguous write rather than replaying it', async () => {
    const f = fixture();
    await f.recovery.load();
    const write = f.io.write;
    f.io.write = async (values) => {
      await write(values);
      throw new Error('acknowledgment lost');
    };
    await f.recovery.change('autoAnalyzeOnOpen', true);
    assert.equal(f.state().status, 'error');
    assert.equal(f.state().autoAnalyzeOnOpen, false);
    await f.recovery.load();
    assert.equal(f.state().status, 'ready');
    assert.equal(f.state().autoAnalyzeOnOpen, true);
    assert.equal(f.counts.writes, 1);
  });

  it('rechecks permission on retry and repairs revoked consent', async () => {
    const f = fixture({ [BACKGROUND]: true });
    f.io.contains = async () => {
      throw new Error('permission read failed');
    };
    await f.recovery.load();
    assert.equal(f.state().status, 'error');
    assert.equal(f.counts.writes, 0);
    f.io.contains = async () => false;
    await f.recovery.load();
    assert.equal(f.state().status, 'ready');
    assert.equal(f.state().backgroundAnalysisEnabled, false);
    assert.equal(f.data[BACKGROUND], false);
    assert.equal(f.counts.prompts, 0);
    assert.equal(f.counts.writes, 1);
  });

  it('coalesces repeated retry clicks while a read is pending', async () => {
    const f = fixture();
    const gate = deferred<Record<string, unknown>>();
    f.io.read = () => {
      f.counts.reads++;
      return gate.promise;
    };
    const loading = f.recovery.load();
    await f.recovery.load();
    await f.recovery.change('autoAnalyzeOnOpen', true);
    assert.equal(f.counts.reads, 1);
    assert.equal(f.counts.writes, 0);
    gate.resolve({});
    await loading;
    assert.equal(f.state().status, 'ready');
  });

  it('rejects overlapping mutations before React has rendered the busy state', async () => {
    const f = fixture();
    await f.recovery.load();
    const gate = deferred<boolean>();
    f.io.request = () => {
      f.counts.prompts++;
      return gate.promise;
    };
    const first = f.recovery.change('backgroundAnalysisEnabled', true);
    assert.equal(f.counts.prompts, 1);
    assert.equal(f.state().status, 'saving');
    await f.recovery.change('inPageWarningsEnabled', true);
    await f.recovery.load();
    assert.equal(f.counts.prompts, 1);
    assert.equal(f.counts.reads, 1);
    gate.resolve(true);
    await first;
    assert.equal(f.counts.writes, 1);
    assert.equal(f.data[BACKGROUND], true);
    assert.equal(f.data[WARNINGS], undefined);
  });

  it('reports denied permission without persisting an opt-in', async () => {
    const f = fixture();
    await f.recovery.load();
    f.io.request = async () => false;
    await f.recovery.change('threatNotificationsEnabled', true);
    assert.equal(f.state().status, 'ready');
    assert.equal(f.state().notificationsPermissionDenied, true);
    assert.equal(f.state().threatNotificationsEnabled, false);
    assert.equal(f.counts.writes, 0);
  });

  it('recovers from a permission prompt error without automatically prompting again', async () => {
    const f = fixture();
    await f.recovery.load();
    f.io.request = async () => {
      f.counts.prompts++;
      throw new Error('prompt failed');
    };
    await f.recovery.change('inPageWarningsEnabled', true);
    assert.equal(f.state().status, 'error');
    await f.recovery.load();
    assert.equal(f.state().status, 'ready');
    assert.equal(f.counts.prompts, 1);
    assert.equal(f.counts.writes, 0);
  });

  it('disables a preference without requesting permissions', async () => {
    const f = fixture({ [NOTIFICATIONS]: true });
    await f.recovery.load();
    await f.recovery.change('threatNotificationsEnabled', false);
    assert.equal(f.state().status, 'ready');
    assert.equal(f.data[NOTIFICATIONS], false);
    assert.equal(f.counts.prompts, 0);
  });

  it('does not start a write after disposal during a permission prompt', async () => {
    const f = fixture();
    await f.recovery.load();
    const gate = deferred<boolean>();
    f.io.request = () => gate.promise;
    const pending = f.recovery.change('backgroundAnalysisEnabled', true);
    f.recovery.dispose();
    const count = f.states.length;
    gate.resolve(true);
    await pending;
    assert.equal(f.counts.writes, 0);
    assert.equal(f.states.length, count);
  });

  it('does not publish a late load or start permission checks after disposal', async () => {
    const f = fixture();
    const gate = deferred<Record<string, unknown>>();
    f.io.read = () => gate.promise;
    const pending = f.recovery.load();
    f.recovery.dispose();
    const count = f.states.length;
    gate.resolve({ [BACKGROUND]: true });
    await pending;
    assert.equal(f.counts.checks, 0);
    assert.equal(f.states.length, count);
  });

  it('does not publish a late write or dispatch further work after disposal', async () => {
    const f = fixture();
    await f.recovery.load();
    const gate = deferred<void>();
    f.io.write = () => {
      f.counts.writes++;
      return gate.promise;
    };
    const pending = f.recovery.change('autoAnalyzeOnOpen', true);
    f.recovery.dispose();
    const count = f.states.length;
    gate.resolve(undefined);
    await pending;
    await f.recovery.load();
    await f.recovery.change('autoAnalyzeOnOpen', false);
    assert.equal(f.states.length, count);
    assert.equal(f.counts.writes, 1);
    assert.equal(f.counts.reads, 1);
  });
});
