# BVR-003 — Real Firefox validation (2026-12-29)

Base: 581038de1ff31d685ab1df13af2a06392d4f78cc (develop, PR #20).
Firefox 162.0.2 (Windows, Gecko build 20261218144139), real temporarily installed
MV2 package, add-on ID phishguard-ai@sergiito13, manifest SHA-256
84c58a278067c16e0925981a305e180d904cf02ae082bc904cfa757107a64bb9.
The base tree is identical to the validated node-forge maintenance snapshot.
No source, bundle, manifest, permission, dependency or backend change.

## Method and fixture correction

A dedicated empty Firefox profile with test-only Marionette chrome access,
headless real browser rendering, a loopback-only synthetic HTTP API and pages.
The original Firefox build was packaged unchanged as a temporary XPI. Its
actual toolbar action was pinned and clicked; the resulting browser-action
popup was exercised through its actual render context, not a standalone
popup.html tab. The browser's native permission prompt was used: Denegar and
Permitir. No direct writes to extension settings or permission storage.
Browser screenshots were captured from Gecko's actual rendered popup surface;
page screenshots were browser WebDriver screenshots. External HTTP/HTTPS proxy
traffic was blocked in the dedicated profile and DNS prefetch disabled; no
target navigation, personal profile, account, or real mail. The test browser
was closed after the sequence.

Firefox sent an OPTIONS preflight with the actual installation's
moz-extension://<UUID> origin before the analyze POST. The existing mock
rejected OPTIONS; zero analyze POSTs reached it. This is a fixture defect, not
evidence of an extension or backend regression. The real local backend uses
CORS for UUID-shaped Firefox origins, GET/POST and Content-Type, without
credentials; the test-only fixture now mirrors that Firefox path. Existing
body restrictions still accept only exact synthetic origins. Six-mode self-test
checks valid and invalid preflights, unsupported method/header, health CORS,
and absence of credential allowance. A separate local browser fixture with the
exact temporary UUID exercised the actual Firefox sequence. The existing
guided runner remains the supported reproducible operator workflow.

## Real toolbar case matrix

| Case | Observed | Accepted POSTs |
|---|---|---:|
| F01 | Model not flagged; experimental caution; fixture model details | 1 |
| F02 | Possible phishing, experimental result | 1 |
| F03 | API stopped; connection error, manual retry available | 0 |
| F04 | Explicit recovery | 1 |
| F05 | Timeout; no result after delayed response interval | 1 |
| F06 | Recovery; no stale error | 1 |
| F07 | Invalid JSON rejected with response-validation guidance | 1 |
| F08 | 429, immediate retry blocked during cooldown | 1 |
| F09 | Explicit recovery after 21 s | 1 |
| F10 | 503 guidance, no classification | 1 |
| F11 | Explicit recovery after 21 s | 1 |
| F12 | Auto-open same-origin cached result on a different path, no second POST | 1 |
| F13 | Pending scan button disabled; navigation changed active page and discarded stale result | 1 |

All thirteen requested invariants observed. F13 verified that the second
button press was prevented by the disabled control, not a separately timed
rapid double-click. There were 12 accepted POSTs for thirteen logical
cases, plus one extra F07 diagnostic POST when the harness expected a different
Spanish translation. The two batches retained the same isolated Firefox
profile and extension; the F07 rerun corrected the harness expectation, not
extension behavior. No rejected payloads or destination visits. Firefox
specific UI automation was supplemental evidence, not a claim that the
original interactive operator runner was executed verbatim.

## Protection center

- With scanning off: no active session, zero analysis POSTs.
- Native optional permission denied: toggle remained off, explained permission
  failure, zero analysis POSTs. Grant through native UI: toggle on.
- Five synthetic links, three distinct origins: 4 reviewed by model, 2 model
  flags, 2 local cautions, 0 pending, 1 without verdict (HTTP 503). Three POSTs
  contained only normalized fixture origins; no path, query, fragment, or text.
  Clean row visible under "Ver todos". Local brand mismatch remained separate
  from model verdict. Synthetic fixture contained no real personal data.
- Locate #1: screenshot shows mint border around the original anchor, popup
  closed and page URI unchanged; zero added POSTs and requests to destinations.
  The original inspection query could not see the closed shadow overlay;
  the rendered screenshot is the visual evidence.
- Save exclusion for the synthetic page, revisit: no active session and zero
  added analysis POSTs.
- Private window default: extension action unavailable, zero POSTs.
- Explicitly permitted the extension in private windows using about:addons
  in this temporary profile only. In a true private window on a synthetic
  page, toolbar popup was available; protection center and history controls
  absent, zero automatic link analysis POSTs. No personal settings changed.

This does not certify external APIs/models, Firefox hardware, signed add-on
distribution, visible native chrome screenshot fidelity (headless), or other
private profile configurations. We observed the browser UI and synthetic
contract, not phishing classifications from a real trained model.

## Regression evidence

Fixture self-test: six modes pass, including the new strict CORS checks.
Firefox matrix self-test passes. Existing exact base tree was validated
with 946 tests, lint, typecheck, both browser builds and all size/manifest
budgets. This change only modifies the development fixture and documents
the browser evidence, so production binaries are unchanged; no duplicated
full build or unit suite was required here. CI should run the full checks
when the branch is published. There are 27 PNG captures in the local
PhishGuard-Firefox-Validation evidence folder; original captures and raw
synthetic batch reports retained outside the repository. No test profile
or paths containing personal identifiers are included in Git.
