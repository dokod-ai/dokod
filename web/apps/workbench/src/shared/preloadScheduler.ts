export type PreloadPriority = "high" | "intent" | "idle";

const PRIORITY_RANK: Record<PreloadPriority, number> = {
  idle: 0,
  intent: 1,
  high: 2,
};

export interface PreloadSchedulerOptions {
  /** Shared concurrency ceiling for non-high (`intent` + `idle`) tasks. */
  readonly maxConcurrent?: number;
  /** Concurrency ceiling for `intent` tasks when split by tier. */
  readonly maxIntent?: number;
  /** Concurrency ceiling for `idle` tasks when split by tier. */
  readonly maxIdle?: number;
}

export interface PreloadTaskInput {
  readonly key: string;
  readonly aliases?: readonly string[];
  readonly priority: PreloadPriority;
  /** Optional caller abort signal observed while queued so cancelled entries leave pendingQueue immediately. */
  readonly signal?: AbortSignal;
  readonly run: (
    preemptSignal: AbortSignal,
    finishTask: () => void,
  ) => Promise<void>;
  readonly onCancel?: () => void;
  /** Invoked after the task is removed from active tracking and before draining queued work. */
  readonly onSettled?: () => void;
}

interface QueuedPreloadTask {
  readonly key: string;
  readonly aliases: Set<string>;
  priority: PreloadPriority;
  readonly signal?: AbortSignal;
  detachSignal?: () => void;
  readonly run: (
    preemptSignal: AbortSignal,
    finishTask: () => void,
  ) => Promise<void>;
  readonly onCancel?: () => void;
  readonly onSettled?: () => void;
}

interface ActivePreloadTask {
  readonly key: string;
  readonly aliases: Set<string>;
  priority: PreloadPriority;
  readonly controller: AbortController;
  countedHigh: boolean;
}

const idlePreemptListeners = new Set<() => number>();
const deferredIdleDrainers = new Set<() => void>();
let globalActiveHighTasks = 0;

function flushDeferredIdleDrainers(): void {
  if (globalActiveHighTasks > 0 || deferredIdleDrainers.size === 0) return;
  const drainers = [...deferredIdleDrainers];
  deferredIdleDrainers.clear();
  for (const resume of drainers) {
    if (globalActiveHighTasks > 0) {
      deferredIdleDrainers.add(resume);
      continue;
    }
    resume();
  }
}

export function hasActiveHighPreloads(): boolean {
  return globalActiveHighTasks > 0;
}

export function registerIdlePreemptor(listener: () => number): () => void {
  idlePreemptListeners.add(listener);
  return () => {
    idlePreemptListeners.delete(listener);
  };
}

/** Preempts active low-priority `idle` tasks across all registered preload schedulers. */
export function preemptAllIdlePreloads(): number {
  let total = 0;
  for (const listener of idlePreemptListeners) {
    total += listener();
  }
  return total;
}

/**
 * Priority preload scheduler with head-of-queue promotion (`promote`) and
 * active `idle`-task preemption when a user-triggered `high` task arrives.
 */
export class PreloadScheduler {
  private readonly pendingQueue: QueuedPreloadTask[] = [];
  private readonly activeTasks = new Set<ActivePreloadTask>();
  private readonly maxConcurrent: number | null;
  private readonly maxIntent: number | null;
  private readonly maxIdle: number | null;
  private deferDrain = 0;
  private readonly resumeDeferredIdle = (): void => {
    if (this.deferDrain === 0 && this.pendingQueue.length > 0) {
      this.drain();
    }
  };

  constructor(options: PreloadSchedulerOptions) {
    this.maxConcurrent = options.maxConcurrent ?? null;
    this.maxIntent = options.maxIntent ?? null;
    this.maxIdle = options.maxIdle ?? null;
  }

  private matches(task: { readonly key: string; readonly aliases: Set<string> }, target: string): boolean {
    return task.key === target || task.aliases.has(target);
  }

  private addAliases(
    task: { readonly aliases: Set<string> },
    aliases?: readonly string[],
  ): void {
    if (!aliases) return;
    for (const alias of aliases) {
      if (alias) task.aliases.add(alias);
    }
  }

  private activeCountFor(priority?: PreloadPriority): number {
    let count = 0;
    for (const task of this.activeTasks) {
      if (priority === undefined || task.priority === priority) {
        count += 1;
      }
    }
    return count;
  }

  private canStart(priority: PreloadPriority): boolean {
    if (priority === "high") return true;
    if (priority === "idle" && globalActiveHighTasks > 0) {
      return false;
    }
    if (this.maxConcurrent !== null) {
      const nonHighActive =
        this.activeCountFor("intent") + this.activeCountFor("idle");
      if (nonHighActive >= this.maxConcurrent) return false;
    }
    if (priority === "intent" && this.maxIntent !== null) {
      if (this.activeCountFor("intent") >= this.maxIntent) return false;
    }
    if (priority === "idle" && this.maxIdle !== null) {
      if (this.activeCountFor("idle") >= this.maxIdle) return false;
    }
    return true;
  }

  private markActiveHigh(active: ActivePreloadTask): void {
    if (active.countedHigh) return;
    active.countedHigh = true;
    globalActiveHighTasks += 1;
  }

  private unmarkActiveHigh(active: ActivePreloadTask): void {
    if (!active.countedHigh) return;
    active.countedHigh = false;
    globalActiveHighTasks = Math.max(0, globalActiveHighTasks - 1);
    if (globalActiveHighTasks === 0) {
      flushDeferredIdleDrainers();
    }
  }

  private attachQueuedSignal(task: QueuedPreloadTask): void {
    const signal = task.signal;
    if (!signal) return;
    const queuedIdx = this.pendingQueue.indexOf(task);
    if (queuedIdx === -1) return;
    if (signal.aborted) {
      this.pendingQueue.splice(queuedIdx, 1);
      task.detachSignal?.();
      task.onCancel?.();
      return;
    }
    const onAbort = () => {
      const idx = this.pendingQueue.indexOf(task);
      if (idx === -1) return;
      this.pendingQueue.splice(idx, 1);
      task.detachSignal?.();
      task.onCancel?.();
    };
    task.detachSignal = () => {
      signal.removeEventListener("abort", onAbort);
      task.detachSignal = undefined;
    };
    signal.addEventListener("abort", onAbort, { once: true });
  }

  private startHighTask(task: QueuedPreloadTask): void {
    globalActiveHighTasks += 1;
    try {
      this.preemptIdle(task.key);
      this.startTask(task);
    } finally {
      globalActiveHighTasks = Math.max(0, globalActiveHighTasks - 1);
      if (globalActiveHighTasks === 0) {
        flushDeferredIdleDrainers();
      }
    }
  }

  private startTask(task: QueuedPreloadTask): void {
    task.detachSignal?.();
    const controller = new AbortController();
    const active: ActivePreloadTask = {
      key: task.key,
      aliases: task.aliases,
      priority: task.priority,
      controller,
      countedHigh: false,
    };
    this.activeTasks.add(active);
    if (active.priority === "high") {
      this.markActiveHigh(active);
    }
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      this.activeTasks.delete(active);
      try {
        task.onSettled?.();
      } finally {
        this.unmarkActiveHigh(active);
        if (this.deferDrain === 0) {
          this.drain();
        }
      }
    };
    let work: Promise<void>;
    try {
      work = Promise.resolve(task.run(controller.signal, finish));
    } catch {
      finish();
      return;
    }
    void work.then(finish, finish);
  }

  private insertByPriority(task: QueuedPreloadTask, toBandHead: boolean): void {
    const rank = PRIORITY_RANK[task.priority];
    if (toBandHead) {
      const idx = this.pendingQueue.findIndex(
        (existing) => PRIORITY_RANK[existing.priority] <= rank,
      );
      if (idx === -1) {
        this.pendingQueue.push(task);
      } else {
        this.pendingQueue.splice(idx, 0, task);
      }
      return;
    }
    const idx = this.pendingQueue.findIndex(
      (existing) => PRIORITY_RANK[existing.priority] < rank,
    );
    if (idx === -1) {
      this.pendingQueue.push(task);
    } else {
      this.pendingQueue.splice(idx, 0, task);
    }
  }

  private drain(): void {
    if (this.deferDrain > 0) return;
    let idx = 0;
    let deferredIdleForHigh = false;
    while (idx < this.pendingQueue.length) {
      const candidate = this.pendingQueue[idx]!;
      if (this.canStart(candidate.priority)) {
        this.pendingQueue.splice(idx, 1);
        this.startTask(candidate);
        continue;
      }
      if (candidate.priority === "idle" && globalActiveHighTasks > 0) {
        deferredIdleForHigh = true;
      }
      idx += 1;
    }
    if (deferredIdleForHigh) {
      if (globalActiveHighTasks > 0) {
        deferredIdleDrainers.add(this.resumeDeferredIdle);
      } else {
        this.drain();
      }
    }
  }

  /**
   * Enqueues a preload task. If a matching key/alias is already queued or
   * active, promotes it in place and returns `false` so callers do not start
   * duplicate work.
   */
  enqueue(input: PreloadTaskInput): boolean {
    if (input.signal?.aborted) return false;
    const lookupKeys = [input.key, ...(input.aliases ?? [])].filter(Boolean);
    for (const lookup of lookupKeys) {
      for (const active of this.activeTasks) {
        if (this.matches(active, lookup)) {
          this.addAliases(active, input.aliases);
          if (PRIORITY_RANK[input.priority] > PRIORITY_RANK[active.priority]) {
            active.priority = input.priority;
            if (input.priority === "high") {
              this.markActiveHigh(active);
              this.preemptIdle(active.key);
            }
          }
          return false;
        }
      }
      const queuedIdx = this.pendingQueue.findIndex((item) =>
        this.matches(item, lookup),
      );
      if (queuedIdx !== -1) {
        this.addAliases(this.pendingQueue[queuedIdx]!, input.aliases);
        this.promote(lookup, input.priority);
        return false;
      }
    }

    const task: QueuedPreloadTask = {
      key: input.key,
      aliases: new Set((input.aliases ?? []).filter(Boolean)),
      priority: input.priority,
      signal: input.signal,
      run: input.run,
      onCancel: input.onCancel,
      onSettled: input.onSettled,
    };

    if (task.priority === "high") {
      this.startHighTask(task);
      return true;
    }

    this.insertByPriority(task, false);
    this.drain();
    this.attachQueuedSignal(task);
    return true;
  }

  /**
   * Promotes an already-queued task to the head of its priority band (or
   * starts it immediately and preempts active `idle` tasks when promoted to
   * `high`). Also upgrades an active `idle` task so it is spared preemption.
   */
  promote(keyOrAlias: string, nextPriority: PreloadPriority = "high"): boolean {
    if (!keyOrAlias) return false;
    for (const active of this.activeTasks) {
      if (this.matches(active, keyOrAlias)) {
        if (PRIORITY_RANK[nextPriority] > PRIORITY_RANK[active.priority]) {
          active.priority = nextPriority;
          if (nextPriority === "high") {
            this.markActiveHigh(active);
            this.preemptIdle(active.key);
          }
          return true;
        }
        return false;
      }
    }

    const idx = this.pendingQueue.findIndex((item) =>
      this.matches(item, keyOrAlias),
    );
    if (idx === -1) return false;

    const [task] = this.pendingQueue.splice(idx, 1);
    if (!task) return false;
    if (PRIORITY_RANK[nextPriority] > PRIORITY_RANK[task.priority]) {
      task.priority = nextPriority;
    }

    if (task.priority === "high") {
      this.startHighTask(task);
      return true;
    }

    this.insertByPriority(task, true);
    this.drain();
    return true;
  }

  /**
   * Aborts active low-priority `idle` tasks so high-priority user interactions
   * immediately reclaim connection slots and bandwidth.
   */
  preemptIdle(excludeKey?: string): number {
    const victims: ActivePreloadTask[] = [];
    for (const task of this.activeTasks) {
      if (task.priority === "idle" && task.key !== excludeKey) {
        victims.push(task);
      }
    }
    if (victims.length === 0) return 0;
    for (const victim of victims) {
      this.activeTasks.delete(victim);
    }
    this.deferDrain += 1;
    try {
      for (const victim of victims) {
        victim.controller.abort();
      }
    } finally {
      this.deferDrain -= 1;
    }
    if (this.deferDrain === 0) {
      this.drain();
    }
    return victims.length;
  }

  clear(): void {
    deferredIdleDrainers.delete(this.resumeDeferredIdle);
    const active = [...this.activeTasks];
    this.activeTasks.clear();
    const queued = this.pendingQueue.splice(0, this.pendingQueue.length);
    this.deferDrain += 1;
    try {
      for (const task of active) {
        task.controller.abort();
        this.unmarkActiveHigh(task);
      }
      for (const task of queued) {
        task.detachSignal?.();
        task.onCancel?.();
      }
    } finally {
      this.deferDrain -= 1;
    }
    if (this.deferDrain === 0 && this.pendingQueue.length > 0) {
      this.drain();
    }
  }

  getStats(): {
    readonly queued: number;
    readonly active: number;
    readonly activeIdle: number;
    readonly activeIntent: number;
    readonly activeHigh: number;
    readonly queuedKeys: readonly string[];
  } {
    return {
      queued: this.pendingQueue.length,
      active: this.activeTasks.size,
      activeIdle: this.activeCountFor("idle"),
      activeIntent: this.activeCountFor("intent"),
      activeHigh: this.activeCountFor("high"),
      queuedKeys: this.pendingQueue.map((item) => item.key),
    };
  }
}
