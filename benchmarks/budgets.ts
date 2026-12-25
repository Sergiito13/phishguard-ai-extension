/** Raw, unpacked production bytes. Apply the same limits to each browser. */
export const BUNDLE_BUDGETS = {
  // The opt-in link scanner adds 25 KB of measured JS; tighten separate runtime caps instead of removing the guard.
  totalBytes: 670_000,
  popupStartupBytes: 340_000,
  popupEntryBytes: 280_000,
  javascriptBytes: 455_000,
  linkScriptBytes: 17_000,
  backgroundBytes: 52_000,
  fontBytes: 140_000,
} as const;

/** Fixed workload contract: 20 warm-up + 100 measured batches. */
export const EXPECTED_COUNTERS = {
  concurrentGroupsIncludingWarmup: 120,
  concurrentConsumersPerGroup: 8,
  syntheticApiCalls: 120,
  cachedAnalysisApiCalls: 0,
  sessionReadsIncludingWarmup: 2400,
  sessionStorageSets: 120,
  sessionStorageRemoves: 0,
  pendingFlightsAfterCleanup: 0,
  pendingConsumersAfterCleanup: 0,
} as const;

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Return all deterministic regressions; missing or invalid measurements fail closed. */
export function checkPerformanceBudgets(bundles: unknown, counters: unknown): string[] {
  const violations: string[] = [];
  const builds = record(bundles);
  for (const browser of ['chrome', 'firefox']) {
    const bundle = record(builds?.[browser]);
    for (const [metric, limit] of Object.entries(BUNDLE_BUDGETS)) {
      const value = bundle?.[metric];
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
        violations.push(`${browser}.${metric}: missing or invalid byte count`);
      } else if (value > limit) {
        violations.push(`${browser}.${metric}: ${value} bytes exceeds ${limit} bytes`);
      }
    }
  }
  const measuredCounters = record(counters);
  for (const [metric, expected] of Object.entries(EXPECTED_COUNTERS)) {
    const value = measuredCounters?.[metric];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      violations.push(`workloads.${metric}: missing or invalid counter`);
    } else if (value !== expected) {
      violations.push(`workloads.${metric}: expected ${expected}, measured ${value}`);
    }
  }
  return violations;
}
