# Local performance benchmarks

Run from the repository root with the project's pinned Bun version (1.2.5).
Build both browsers immediately before measurement so the artifacts match the source:

```sh
bun run build
bun run build:firefox
bun run benchmark
```

The report is written to `stats-performance.json` (already ignored by Git).
Save a reference copy as `stats-performance-baseline.json` before further changes.
Keep the same runtime, machine, power mode and workloads; close unrelated applications.
Run at least three times for timing comparisons. Record the commit and whether the tree
was dirty. Do not compare timing results across different machines or runtimes.

## What the report measures

- Raw bytes of all production files, scripts, CSS, fonts, and direct popup script entries.
  Per-file gzip sizes are informational; they are not browser download sizes.
  `popupStartupBytes` counts the deduplicated transitive static ES module graph of
  popup scripts and HTML modulepreloads. Dynamic imports are excluded; the metric
  is a static byte estimate, not actual execution time or network traffic.
  Compare both startup and total JavaScript bytes. The PERF-000 baseline had a
  single popup script and no additional JavaScript chunks outside the background
  and content script, so its startup JavaScript equals its popup entry bytes.
- Cache hit and write cost, cached coordinator latency, and one batch of eight
  concurrent consumers sharing a single synthetic analyzer invocation.
- Session cache read-and-flush cost with 100 cached origins and a structured-cloning
  storage mock. Storage calls are counted separately from timing.
- Process heap and RSS before and after the synthetic workload and cleanup.
  These are not browser memory figures or evidence of a memory leak.

Each timing uses 20 warm-up batches and 100 measured batches. Percentiles use
nearest-rank calculation. Batched timings are divided by operations per sample:
these are percentiles of batch averages, not individual-request tail latency.
The concurrent workload reports latency per group, not per subscriber. Counters
include warm-up runs where explicitly indicated.

Only synthetic reserved `.example` origins are used. The injected analyzer never
calls FastAPI or an external endpoint. No telemetry, production instrumentation,
new dependencies or permissions are introduced. Assertions abort the benchmark if
cache hits, request deduplication, or cleanup invariants fail.

Browser cold/warm popup startup, real extension storage IPC, service-worker lifecycle,
and retained heap profiling require separate browser measurements in later phases.
Do not treat this report as an end-to-end browser benchmark or impose timing thresholds
on shared CI runners before collecting a reproducible baseline.

## Enforce performance budgets

After rebuilding both browsers, run `bun run benchmark:check`. It measures the
current output directories and synthetic workloads again, rather than trusting a
saved report. It exits nonzero for any budget violation or benchmark failure.
The existing `bun run benchmark` remains available for informational measurements
(the original workload assertions still apply). Both commands include the limits,
expected counters and outcome in the `budgetCheck` section of the JSON report.

See [performance regression policy](../docs/performance-regression.md) for the
limits and the procedure to investigate a failed check.
