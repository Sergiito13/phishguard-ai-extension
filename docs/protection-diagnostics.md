# Protection diagnostics

Open **Protection diagnostics** from the main popup. Nothing is checked until
the user selects **Check protection**. The report shows local opt-ins and
permission availability separately from API health and model readiness. An
active background setting is not proof of page coverage; readiness is not a
site classification, and a preflight-verified model is not a loaded model.

A regular, accessible, unchanged tab is required. Private or excluded tabs
do not initiate API requests. The check reads only the existing preference
keys and verifies enabled permissions without requesting them. It sends at
most two GET requests, to the existing configured loopback /health and
/readiness paths, with no tab URL, body, credentials, referrer, or redirects.
The model is not invoked. Health must report 200 + healthy before the second
request is made. Readiness is interpreted only from the documented V29
200/503 status and model enums; 404/405 is legacy/unverifiable. Other failures
or malformed/oversize responses are not model verdicts.

The entire attempt has a six-second deadline and no automatic retry or
polling. There is one attempt per view; repeated clicks are ignored while it
is running. Navigation, permission/preference changes, reset and closing
the view invalidate in-flight results. Nothing is persisted; the diagnostic
does not edit consent, analysis circuit, cache, history or telemetry. The
existing settings/recovery route remains available.

The build-only icon SVG, inline warning SVG and unused source branding are preserved in `assets/brand-source` outside `public`. The packaged popup logo and generated manifest icons remain unchanged; this avoids shipping duplicate source assets and preserves the existing package-size budget.

## Validation

- 964 tests passed, including diagnostic transport, health/readiness schemas, private/excluded contexts, timeout, cancellation and localization. Cross-client V29 ASGI verification covered the actual diagnostic client.
- Chrome MV3 and Firefox MV2 builds, manifest, static assets and existing performance budgets passed. Chrome and Firefox unpacked bytes: 668297 and 668414; no budget increase or permission change.
- Edge with the actual production build, fresh isolated profile and loopback fixture: the programmatically opened toolbar popup accurately exposed the diagnostics page but did not grant activeTab access. The check was disabled, the unavailable-context reason was displayed and zero requests arrived at the mock API. A screenshot records this. Active-context toolbar interaction and live Firefox popup remain pending manual validation; readiness results are covered by automated mocks and cross-client contracts, not claimed as browser E2E.
