/** The command was still in the queue when it was aborted, so nothing of it ran. */
export class NotStartedError extends Error {}

/**
 * FIFO queue of each tab. Tasks on the same tab never overlap. A task
 * that is aborted while it waits fails at once and never runs; those behind it
 * still wait for the task that is running.
 */
export class PageQueueRegistry {
  private readonly tails = new Map<string, Promise<void>>();

  enqueue<T>(tabId: string, fn: (signal: AbortSignal) => Promise<T>, signal = new AbortController().signal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const giveUp = () => reject(new NotStartedError());
      if (signal.aborted) return giveUp();
      signal.addEventListener("abort", giveUp, { once: true });
      const run = async () => {
        if (signal.aborted) return;
        signal.removeEventListener("abort", giveUp);
        try {
          resolve(await fn(signal));
        } catch (error) {
          reject(error);
        }
      };
      const tail = (this.tails.get(tabId) ?? Promise.resolve()).then(run).finally(() => {
        if (this.tails.get(tabId) === tail) this.tails.delete(tabId);
      });
      this.tails.set(tabId, tail);
    });
  }
}

export interface DebuggerAttachable {
  isAttached(): boolean;
  attach(protocolVersion?: string): void;
  detach(): void;
}

/**
 * Reference-counted lease for `webContents.debugger.attach("1.3")`.
 */
export class DebuggerLeaseManager {
  private readonly counts = new Map<string, number>();

  acquire(tabId: string, target: DebuggerAttachable): () => void {
    const count = this.counts.get(tabId) ?? 0;
    if (count === 0 && !target.isAttached()) {
      target.attach("1.3");
    }
    this.counts.set(tabId, count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const cur = this.counts.get(tabId) ?? 0;
      if (cur <= 1) {
        this.counts.delete(tabId);
        if (target.isAttached()) target.detach();
      } else {
        this.counts.set(tabId, cur - 1);
      }
    };
  }

  activeLeases(tabId: string): number {
    return this.counts.get(tabId) ?? 0;
  }
}
