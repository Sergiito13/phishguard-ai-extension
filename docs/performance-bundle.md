# PERF-003: popup JavaScript boundaries

The popup used a general-purpose language detector configured for only local storage
and navigator preferences. The replacement keeps the existing storage key, candidate
order, i18next language matching, safe-code validation, resources and English fallback.
An inaccessible store does not prevent detection or language changes. The background
notification language preference and language switcher remain unchanged.

The API address and shared error class now live in `lib/api/analysisContract.ts`.
The popup and port transport import this lightweight module rather than importing the
analysis client, which initializes a circuit breaker. The original client re-exports
both values, so the existing error class identity and public imports remain compatible.
The request implementation, normalization, response validation, cancellation,
permissions, and circuit breaker behavior are unchanged.

## Verification

- Run `bun install --frozen-lockfile`, `bun run compile`, `bun run lint`, and
  `bun run test:run`.
- Build both browsers, run `bun scripts/validate-manifests.mjs` and
  `bun run assets:validate`, then run `bun run benchmark`.
- Compare `popupStartupBytes` and `javascriptBytes` with
  `stats-performance-perf-002.json` as well as the original baseline. The static
  module graph measures bytes, not browser execution time.
- In a normal browser window, check both language selections, persistence after
  reopening the popup, a manual and automatic analysis, a cached analysis and an
  API-offline error. Also verify the settings health check and private-window
  history restrictions. No requests to external translation services are required.

A more extensive localization replacement or icon-library migration requires
measured evidence of benefit and separate UI regression testing. This phase
introduces no runtime or development dependencies.
