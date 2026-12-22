# RES-002: Preference recovery

Base: `cfe19843e8b3255c56ea8c87c7d4ca6bc6ee51ac`.

A rejected storage or permission operation previously left the preference controls
in an error state until the popup was reopened. The popup now owns a small recovery
controller. Only one preference operation can run at a time, including before React
renders the busy state. A failed operation retains the last confirmed snapshot but
marks it unverified and disables preference switches until a fresh read succeeds.

The settings retry button reuses the existing parallel loader. It checks stored
opt-ins and current permissions, applying the existing batched revocation repair.
It does not replay the failed user write or prompt for permissions. A write may have
succeeded before its acknowledgment failed; a fresh read resolves that ambiguity.
Permission prompts still begin synchronously from explicit switch clicks. A denied
permission is not persisted as an enabled opt-in. Manual analysis remains available.

The controller belongs to a single popup lifetime. Disposal suppresses stale UI
updates and prevents further operations after a pending permission prompt or read.
Already dispatched browser storage writes cannot be undone. This is not a storage
operation deadline, a cross-window transaction, or continuous permission monitoring.
Hung operations are addressed separately in RES-004. No new dependencies, permissions,
background requests, timers or automatic retries are introduced.

Manual verification: in Chrome and Firefox, verify the four switches, permission
prompts, denial and retry behavior; close the popup during a permission prompt;
confirm the settings error is actionable and manual analysis still works. The
unit tests inject failures without requiring a real browser or backend. Run the
existing performance budget checks before committing.
