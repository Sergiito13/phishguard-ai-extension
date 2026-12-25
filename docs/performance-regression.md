# PERF-012: Performance regression prevention

The existing required `Validate extension` CI job now runs `bun run benchmark:check`
after tests, TypeScript, lint, both production builds, manifest validation and static
asset validation. No additional job, external service, deployment, runtime dependency,
permission or artifact upload is introduced. CI measures fresh output directories
from the same checkout; local users must rebuild both browsers first.

## Production size budgets

Limits are decimal bytes, not compressed download sizes. Each target must pass
independently. The reference is the measured PERF-011 build at `aeda3f3`.

| Metric                    | Chrome reference (B) | Firefox reference (B) | Maximum per browser (B) |
| ------------------------- | -------------------: | --------------------: | ----------------------: |
| Total package             |               624510 |                624627 |                  650000 |
| Static startup JavaScript |               331249 |                331249 |                  340000 |
| Popup entry scripts       |               266925 |                266925 |                  280000 |
| Total JavaScript          |               417205 |                417205 |                  430000 |
| Fonts                     |               138892 |                138892 |                  140000 |

The limits allow modest growth while preserving the gains from PERF-000 through
PERF-011. Startup JavaScript is the existing static import/modulepreload graph,
not measured browser startup duration. Missing, invalid or oversized metrics fail.

## Deterministic workload contract

The fixed benchmark uses 20 warm-up and 100 measured batches. The gate checks:

| Counter                                          | Required |
| ------------------------------------------------ | -------: |
| Concurrent groups including warm-up              |      120 |
| Consumers per group                              |        8 |
| Synthetic API calls                              |      120 |
| API calls for cached analysis                    |        0 |
| Session reads including warm-up                  |     2400 |
| Session storage sets                             |      120 |
| Session storage removes during measured scenario |        0 |
| Pending flights after cleanup                    |        0 |
| Pending consumers after cleanup                  |        0 |

These are exact counts for the existing workload, not production network traffic.
The existing per-batch assertions remain in place. The health client, permission,
privacy and lifecycle guarantees are also covered by the normal test suite.

## Run and investigate

```sh
bun run build
bun run build:firefox
bun run benchmark:check
```

A successful check prints `[PASS] Performance budgets (Chrome MV3 and Firefox MV2)`.
A violation prints the browser/counter, actual value and limit, and exits nonzero.
The JSON report includes `budgetCheck` when the measurement completes; the CI gate
never reads a previous report. A failed workload assertion or missing build can
abort before a new report is written. Do not use an old report as evidence of a pass.

If a budget fails, inspect the build graph and per-file byte counts in the report,
check the source changes, and reproduce with the pinned Bun version. Reduce the
regression before merging. If a necessary feature genuinely needs a larger budget,
change the limit explicitly in a reviewed PR with before/after evidence and rationale.
Do not weaken the workload contract to conceal a duplicate request or retained consumer.

## Limitations and final browser review

No hard time or heap thresholds are imposed on shared runners. Timing and heap
snapshots remain diagnostic only. The gate cannot establish first-paint time,
interaction latency, or absence of browser memory leaks. Before declaring the
performance phase fully validated, check Chrome and Firefox production builds:

- Open/close the popup repeatedly, test cold and warm starts, and use DevTools or
  React Profiler to inspect interaction and render behavior.
- Navigate between origins while analysis is pending, close the popup and tabs,
  and verify normal/private history separation and warning cancellation.
- Restart the background, revoke optional permissions, and verify that consent and
  warning behavior remain correct.
- Stop and restart FastAPI; verify manual health checks bypass the short cache.
- Use comparable heap snapshots after repeated cycles and garbage collection;
  investigate retained objects rather than interpreting a single process snapshot
  as proof of leak freedom.

The CI gate is a guardrail for deterministic regressions, not a substitute for these
browser checks or a release authorization. No automatic deployment is configured.

## Page-link analysis extension budget

The link analysis feature introduces a separate runtime-only content script and
small background and settings changes. On the existing develop build 965b68b,
total/JS bytes were 635,240/427,143 (Chromium). The feature build measured
660,772/452,417: +25,532 total and +25,274 JavaScript bytes. The popup startup
remains 336,691 bytes, below its unchanged 340,000 limit. To account explicitly
for this new feature, the aggregate ceilings are 670,000 total and 455,000 JS
bytes; the runtime-only link script must be at most 17,000 bytes and background
at most 52,000 bytes. The original popup, font and workload/cancellation limits
remain unchanged. No new dependency or required website host permission was added.
The branded link alert adds the existing logo, a bilingual explicit phishing label
and contextual tooltip. The Chromium build is 662,790 total / 454,435 JS bytes;
only the runtime link-script cap increases from 17,000 to 18,500 bytes
(measured 17,894). All aggregate and startup budgets remain unchanged.

The native-style card embeds the existing full SVG wordmark and reuses the
popup verdict/score layout and web danger badge. Runtime link-script ceiling
25,500 bytes; aggregate JavaScript ceiling 462,000 bytes. Total extension
ceiling (670,000), startup, font and workload budgets remain unchanged.
Measured: Chromium 669,361 total / 461,006 JS / 24,465 link-script / 336,715 popup startup bytes.
