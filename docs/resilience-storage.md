# RES-004 — Storage resilience

Base: `3ef2507` (RES-003). Scope: session cache and background-owned history.

- Storage calls in these services have a 1-second deadline per native operation.
  This is a local design choice, not a browser guarantee or a whole-request deadline.
- Browser storage promises are not abortable. A timed-out call remains fenced until
  it actually settles; further calls of the same kind fail fast, without overlapping
  writes or unbounded retry timers. Reads and writes use separate fences.
- Session persistence is best effort. A failed initialization never restores a late
  snapshot. The memory cache remains usable. After a late write settles, newer
  mutations are coalesced into a fresh snapshot; the same failed revision is not
  retried automatically. `flush()` waits for queued attempts, not guaranteed durability.
- History reads and writes remain serialized. Consent read failure is fail-closed;
  failed writes, including quota errors, are propagated to the caller. A clear or
  removal is not acknowledged on timeout. A failed consent change suspends recording
  in the current background until an explicit successful enable. No automatic history
  retry, eviction, or fallback to another storage area is introduced.
- Background history snapshots use the same service queue and read deadline. A
  storage error is not represented as an empty successful snapshot.
- A timed-out native write may still commit. A failed clear or disable must be
  retried explicitly if persistence did not succeed. In-memory fences and suspension
  do not survive worker termination; cross-worker reconciliation is outside this phase.
- Other browser storage call sites (preferences, notifications, UI) are unchanged.
  The existing RES-002 preference recovery is preserved. No new permissions or dependencies.

## Validation

Run formatting, TypeScript, ESLint, all Vitest tests, both browser builds, manifest
and asset validation, and benchmark checks. The eight new tests target timeouts,
late settlement, quota failures, consent revocation and snapshot consistency.
