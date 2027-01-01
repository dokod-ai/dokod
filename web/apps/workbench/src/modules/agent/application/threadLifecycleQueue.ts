/**
 * Serializes asynchronous operations that share the same key (such as
 * `closeThread` / `reopenThread` on a single Thread ID) while allowing
 * operations for distinct keys to proceed concurrently.
 *
 * A failure in an earlier operation never stalls subsequent operations queued
 * under the same key.
 */
export class KeyedSerialQueue {
  private readonly tails = new Map<string, Promise<void>>();

  async enqueue<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.tails.set(key, tail);
    try {
      await previous;
      return await run();
    } finally {
      release();
      if (this.tails.get(key) === tail) {
        this.tails.delete(key);
      }
    }
  }

  get activeKeyCount(): number {
    return this.tails.size;
  }

  clear(): void {
    this.tails.clear();
  }
}
