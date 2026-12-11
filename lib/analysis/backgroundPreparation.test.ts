import { describe, expect, it } from 'vitest';
import { createBackgroundPreparation, prepareAutomaticAnalysis } from './backgroundPreparation';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup() {
  let initializations = 0;
  let authorizations = 0;
  let allowed = true;
  let active = true;
  const work = deferred();
  const prepare = createBackgroundPreparation(() => {
    initializations++;
    return work.promise;
  });
  const automatic = () =>
    prepareAutomaticAnalysis(
      () => active,
      async () => {
        authorizations++;
        return allowed;
      },
      prepare,
    );
  return {
    prepare,
    automatic,
    work,
    counts: () => ({ initializations, authorizations }),
    deny: () => (allowed = false),
    cancel: () => (active = false),
  };
}

describe('background preparation', () => {
  it('does not initialize on construction', () => {
    expect(setup().counts()).toEqual({ initializations: 0, authorizations: 0 });
  });

  it('shares one in-flight preparation and skips warm preparation', async () => {
    const { prepare, work, counts } = setup();
    const first = prepare();
    expect(prepare()).toBe(first);
    work.resolve();
    await first;
    expect(prepare()).toBeUndefined();
    expect(counts().initializations).toBe(1);
  });

  it('allows another attempt after an initialization rejection', async () => {
    let calls = 0;
    const prepare = createBackgroundPreparation(async () => {
      if (++calls === 1) throw new Error('unavailable');
    });
    let rejected = false;
    try {
      await prepare();
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
    await prepare();
    expect(calls).toBe(2);
    expect(prepare()).toBeUndefined();
  });

  it('does not restore when monitoring is not authorized', async () => {
    const fixture = setup();
    fixture.deny();
    expect(await fixture.automatic()).toBe(false);
    expect(fixture.counts()).toEqual({ initializations: 0, authorizations: 1 });
  });

  it('does not authorize an already cancelled request', async () => {
    const fixture = setup();
    fixture.cancel();
    expect(await fixture.automatic()).toBe(false);
    expect(fixture.counts()).toEqual({ initializations: 0, authorizations: 0 });
  });

  it('checks authorization again after cold restoration', async () => {
    const fixture = setup();
    const request = fixture.automatic();
    fixture.work.resolve();
    expect(await request).toBe(true);
    expect(fixture.counts()).toEqual({ initializations: 1, authorizations: 2 });
  });

  it('does not reauthorize a warm request unnecessarily', async () => {
    const fixture = setup();
    const pending = fixture.prepare();
    fixture.work.resolve();
    await pending;
    expect(await fixture.automatic()).toBe(true);
    expect(fixture.counts()).toEqual({ initializations: 1, authorizations: 1 });
  });

  it('rejects permission or consent revoked during restoration', async () => {
    const fixture = setup();
    const pending = fixture.prepare();
    const request = fixture.automatic();
    await Promise.resolve();
    fixture.deny();
    fixture.work.resolve();
    await pending;
    expect(await request).toBe(false);
    expect(fixture.counts().authorizations).toBe(2);
  });

  it('rejects a request cancelled during restoration', async () => {
    const fixture = setup();
    const pending = fixture.prepare();
    const request = fixture.automatic();
    await Promise.resolve();
    fixture.cancel();
    fixture.work.resolve();
    await pending;
    expect(await request).toBe(false);
    expect(fixture.counts().authorizations).toBe(1);
  });

  it('rejects cancellation while the initial authorization is pending', async () => {
    const fixture = setup();
    const request = fixture.automatic();
    fixture.cancel();
    expect(await request).toBe(false);
    expect(fixture.counts().initializations).toBe(0);
  });

  it('shares restoration between a manual and multiple automatic requests', async () => {
    const fixture = setup();
    const manual = fixture.prepare();
    const first = fixture.automatic();
    const second = fixture.automatic();
    fixture.work.resolve();
    await manual;
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(fixture.counts()).toEqual({ initializations: 1, authorizations: 4 });
  });
});
