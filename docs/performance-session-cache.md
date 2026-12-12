# PERF-006: Coalesced session persistence

SessionCache keeps the existing bounded in-memory LRU, normalized result schema,
absolute expiry and optional browser session storage. Private analysis does not
use this shared persisted cache; its routing is unchanged.

## Persistence policy

- A synchronous burst of cache changes schedules at most one queued write.
- The snapshot is taken when the queued write begins, not when it is scheduled.
- Changes during storage I/O schedule one trailing write, serialized after the
  active operation. Further changes merge into that pending write.
- Initialization validates and restores entries before writing a single cleaned
  snapshot. A mutation during the asynchronous initial read prevents restoration.
- Clear and invalidate retain their existing semantics and persist via the same
  queue. `flush()` still waits for the current queue and any work added to it.
- No timer, additional permission, persistent local storage, telemetry or network
  request is introduced. Storage errors remain best effort: the in-memory cache
  remains usable and a subsequent mutation can try persistence again.

The background's existing `await cache.flush()` calls remain unchanged. A
successful flush means queued attempts finished, not that storage I/O necessarily
succeeded. Browser termination or a storage failure can still lose unpersisted
changes. Expiry is never extended by reading a cache hit.

## Measurement

Run `bun run benchmark` after building both browsers. The existing synthetic
workload performs 120 batches (including warm-up), each of 20 synchronous hits
followed by a flush, on 100 cached origins. The benchmark now asserts one write
per batch and no removals: 120 writes for 2,400 hits instead of 2,400 writes
(95% reduction for this workload). Setup and cleanup are excluded from counters.

This does not predict 95% fewer writes in all browser workloads. Isolated hits
separated by flushes can still write individually; storage IPC latency and
service-worker lifetime need real browser testing. No timing threshold is added.
