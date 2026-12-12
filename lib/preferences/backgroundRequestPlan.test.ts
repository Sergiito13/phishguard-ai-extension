import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  BACKGROUND_ANALYSIS_ENABLED_KEY as background,
  IN_PAGE_WARNINGS_ENABLED_KEY as warnings,
  THREAT_NOTIFICATIONS_ENABLED_KEY as notifications,
  INTERFACE_LANGUAGE_KEY as language,
} from './analysisPreferences';
import { applyPermissionRevocation, readWarningPreferences } from './backgroundRequestPlan';

function setup() {
  const calls: string[] = [];
  const writes: Record<string, false>[] = [];
  const effects = {
    stop: () => {
      calls.push('stop');
    },
    hideWarnings: () => {
      calls.push('hide');
    },
    clearNotifications: () => {
      calls.push('clear');
    },
    write: async (changes: Record<string, false>) => {
      calls.push('write');
      writes.push({ ...changes });
    },
  };
  return { calls, writes, effects };
}

describe('permission revocation requests', () => {
  it('batches all four previous writes and avoids duplicate cleanup', async () => {
    const { effects, calls, writes } = setup();
    await applyPermissionRevocation(
      {
        permissions: ['tabs', 'scripting', 'notifications'],
        origins: ['http://*/*', 'https://*/*'],
      },
      effects,
    );
    assert.deepEqual(calls, ['stop', 'write']);
    assert.deepEqual(writes, [{ [background]: false, [warnings]: false, [notifications]: false }]);
  });
  it('keeps independent opt-ins when tabs alone is removed', async () => {
    const { effects, calls, writes } = setup();
    await applyPermissionRevocation({ permissions: ['tabs'] }, effects);
    assert.deepEqual(calls, ['stop', 'write']);
    assert.deepEqual(writes, [{ [background]: false }]);
  });
  it('deduplicates scripting and host revocation', async () => {
    const { effects, calls, writes } = setup();
    await applyPermissionRevocation(
      { permissions: ['scripting'], origins: ['https://*/*'] },
      effects,
    );
    assert.deepEqual(calls, ['hide', 'write']);
    assert.deepEqual(writes, [{ [warnings]: false }]);
  });
  it('handles either wide host origin without scripting removal', async () => {
    for (const origin of ['http://*/*', 'https://*/*']) {
      const { effects, calls, writes } = setup();
      await applyPermissionRevocation({ origins: [origin] }, effects);
      assert.deepEqual(calls, ['hide', 'write']);
      assert.deepEqual(writes, [{ [warnings]: false }]);
    }
  });
  it('clears only notification consent for notification removal', async () => {
    const { effects, calls, writes } = setup();
    await applyPermissionRevocation({ permissions: ['notifications'] }, effects);
    assert.deepEqual(calls, ['clear', 'write']);
    assert.deepEqual(writes, [{ [notifications]: false }]);
  });
  it('batches independent warning and notification cleanup', async () => {
    const { effects, calls, writes } = setup();
    await applyPermissionRevocation({ permissions: ['scripting', 'notifications'] }, effects);
    assert.deepEqual(calls, ['hide', 'clear', 'write']);
    assert.deepEqual(writes, [{ [warnings]: false, [notifications]: false }]);
  });
  it('does not write for unrelated or empty removals', async () => {
    const { effects, calls, writes } = setup();
    await applyPermissionRevocation({}, effects);
    await applyPermissionRevocation(
      { permissions: ['storage'], origins: ['https://example.com/*'] },
      effects,
    );
    assert.deepEqual(calls, []);
    assert.deepEqual(writes, []);
  });
  it('stops services before awaiting storage and propagates write failures', async () => {
    const { effects, calls } = setup();
    const pending = applyPermissionRevocation(
      { permissions: ['tabs'] },
      {
        ...effects,
        write: async () => {
          calls.push('write');
          throw new Error('storage');
        },
      },
    );
    assert.deepEqual(calls, ['stop', 'write']);
    await assert.rejects(pending, /storage/);
  });
});

describe('warning preference requests', () => {
  it('reads both opt-ins and language in one call', async () => {
    const calls: string[][] = [];
    const result = await readWarningPreferences(async (keys) => {
      calls.push(keys);
      return { [background]: true, [warnings]: true, [language]: 'es-ES' };
    });
    assert.deepEqual(calls, [[background, warnings, language]]);
    assert.deepEqual(result, { enabled: true, language: 'es-ES' });
  });
  it('requires both explicit boolean opt-ins', async () => {
    for (const stored of [
      {},
      { [background]: true },
      { [warnings]: true },
      { [background]: false, [warnings]: true },
      { [background]: true, [warnings]: false },
      { [background]: 'true', [warnings]: true },
      { [background]: true, [warnings]: 1 },
    ]) {
      assert.deepEqual(await readWarningPreferences(async () => stored), { enabled: false });
    }
  });
  it('keeps the existing browser-language fallback for missing or non-string values', async () => {
    for (const value of [undefined, null, 123, {}]) {
      assert.deepEqual(
        await readWarningPreferences(async () => ({
          [background]: true,
          [warnings]: true,
          [language]: value,
        })),
        { enabled: true, language: undefined },
      );
    }
  });
  it('does not cache consent or language between reads', async () => {
    let enabled = true;
    const read = async () => ({ [background]: true, [warnings]: enabled, [language]: 'en' });
    assert.deepEqual(await readWarningPreferences(read), { enabled: true, language: 'en' });
    enabled = false;
    assert.deepEqual(await readWarningPreferences(read), { enabled: false });
  });
  it('propagates read failures rather than treating missing data as consent', async () => {
    await assert.rejects(
      readWarningPreferences(async () => {
        throw new Error('storage');
      }),
      /storage/,
    );
  });
});
