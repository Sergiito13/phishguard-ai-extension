# PERF-007: background preparation and preference events

The shared session cache is restored lazily, only for a valid regular popup
analysis or an authorized automatic analysis. Registration of all extension
event listeners remains synchronous. Private popup analyses still use their
own memory-only coordinator without calling the shared preparation function.
History-only requests and unrelated storage events no longer trigger cache
restoration merely by waking the background.

Concurrent cold requests share one preparation promise; warm automatic requests
check authorization once. Cold automatic requests check consent, permissions
and navigation again after waiting for restoration. Cancelled or unauthorized
requests cannot start an analysis through this preparation gate. This adds an
authorization round to the cold automatic path intentionally; it avoids using a
stale permission or tab snapshot after storage I/O.

Local preference events are planned as a batch: at most one active-tab query
per event, rather than one per newly enabled feature. Disabling background
monitoring takes precedence and performs existing cleanup once. Independently
disabled notifications and warnings still receive their existing cleanup.
Events delivered separately are not merged. Authorization before network
analysis and before warning or notification delivery is unchanged.

No new dependencies, permissions, timers, storage schema, or keep-alive
mechanism. The existing session persistence and flush policy is retained.
The preparation helper and preference planner have deterministic tests; real
worker suspend/resume and the browser's storage and event dispatch still need
manual validation in Chrome MV3 and Firefox MV2.
