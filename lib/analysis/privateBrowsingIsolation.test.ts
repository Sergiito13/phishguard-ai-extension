import assert from 'node:assert/strict';
import { afterEach, describe, it, vi } from 'vitest';
import type { AnalysisResponse } from '../../types/analysis';
import { API_BASE_URL } from '../api/analysisContract';
import { regularHistoryContext } from '../history/historyAccess';
import { analysisPrivacy, matchesScopedNavigation } from './analysisContext';
import { AnalysisCoordinator, analyzePrivateOrigin } from './analysisCoordinator';
import { AnalysisCache } from './analysisCache';

const origin = 'https://private-fixture.example.test';
const context = { tabId: 7, origin };
const regularTab = { id: 7, windowId: 4, url: origin + '/page', active: true, incognito: false };
const privateTab = { ...regularTab, incognito: true };

const result = (phishing_score: number): AnalysisResponse => ({
  url: origin + '/',
  prediction: 'not_flagged',
  phishing_score,
  threshold: 0.5,
  calibrated: false,
  model_version: 'fixture-v1',
  features_analyzed: 1,
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('PRIV-004 browser-provided privacy context', () => {
  it('accepts an explicitly regular tab in a normal process', () => {
    assert.equal(analysisPrivacy(regularTab, false), false);
    assert.equal(analysisPrivacy(regularTab), false);
  });

  it('recognizes a private tab even in a spanning process', () => {
    assert.equal(analysisPrivacy(privateTab, false), true);
  });

  it('recognizes a private tab in a private process', () => {
    assert.equal(analysisPrivacy(privateTab, true), true);
  });

  it('rejects a regular tab reported by a private process', () => {
    assert.equal(analysisPrivacy(regularTab, true), undefined);
  });

  it('rejects missing tab metadata', () => {
    assert.equal(analysisPrivacy(undefined), undefined);
  });

  it('rejects an absent incognito flag in either process', () => {
    assert.equal(analysisPrivacy({}, false), undefined);
    assert.equal(analysisPrivacy({}, true), undefined);
  });

  it('does not coerce malformed privacy values', () => {
    for (const incognito of [0, 1, 'false', 'true', null]) {
      assert.equal(analysisPrivacy({ incognito } as unknown as { incognito?: boolean }), undefined);
    }
  });

  it('still withholds regular history context in private and unknown cases', () => {
    assert.equal(regularHistoryContext(privateTab, false), undefined);
    assert.equal(regularHistoryContext(regularTab, true), undefined);
    assert.equal(regularHistoryContext({ ...regularTab, incognito: undefined }), undefined);
    assert.deepEqual(regularHistoryContext(regularTab, false), { tabId: 7, windowId: 4 });
  });
});

describe('PRIV-004 bound window and navigation rechecks', () => {
  it('accepts an unchanged regular context', () => {
    assert.equal(matchesScopedNavigation(context, regularTab, 4, false, false), true);
  });

  it('accepts an unchanged private context in either process', () => {
    assert.equal(matchesScopedNavigation(context, privateTab, 4, true, false), true);
    assert.equal(matchesScopedNavigation(context, privateTab, 4, true, true), true);
  });

  it('rejects missing or invalid initial window identity', () => {
    for (const windowId of [undefined, -1, 0.5, Infinity]) {
      assert.equal(matchesScopedNavigation(context, regularTab, windowId, false), false);
    }
  });

  it('rejects a missing initial privacy decision', () => {
    assert.equal(matchesScopedNavigation(context, regularTab, 4, undefined), false);
  });

  it('rejects a different window even with identical tab and origin', () => {
    assert.equal(matchesScopedNavigation(context, { ...regularTab, windowId: 5 }, 4, false), false);
  });

  it('rejects regular to private scope changes', () => {
    assert.equal(matchesScopedNavigation(context, privateTab, 4, false), false);
  });

  it('rejects private to regular scope changes', () => {
    assert.equal(matchesScopedNavigation(context, regularTab, 4, true), false);
  });

  it('rejects missing privacy metadata during a recheck', () => {
    assert.equal(matchesScopedNavigation(context, { ...regularTab, incognito: undefined }, 4, false), false);
  });

  it('rejects a changed process context', () => {
    assert.equal(matchesScopedNavigation(context, regularTab, 4, false, true), false);
  });

  it('rejects another tab or an inactive tab', () => {
    assert.equal(matchesScopedNavigation(context, { ...regularTab, id: 8 }, 4, false), false);
    assert.equal(matchesScopedNavigation(context, { ...regularTab, active: false }, 4, false), false);
  });

  it('rejects changed origin or a closed tab', () => {
    assert.equal(matchesScopedNavigation(context, { ...regularTab, url: 'https://other.example.test/' }, 4, false), false);
    assert.equal(matchesScopedNavigation(context, undefined, 4, false), false);
  });

  it('still matches normalized same-origin navigation without private URL components', () => {
    assert.equal(matchesScopedNavigation(context, { ...privateTab, url: origin + '/path?value=fixture#fragment' }, 4, true), true);
  });
});

describe('PRIV-004 actual isolated coordinator path (mocked network)', () => {
  it('does not consume or populate the regular cache/history and does not reuse private results', async () => {
    const cache = new AnalysisCache();
    let begins = 0;
    let records = 0;
    let regularCalls = 0;
    let privateCalls = 0;
    const regular = new AnalysisCoordinator(cache, async () => {
      regularCalls++;
      return result(0.1);
    }, {
      begin: async () => ++begins,
      record: async () => { records++; },
    });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      assert.equal(url, API_BASE_URL + '/analyze');
      assert.equal(init.body, JSON.stringify({ url: origin + '/' }));
      privateCalls++;
      return Response.json(result(0.2 + privateCalls / 100));
    });

    assert.equal((await regular.analyze(origin)).source, 'network');
    const signal = new AbortController().signal;
    const first = await analyzePrivateOrigin(origin, signal);
    const second = await analyzePrivateOrigin(origin, signal);
    assert.equal(first.source, 'network');
    assert.equal(second.source, 'network');
    assert.notEqual(first.result.phishing_score, second.result.phishing_score);
    const cached = await regular.analyze(origin);
    assert.equal(cached.source, 'cache');
    assert.equal(cached.result.phishing_score, 0.1);
    assert.equal(privateCalls, 2);
    assert.equal(regularCalls, 1);
    assert.equal(begins, 1);
    assert.equal(records, 1);
  });

  it('does not start a private network request after cancellation', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', async () => { calls++; return Response.json(result(0.2)); });
    const ctrl = new AbortController();
    ctrl.abort();
    await assert.rejects(() => analyzePrivateOrigin(origin, ctrl.signal), { name: 'AbortError' });
    assert.equal(calls, 0);
  });
});
