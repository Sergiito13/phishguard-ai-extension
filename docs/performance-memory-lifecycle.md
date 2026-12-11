# PERF-010 — Resource lifecycle and memory retention

Base: `3de0534fd3475932dedd75650812ee925109ee28`.

## Findings and changes

- A consumer used to attach its own continuation to the shared network promise. Aborting
  removed its event listeners and rejected its public promise, but could not detach the
  continuation from the pending network promise. Repeated popup openings and cancellations
  could therefore retain callbacks until that network request settled.
- Each network flight now owns a set of active consumers and one terminal settlement
  handler. Cancellation removes the consumer from the set immediately. The last consumer
  still aborts the network, and invalidation/clear explicitly cancel every consumer. An
  old flight cannot delete a replacement flight. Result copies and the network/shared/cache
  source contract remain unchanged.
- A dedicated server port removes its message listener on the first request and releases
  the disconnect listener on completion, including failure. Disconnects before dispatch
  skip analysis, and disconnects during analysis still abort the consumer. A failed send
  closes the unusable port. A successful send leaves the client responsible for disconnecting
  after it receives the response; closing the server port prematurely could drop a reply.

No new runtime dependencies, permissions, timers, persistent identifiers, telemetry or
backend requests. Cache validation, TTL, history consent and private context isolation
are not changed by this patch. The HTTP client still cleans up its timeout and abort
listener in `finally`. The background's tab-scoped maps are cleaned on tab removal;
notification deduplication remains bounded. These paths were reviewed, not changed.

## Deterministic stress tests

`tests/integration/resourceLifecycle.test.ts` exercises 1,000 cancelled consumers while
one shared request remains pending, 32 simultaneous consumers, failure/retry, invalidation,
late completion, global clear and 100 dedicated-port request/close cycles. Additional port
cases cover disconnect before dispatch, disconnect during work, failure to send, analyzer
failure and a client that does not disconnect. Event listener counts are checked using
Node's built-in `getEventListeners` and instrumented fake port events.

The existing benchmark now asserts zero active consumers after every concurrent group and
reports `pendingConsumersAfterCleanup` alongside `pendingFlightsAfterCleanup`. The existing
1,000-operation cache samples and 2,400-read session workload are unchanged; the 120-write
assertion from PERF-006 remains in force.

## Browser verification (not a garbage-collection proof)

In Chrome MV3 and Firefox MV2, repeat open/analyze/close cycles with the local backend,
including closing the popup while a shared automatic analysis continues. Confirm one
network request for the shared origin, no stale result on navigation, no stale warning
on tab close, and private-history isolation. Use browser DevTools heap snapshots before
and after repeated cycles, with the same build, workload and garbage-collection policy;
inspect retained ports, closures and controllers. Record the browser/version and counts.
A debugger can change service-worker lifetime; also exercise normal worker suspension
without the debugger attached.

These tests demonstrate deterministic release of tracked consumers/listeners, not the
absence of every possible memory leak. A non-cooperative external analyzer or browser API
may still hold its own resources until it settles. `pendingConsumerCount` counts registered
consumers in active flights; it is not a heap-object counter. Process RSS and heap snapshots
without forced GC are not acceptance thresholds. No real-browser memory claim is made.
