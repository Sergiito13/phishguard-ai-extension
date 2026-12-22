# RES-000 / RES-001: Resilience audit and analysis IPC deadline

Base: `7e3aeb86fd4678289045de03a7a640a4a4e3a41f`.

## Initial findings and scope

| ID      | Finding                                                                           | Status                          |
| ------- | --------------------------------------------------------------------------------- | ------------------------------- |
| RES-001 | An open but silent analysis port has no independent deadline.                     | Addressed by this patch         |
| RES-002 | Preference errors disable controls until the popup is reopened.                   | Open                            |
| RES-003 | Review circuit-breaker recovery and cancellation interactions.                    | Open, further analysis required |
| RES-004 | Storage operations may remain pending; writes cannot safely be assumed cancelled. | Open                            |
| RES-005 | Review worker interruption and reconnection behavior.                             | Open                            |
| RES-006 | Distinguish IPC, storage and HTTP errors for the user.                            | Open                            |

Existing HTTP deadlines, circuit breaker, response validation, history consent,
private browsing separation, cancellation, and cache coalescing are retained.
The performance budgets remain unchanged. No new dependency, permission, polling,
retry, telemetry or deployment is introduced.

## RES-001: Client-side deadline

The popup now stops waiting for an analysis port after 30 seconds. This allows
additional time for background initialization, browser IPC and storage beyond the
existing 15-second HTTP timeout. The timer starts only when sending a request and
is cleared on every normal terminal path: reply, malformed reply, disconnect,
send failure, cancellation or deadline expiry. No timer is started for an already
aborted request. On expiry the client removes listeners, disconnects the dedicated
port and rejects with the existing localized `errors.timeout` key. The server
observes disconnect and aborts its consumer; other shared analysis consumers are
not deliberately cancelled. No automatic replay is performed.

The existing timeout wording is reused for this phase; separate IPC and HTTP
error messages can be considered in RES-006. This is a deadline on the port reply,
not on subsequent popup tab queries or on every background storage operation.
A browser that suspends the popup or throttles timers can delay callback delivery.
An already dispatched browser storage operation cannot be rolled back by closing
its port; backend-side effects and non-cooperative operations are not guaranteed
to stop immediately. These are separate resilience concerns.

## Acceptance criteria

- Eight new tests with fake timers and local simulated ports; no network calls.
- A silent open port rejects at the deadline; late replies are not delivered.
- Valid replies, invalid replies, disconnection, send errors and cancellation
  release the client timer/listeners and preserve the existing error contract.
- The server's existing per-consumer cancellation is exercised on expiry.
- Full suite, type check, lint, both builds, manifest and asset checks, and
  `bun run benchmark:check` must pass before committing.
- Manually verify timeout and subsequent manual retry on Chrome and Firefox in
  a controlled local development environment. Do not equate this test suite with
  end-to-end browser latency or a guarantee against all stalled browser APIs.
