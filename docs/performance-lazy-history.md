# PERF-005 — On-demand history observation

Opening the main popup (including its analysis details) no longer mounts the
history hook. Its availability indicator is derived from the existing authorized
active-tab context, not a loaded snapshot. Settings and history share one
mounted `HistoryViews` component so switching between them does not restart the
session if the active context is unchanged. The settings page needs the saved
consent state, so it still reads the existing authorized history snapshot.

Returning to analysis unmounts the component, invalidates the session during
React's commit, removes the storage listener and disposes pending publications.
Reopening starts with a fresh snapshot. Private and unknown contexts still
cannot subscribe, read or mutate history. The background boundary and message
schemas remain unchanged. Pending IPC already dispatched cannot be cancelled;
queued mutations that have not passed the session checks are discarded if the
view closes. Allow a mutation to settle before leaving the view.

## Expected operation counts

For an unchanged regular tab and a production popup, before any history-related
storage events:

| Scenario                     | Popup history reads before |            After |
| ---------------------------- | -------------------------: | ---------------: |
| Open and close analysis only |                          1 |                0 |
| Open settings from analysis  |         1 (already loaded) |    1 (on demand) |
| Switch settings to history   |                    0 extra |          0 extra |
| Return to analysis           |           listener remains | listener removed |
| Reopen history               |          existing snapshot |     1 fresh read |

Each initial authorized read previously used one runtime message and two popup
active-tab queries, plus background-side checks. These are operation counts,
not measured browser latency. Storage changes while the secondary view is
open still trigger the existing refresh policy. Background recording is unchanged.

## Manual browser checks

- Open a normal popup without visiting settings/history: no history read message.
- Open settings: verify consent state and toggle, waiting for completion.
- Open history from settings: verify current entries and live updates.
- Delete an entry and clear history; wait for completion and verify persisted state.
- Return to analysis; reopen history and verify a fresh snapshot.
- Switch tabs or close the view during a pending read: no stale entries are shown.
- Open settings in a private context: history controls remain unavailable.
- Verify both Chrome MV3 and Firefox MV2, including rapid view switches.
