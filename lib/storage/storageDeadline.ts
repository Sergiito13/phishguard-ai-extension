export const STORAGE_DEADLINE_MS = 1_000;

export class StorageDeadlineError extends Error {
  constructor(readonly reason: 'timeout' | 'pending') {
    super(reason === 'timeout' ? 'Storage operation timed out' : 'Storage operation still pending');
    this.name = 'StorageDeadlineError';
  }
}

/** A deadline does not cancel browser storage. Keep the fence until actual settlement. */
export class StorageDeadline {
  private active = false;

  get pending(): boolean {
    return this.active;
  }

  async run<T>(operation: () => Promise<T>, onLateSettlement?: () => void): Promise<T> {
    if (this.active) throw new StorageDeadlineError('pending');
    this.active = true;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      clearTimeout(timer);
      this.active = false;
      if (timedOut) onLateSettlement?.();
    };
    let native: Promise<T>;
    try {
      native = Promise.resolve(operation());
    } catch (error) {
      native = Promise.reject(error);
    }
    const work = native.then(
      (value) => {
        finish();
        return value;
      },
      (error: unknown) => {
        finish();
        throw error;
      },
    );
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new StorageDeadlineError('timeout'));
      }, STORAGE_DEADLINE_MS);
    });
    return Promise.race([work, deadline]);
  }
}
