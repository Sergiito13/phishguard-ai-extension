# RES-003: Circuit breaker recovery

Base: `a678447f078cdffe3010d7cc545bf223ff70ac32`.

The existing memory-only breaker already opens after three transient failures,
opens immediately for HTTP 429 or 503, and permits one recovery probe. Generation
checks prevent older requests from changing a newer circuit state. Keep those
mechanisms, the 15-second HTTP deadline, response validation, cancellation and
cache bypass. Do not retry automatically or add polling.

## Changes

- Use a monotonic clock (`performance.now()`) for local cooldown intervals so
  wall-clock adjustments cannot shorten or prolong an active interval.
- On HTTP 429/503, read `Retry-After` as integer delay-seconds or a canonical
  IMF-fixdate HTTP date. Use wall time only to translate an absolute date into a
  duration. Invalid, missing, past or shorter values fall back to the existing
  15-second minimum. Cap the local delay at five minutes to avoid an indefinite
  block; larger server values are intentionally not honored in full. Other HTTP
  errors retain their existing policy (including the three-failure threshold).
- A failed probe uses the same bounded policy; malformed probe responses keep
  the circuit open. A cancelled probe releases its slot without adding a failure
  or scheduling another request. A later caller may attempt recovery.
- Keep the error keys, payload schema, endpoint and URL-origin-only request intact.

The existing circuit state is shared within a background lifetime and is not
persisted across worker restarts. Cancellation is not proof that remote work
stopped; old requests may still return but cannot modify the newer circuit state.
The cooldown message still uses the existing general wording; a longer delay
may require updated user guidance in RES-006/007. No new dependencies, permissions,
telemetry, backend changes or performance budget changes.

## Validation

16 additional tests exercise the delay boundaries, wall-clock changes, 500 behavior, stale results,
probe cancellation, single-probe behavior and failed/malformed recovery probes.
All responses are synthetic; no FastAPI or external network access is required.
Run the full CI-equivalent suite and both browser builds with `benchmark:check`
before committing. Browser-level recovery remains a separate manual check.
