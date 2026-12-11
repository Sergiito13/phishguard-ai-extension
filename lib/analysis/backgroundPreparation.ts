/** Undefined means already prepared; concurrent cold callers share one promise. */
export type PrepareBackground = () => Promise<void> | undefined;

export function createBackgroundPreparation(initialize: () => Promise<void>): PrepareBackground {
  let ready = false;
  let pending: Promise<void> | undefined;

  return () => {
    if (ready) return;
    if (!pending) {
      pending = Promise.resolve()
        .then(initialize)
        .then(
          () => {
            ready = true;
            pending = undefined;
          },
          (error: unknown) => {
            pending = undefined;
            throw error;
          },
        );
    }
    return pending;
  };
}

/** Never restore the shared cache for a rejected or superseded automatic request. */
export async function prepareAutomaticAnalysis(
  current: () => boolean,
  authorize: () => Promise<boolean>,
  prepare: PrepareBackground,
): Promise<boolean> {
  if (!current() || !(await authorize()) || !current()) return false;
  const pending = prepare();
  if (pending) {
    await pending;
    // Consent, permissions and navigation may have changed during restoration.
    if (!current() || !(await authorize()) || !current()) return false;
  }
  return current();
}
