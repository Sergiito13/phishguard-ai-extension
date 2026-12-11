# PERF-008 — Background request optimization

## Scope

- Permission removal: persist only the affected opt-ins in a single local-storage
  write per event. Full monitoring shutdown subsumes warning and notification
  cleanup, but does not disable independent opt-ins unless their own permissions
  were revoked. Cleanup still occurs before awaiting storage. Report storage
  errors without re-enabling anything.
- In-page warnings: read current background consent, warning consent and preferred
  language together after script injection. Keep the existing pre-injection
  permission check and all navigation checks. Check cancellation/dismissal again
  before injecting. The final message remains bound to the existing warning token.

## Operation counts (per qualifying event)

| Scenario                                                                    | Before | After |
| --------------------------------------------------------------------------- | -----: | ----: |
| All relevant permissions and host origins removed together (storage writes) |      4 |     1 |
| Scripting and wide host access removed together (storage writes)            |      2 |     1 |
| Successful in-page warning (local-storage reads in warning function)        |      3 |     2 |
| Unrelated permission removal (storage writes)                               |      0 |     0 |

These are local browser API call counts, not HTTP requests or measured latency.
The existing backend deduplication, navigation checks, cache TTL and private
history authorization are unchanged. No cross-event caching or timers are added.
The helper tests assert request counts, opt-in handling, failure propagation and
cleanup ordering. Storage events can still trigger their existing defensive
cleanup; this change does not suppress those events. Separate events are not
coalesced, and browser storage is not transactional across extension contexts.

## Browser smoke checks

In both supported browsers, revoke optional permissions and confirm the affected
settings switch off and associated warnings/badges disappear. Enable warnings
again, confirm the language follows the interface preference, and navigate or
turn monitoring off during analysis to check that no obsolete warning appears.
Run the full tests, both builds, manifest/asset validators and existing benchmark.
