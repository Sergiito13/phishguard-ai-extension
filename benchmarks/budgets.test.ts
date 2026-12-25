import { describe, expect, it } from 'vitest';
import { BUNDLE_BUDGETS, checkPerformanceBudgets, EXPECTED_COUNTERS } from './budgets';

// Recorded page-link analysis production measurements (unpacked bytes, Windows/Bun).
function baseline() {
  const chrome = {
    totalBytes: 660772,
    popupStartupBytes: 336691,
    popupEntryBytes: 272253,
    javascriptBytes: 452417,
    linkScriptBytes: 15900,
    backgroundBytes: 50483,
    fontBytes: 138892,
  };
  return {
    bundles: { chrome, firefox: { ...chrome, totalBytes: 660889 } },
    counters: {
      concurrentGroupsIncludingWarmup: 120,
      concurrentConsumersPerGroup: 8,
      syntheticApiCalls: 120,
      cachedAnalysisApiCalls: 0,
      sessionReadsIncludingWarmup: 2400,
      sessionStorageSets: 120,
      sessionStorageRemoves: 0,
      pendingFlightsAfterCleanup: 0,
      pendingConsumersAfterCleanup: 0,
    },
  };
}

describe('deterministic performance budgets', () => {
  it('accepts the measured PERF-011 baseline for both browsers', () => {
    const { bundles, counters } = baseline();
    expect(checkPerformanceBudgets(bundles, counters)).toEqual([]);
  });

  it('accepts exact byte limits', () => {
    const bundles = { chrome: { ...BUNDLE_BUDGETS }, firefox: { ...BUNDLE_BUDGETS } };
    expect(checkPerformanceBudgets(bundles, EXPECTED_COUNTERS)).toEqual([]);
  });

  for (const browser of ['chrome', 'firefox'] as const) {
    for (const [metric, limit] of Object.entries(BUNDLE_BUDGETS)) {
      it(`rejects one byte over the ${browser} ${metric} limit`, () => {
        const { bundles, counters } = baseline();
        const oversized = { ...bundles, [browser]: { ...bundles[browser], [metric]: limit + 1 } };
        expect(checkPerformanceBudgets(oversized, counters)).toEqual([
          `${browser}.${metric}: ${limit + 1} bytes exceeds ${limit} bytes`,
        ]);
      });
    }
  }

  for (const [metric, expected] of Object.entries(EXPECTED_COUNTERS)) {
    it(`rejects a changed ${metric} counter`, () => {
      const { bundles, counters } = baseline();
      expect(checkPerformanceBudgets(bundles, { ...counters, [metric]: expected + 1 })).toEqual([
        `workloads.${metric}: expected ${expected}, measured ${expected + 1}`,
      ]);
    });
  }

  it('rejects a missing browser instead of silently checking only one', () => {
    const { bundles, counters } = baseline();
    const violations = checkPerformanceBudgets({ chrome: bundles.chrome }, counters);
    expect(violations).toHaveLength(Object.keys(BUNDLE_BUDGETS).length);
    expect(violations.every((message) => message.startsWith('firefox.'))).toBe(true);
  });

  it('rejects a missing byte measurement', () => {
    const { bundles, counters } = baseline();
    const incomplete: Record<string, unknown> = { ...bundles.chrome };
    delete incomplete.popupStartupBytes;
    expect(checkPerformanceBudgets({ ...bundles, chrome: incomplete }, counters)).toEqual([
      'chrome.popupStartupBytes: missing or invalid byte count',
    ]);
  });

  it('rejects a missing cleanup counter', () => {
    const { bundles, counters } = baseline();
    const incomplete: Record<string, unknown> = { ...counters };
    delete incomplete.pendingConsumersAfterCleanup;
    expect(checkPerformanceBudgets(bundles, incomplete)).toEqual([
      'workloads.pendingConsumersAfterCleanup: missing or invalid counter',
    ]);
  });

  it('rejects invalid byte counts even if they would compare below the budget', () => {
    const { bundles, counters } = baseline();
    for (const value of [undefined, null, NaN, Infinity, -1, 0, 0.5, '331249']) {
      expect(
        checkPerformanceBudgets(
          { ...bundles, chrome: { ...bundles.chrome, popupStartupBytes: value } },
          counters,
        ),
      ).toEqual(['chrome.popupStartupBytes: missing or invalid byte count']);
    }
  });

  it('rejects invalid counters rather than coercing them to numbers', () => {
    const { bundles, counters } = baseline();
    for (const value of [undefined, null, NaN, Infinity, -1, 0.5, '0', false]) {
      expect(
        checkPerformanceBudgets(bundles, { ...counters, cachedAnalysisApiCalls: value }),
      ).toEqual(['workloads.cachedAnalysisApiCalls: missing or invalid counter']);
    }
  });

  it('reports all regressions across both browsers and workloads', () => {
    const { bundles, counters } = baseline();
    bundles.chrome.totalBytes = BUNDLE_BUDGETS.totalBytes + 1;
    bundles.firefox.fontBytes = BUNDLE_BUDGETS.fontBytes + 1;
    expect(
      checkPerformanceBudgets(bundles, { ...counters, pendingFlightsAfterCleanup: 1 }),
    ).toEqual([
      'chrome.totalBytes: 670001 bytes exceeds 670000 bytes',
      'firefox.fontBytes: 140001 bytes exceeds 140000 bytes',
      'workloads.pendingFlightsAfterCleanup: expected 0, measured 1',
    ]);
  });

  it('rejects malformed measurement containers', () => {
    expect(checkPerformanceBudgets(null, [])).toHaveLength(
      2 * Object.keys(BUNDLE_BUDGETS).length + Object.keys(EXPECTED_COUNTERS).length,
    );
  });
});
