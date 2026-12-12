# PERF-004: Parallel preference initialization

The popup already starts active-tab discovery and preference initialization independently.
The preference loader previously awaited up to three independent permission lookups in
sequence, followed by up to three separate corrective writes. It also requested one
storage key twice.

The new loader reads four distinct keys, starts only the relevant read-only permission
checks together, then groups revoked opt-ins into one storage write (or none). It keeps
strict boolean opt-ins, exact permission/host queries, and the previous fail-closed
error state. Permission prompts still run directly from user clicks. The manual and
automatic analysis logic, background permission checks and history privacy are unchanged.

| Scenario                                   | Sequential IPC stages before | After |
| ------------------------------------------ | ---------------------------: | ----: |
| All opt-ins disabled                       |                            1 |     1 |
| Three permission-dependent opt-ins granted |                            4 |     2 |
| Three permission-dependent opt-ins revoked |                            7 |     3 |

Stages count awaited groups, not actual browser milliseconds. The concurrency test
holds each permission promise unresolved and verifies that all checks have started.
It does not depend on timing thresholds or a real browser. The existing benchmark
measures other workloads and package sizes, not this startup latency.

Cancellation is cooperative: an obsolete effect does not start further checks or
repairs and does not publish a stale snapshot. A storage write already dispatched
cannot be undone. This change does not add atomic cross-window transactions or solve
all concurrent permission/storage edits; those APIs remain independently mutable.
Background enforcement remains independent of the popup snapshot.

Manual checks (Chrome and Firefox): fresh popup with opt-ins off; each setting enabled
and denied via user click; all three granted; revoke each permission externally and
reopen settings; confirm the correct switches, auto-analysis, manual analysis, and
private-window history restrictions. Close/reopen quickly while loading. For actual
latency comparisons use repeated cold/warm popup recordings on the same browser and
machine, with identical preference and permission states.
