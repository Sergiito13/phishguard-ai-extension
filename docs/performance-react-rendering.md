# PERF-009 — React rendering

## Scope

- Memoize the popup header and analysis result using React's default shallow prop comparison.
  Keep their parent callbacks stable; include history availability in the history toggle's dependencies.
- Move history rows into a memoized list. Opening or closing the clear-confirmation toolbar does
  not change its entries, busy flag or delete callback. The list still updates for changed records,
  busy state, callback identity and its own translation subscription.
- Reuse two date formatters and one number formatter per history list render instead of constructing
  date formatters twice per record. Preserve the existing locale selection, browser timezone,
  displayed values, keys, accessibility attributes and CSS.
- Leave navigation revisions, private-window authorization, cancellation, storage and API behavior
  unchanged. Do not retain history records in a global cache or use custom memo comparators.

## Verification

The formatter tests compare output against the previous expressions in Spanish, English, regional
variants and the fallback locale. Run the existing suite, type check, lint and both builds.

For browser verification, load the unpacked extension and use React DevTools Profiler in a development
build (StrictMode may intentionally render extra times). Record the same interactions before and
after the patch: opening the popup, starting/finishing an analysis, switching language, opening
history with up to 50 entries, toggling the clear confirmation, cancelling, deleting an entry and
clearing the list. Check that the header skips unrelated updates and the history list skips toolbar-only
updates when its props and translation state are unchanged. Verify updated labels, scores, disabled
buttons, analysis details, and absence of history in private contexts.

The formatter tests are not React render-count tests. The synthetic performance benchmark does not
measure React commits or actual popup paint times. Do not claim a browser speedup without profiling.
