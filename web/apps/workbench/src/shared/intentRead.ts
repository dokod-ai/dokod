// One short-lived read per service. Hand off the value synchronously or join
// the pending request. Failed speculation never becomes a foreground error.
export class IntentRead<T> {
  private slot?: {
    key: string;
    controller: AbortController;
    promise: Promise<T>;
    value?: T;
    expires: number;
  };

  warm(key: string, read: (signal: AbortSignal) => Promise<T>): void {
    if (this.slot?.key === key && this.slot.expires > Date.now()) return;
    this.clear();
    const controller = new AbortController();
    const promise = (async () => read(controller.signal))();
    this.slot = { key, controller, promise, expires: Infinity };
    const slot = this.slot;
    void promise.then(value => {
      slot.value = value;
      slot.expires = Date.now() + 15_000;
    }, () => {
      if (this.slot === slot) this.clear();
    });
  }

  read(key: string, signal: AbortSignal, fallback: () => Promise<T>): T | Promise<T> {
    const slot = this.take(key, signal);
    if (!slot) return fallback();
    return slot.value ?? slot.promise.catch(error => {
      if (signal.aborted) throw error;
      return fallback();
    });
  }

  take(key: string, signal: AbortSignal) {
    const slot = this.slot;
    if (!slot || key !== slot.key || slot.expires <= Date.now()) return;
    this.slot = undefined;
    if (slot.value === undefined) {
      const abort = () => slot.controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      const release = () => signal.removeEventListener("abort", abort);
      void slot.promise.then(release, release);
    }
    return slot;
  }

  clear(key?: string): void {
    if (key !== undefined && key !== this.slot?.key) return;
    this.slot?.controller.abort();
    this.slot = undefined;
  }
}
