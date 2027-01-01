import type { TaskOriginalPromptQuery, TaskPromptRound } from "../../../shared/chat/taskPromptHistory";
import type { HistoryContinuation, PromptPage } from "./taskOriginalPrompt";

function promptKey(query: TaskOriginalPromptQuery) {
  return JSON.stringify(query);
}

interface PromptRead {
  readonly controller: AbortController;
  readonly promise: Promise<PromptPage>;
  consumers: number;
}

/** Account-scoped. A hover joins a speculative read or bypasses its queue. */
export class TaskOriginalPromptCache {
  private readonly results = new Map<string, PromptPage>();
  private readonly reads = new Map<string, PromptRead>();
  private readonly queue = new Set<() => void>();
  private backgroundReads = 0;
  private disposed = false;

  constructor(private readonly read: (
    query: TaskOriginalPromptQuery, signal: AbortSignal, previous?: HistoryContinuation,
  ) => Promise<PromptPage>) {}

  peek(query: TaskOriginalPromptQuery) {
    const page = this.results.get(promptKey(query));
    return page?.rounds;
  }

  private acquire(query: TaskOriginalPromptQuery) {
    const key = promptKey(query);
    let read = this.reads.get(key);
    if (!read) {
      const controller = new AbortController();
      const previous = this.results.get(key);
      const promise = this.read(query, controller.signal, previous?.history).then(result => {
        if (!controller.signal.aborted) {
          this.results.set(key, result);
          if (this.results.size > 256) this.results.delete(this.results.keys().next().value!);
        }
        return result;
      }, error => {
        if (!controller.signal.aborted) this.results.delete(key);
        throw error;
      }).finally(() => {
        if (this.reads.get(key)?.controller === controller) this.reads.delete(key);
      });
      read = { controller, promise, consumers: 0 };
      this.reads.set(key, read);
    }
    const shared = read;
    shared.consumers++;
    return {
      promise: shared.promise,
      release: () => {
        // Keep an already-dispatched read alive so scrolling slightly past a row
        // finishes populating the cache instead of producing canceled network noise
        // and forcing a duplicate fetch when scrolling back. Multi-page observe()
        // loops still stop advancing immediately via `observing = false`, and
        // dispose() aborts all in-flight reads on service teardown.
        shared.consumers = Math.max(0, shared.consumers - 1);
      },
    };
  }

  observe(query: TaskOriginalPromptQuery, publish: (rounds: readonly TaskPromptRound[] | null) => void) {
    if (this.disposed) return () => {};
    const cached = this.results.get(promptKey(query));
    if (cached?.rounds) {
      publish(cached.rounds);
      return () => {};
    }
    let observing = true;
    let release: (() => void) | undefined;
    const resolve = async () => {
      try {
        while (observing && !this.disposed) {
          const read = this.acquire(query);
          release = read.release;
          const result = await read.promise;
          if (result.rounds) {
            if (observing && !this.disposed) publish(result.rounds);
            return;
          }
        }
      } catch {
        // Omit a failed read for this opening; the next hover may retry it.
        if (observing && !this.disposed) publish(null);
      }
    };
    void resolve();
    return () => {
      observing = false;
      release?.();
      release = undefined;
    };
  }

  prefetch(query: TaskOriginalPromptQuery) {
    const key = promptKey(query);
    if (this.disposed || this.results.has(key)) return () => {};
    let release: (() => void) | undefined;
    const start = () => {
      if (this.results.has(key)) return;
      this.backgroundReads++;
      const read = this.acquire(query);
      release = read.release;
      const finished = () => {
        this.backgroundReads--;
        this.drainQueue();
      };
      void read.promise.then(finished, finished);
    };
    this.queue.add(start);
    this.drainQueue();
    return () => {
      this.queue.delete(start);
      release?.();
      release = undefined;
    };
  }

  private drainQueue() {
    for (const start of this.queue) {
      if (this.backgroundReads >= 2) break;
      this.queue.delete(start);
      start();
    }
  }

  dispose() {
    this.disposed = true;
    this.queue.clear();
    for (const read of this.reads.values()) read.controller.abort();
    this.reads.clear();
    this.results.clear();
  }
}
