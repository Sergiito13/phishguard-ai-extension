# WXT + React

This template should help get you started developing with React in WXT.

## Optional page-link analysis

In Settings, explicitly enable **Analyze links on the page** and grant the
existing optional tabs, scripting and website-origin permissions. It is off by
default, does not scan private windows, and injects only into active, supported
HTTP(S) documents after consent. Enter excluded HTTP(S) origins one per line;
both excluded source pages and excluded destination origins are skipped.

The scanner inspects at most 2,000 candidate anchors, 150 rendered links and
20 distinct origins per document session, deduplicating repeated destinations.
Only normalized origins are queued serially through the existing analysis API
and regular session cache. Paths, query strings, fragments, credentials, link
text and page contents are never sent. Existing circuit-breaker and error
contracts are reused; errors and unprocessed links have no verdict. Results are
not recorded in persistent analysis history. There is no telemetry. Reset clears
both preferences and the shared cache; local export includes the new settings.

Only model-flagged links receive an overlay badge, keyboard/hover tooltip and a
confirmation for ordinary or middle-button clicks. No original HTML layout is
modified. The score is not a phishing probability and the feature is not a
browser-level blocking boundary; unsupported links, scripts, inaccessible
frames, context-menu navigation and unscanned origins are not guaranteed covered.

Local real-browser fixture (synthetic mail, separate temporary browser profile,
mock API; refuses to replace a busy port 8000): `bun run build`, then
`node scripts/browser-validation/page-links.mjs`. It writes screenshots and a
JSON result under ignored `.output/link-browser-validation/`. Production
manifests retain optional permissions; only the isolated test copy grants them.
The Protection Center's inspector is a read-only snapshot of eligible visible
links (not an inventory of every anchor). It reports the number of listed links
and distinct origins separately; repeated links reuse the origin verdict.
Use the state filter to distinguish flagged, not flagged, pending, unavailable
(including expired or failed responses), limit reached, and local cautions.
A local caution can overlap a model state. Only flagged links or links with a
local warning can be located. The current document URL, anchor, exact in-page
href, visibility and warning are rechecked before highlighting; stale results
require refresh. The inspector sends no additional analysis requests and stores
no scan history. Excluded/unsupported links and links beyond the scanner limits
may be omitted; no verdict is not a safe result.

## Manual login-form inspection

With the existing page-link opt-in and optional permissions active, open the
Protection Center and explicitly select **Inspect forms**. Only visible,
enabled password input metadata and the associated form's declared action
are checked in the active top document. No password value, field name, text,
destination URL or origin is returned; the popup shows bounded counts only.
HTTP page/destination and a different origin are local cautions, not model
verdicts. SSO can legitimately use a different origin. Unknown destinations
are reported separately; zero cautions is not evidence of safety.

This snapshot does not inspect JavaScript handlers, submitter action overrides,
iframes, shadow roots or fields without a visible password input. It examines
at most 500 inputs and 40 candidate forms (duplicates counted once), respects
source and declared destination exclusions, and is discarded on tab navigation,
popup close, opt-out or permission change. No submission, destination visit,
extra analysis/API request, persistent result, notification or new permission.
The original page is not modified.

The existing extension-local compressed translation resource is reused by the
background for warning/link copy instead of duplicating both languages in each
independent runtime bundle. The form button makes no resource/network request
beyond its local extension message; the background's packaged-resource load
is cached in memory. An unavailable local dictionary prevents a new link scan;
ordinary warning delivery has an English offline fallback.
