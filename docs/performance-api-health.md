# PERF-011 — On-demand API health checks

## Scope

The Settings page is still the only caller. The analysis view and background do
not perform periodic health checks. The request remains `GET /api/v1/health`
against the existing local API, with `cache: 'no-store'`. This endpoint checks
FastAPI availability, not ML model readiness. The health client is independent
of the analysis client's circuit breaker and classification cache.

## Lifetime and freshness

- One memory-only client per lazy Settings module in each popup document.
- Successful checks are reusable for 10 seconds from completion (monotonic clock).
- Returning to Settings within the same popup may reuse this result. Closing the
  popup destroys the client; another popup/private window has its own client.
- The manual button bypasses a completed cached success, but joins an already
  running check. Failed checks are never cached and invalidate older successes.
- Status represents the last completed check, not continuous connectivity.
  No polling or expiry timer is scheduled just to update the display.
- Concurrent consumers share one request. Cancelling one consumer does not cancel
  another. Cancelling the last consumer aborts the request and clears its timer.
- The existing six-second deadline covers both fetch and JSON reading. Even if
  a transport ignores abort, consumers settle and late results cannot replace a
  newer result. The application cannot guarantee release of a non-cooperative
  transport's own resources.

## Validation

The unit tests inject a transport and clock to check request counts, TTL
boundaries, manual refresh, recovery, cancellation, isolation and timeout.
Eight concurrent consumers require one request. These are deterministic logical
operation counts, not measured browser/network latency.

Manual checks in Chrome and Firefox (Network panel, local backend):

1. Open the analysis view: no `/health` request. Enter Settings: one request.
2. Return to analysis/history and reopen Settings in the same popup within ten
   seconds of a successful check: no additional `/health` request. Reopen after
   expiry: one new request. Close the popup entirely: no cross-popup cache.
3. Press Check connection after success: one fresh request. Stop the API and
   check again: disconnected, no old successful fallback. Restart and retry:
   connected. Failure is not cached.
4. Close Settings while a request is pending: the last consumer cancels it.
   Reopen and verify a fresh request and no stale publication. Verify both
   languages and normal/private windows separately.

No new runtime dependencies, browser permissions, persistent storage, polling,
background messages or keep-alive mechanisms are introduced.
