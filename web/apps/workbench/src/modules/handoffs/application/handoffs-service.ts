import { proxy } from "valtio/vanilla";
import type { HandoffBatchReadObserver, HandoffListController, HandoffListSnapshot, HandoffListState, HandoffScope } from "../contract";
import { mergeHandoffs } from "../domain/handoffScope";
import type { HandoffsApiPort } from "../ports/handoffs";

/** Total Run and Task IDs per request to keep the query string short. */
const MAX_IDS_PER_READ = 100;
const EMPTY: HandoffListSnapshot = { handoffs: [], runLinks: [] };

interface RouterHandoffs {
  snapshot: HandoffListSnapshot;
  /** Runs and Tasks that were read or are queued to be. */
  readonly knownRuns: Set<string>;
  readonly knownTasks: Set<string>;
  /** Runs and Tasks to read; a failed read leaves its IDs here. */
  readonly pendingRuns: Set<string>;
  readonly pendingTasks: Set<string>;
  reading: Promise<void> | null;
}

/**
 * Keeps the handoffs of each open Router conversation and reads only the Runs and
 * Tasks the assistant names. The assistant drives every read; this never polls.
 */
export class HandoffListService implements HandoffListController {
  private readonly state = proxy<{ -readonly [K in keyof HandoffListState]: HandoffListState[K] }>({
    ...EMPTY,
  });
  readonly store: HandoffListState = this.state;
  private readonly routers = new Map<string, RouterHandoffs>();
  private readonly lifetime = new AbortController();
  private selected = "";

  constructor(private readonly api: HandoffsApiPort) {}

  select(routerConversationId: string): void {
    if (this.lifetime.signal.aborted) return;
    this.selected = routerConversationId;
    this.show(this.snapshot(routerConversationId));
  }

  snapshot(routerConversationId: string): HandoffListSnapshot {
    return this.routers.get(routerConversationId)?.snapshot ?? EMPTY;
  }

  merge(
    routerConversationId: string,
    scope: HandoffScope,
    read: HandoffListSnapshot,
    completedRunIds: readonly string[] = [],
  ): void {
    if (!routerConversationId || this.lifetime.signal.aborted) return;
    const router = this.router(routerConversationId);
    this.remember(router, scope);
    this.apply(routerConversationId, router, scope, read, completedRunIds);
  }

  invalidate(routerConversationId: string, scope: HandoffScope): void {
    if (!routerConversationId) return;
    const router = this.router(routerConversationId);
    this.remember(router, scope);
    for (const id of scope.runIds ?? []) if (id) router.pendingRuns.add(id);
    for (const id of scope.taskThreadIds ?? []) if (id) router.pendingTasks.add(id);
  }

  request(routerConversationId: string, scope: HandoffScope): boolean {
    if (!routerConversationId) return false;
    const router = this.router(routerConversationId);
    const runIds = (scope.runIds ?? []).filter((id) => id && !router.knownRuns.has(id));
    const taskThreadIds = (scope.taskThreadIds ?? []).filter((id) => id && !router.knownTasks.has(id));
    if (!runIds.length && !taskThreadIds.length) return false;
    this.invalidate(routerConversationId, { runIds, taskThreadIds });
    return true;
  }

  stale(routerConversationId: string): boolean {
    const router = this.routers.get(routerConversationId);
    return Boolean(router && (router.reading || router.pendingRuns.size || router.pendingTasks.size));
  }

  refresh(
    routerConversationId: string,
    completedRunIds: () => readonly string[] = () => [],
    observer?: HandoffBatchReadObserver,
  ): Promise<void> {
    const router = this.routers.get(routerConversationId);
    if (!router || this.lifetime.signal.aborted) return Promise.resolve();
    router.reading ??= this.drain(routerConversationId, router, completedRunIds, observer).finally(() => { router.reading = null; });
    return router.reading;
  }

  forget(routerConversationId: string): void {
    this.routers.delete(routerConversationId);
    if (this.selected === routerConversationId) this.show(EMPTY);
  }

  dispose(): void {
    this.lifetime.abort();
    this.routers.clear();
  }

  private router(id: string): RouterHandoffs {
    let router = this.routers.get(id);
    if (!router) {
      router = {
        snapshot: EMPTY,
        knownRuns: new Set(), knownTasks: new Set(),
        pendingRuns: new Set(), pendingTasks: new Set(),
        reading: null,
      };
      this.routers.set(id, router);
    }
    return router;
  }

  private remember(router: RouterHandoffs, scope: HandoffScope): void {
    for (const id of scope.runIds ?? []) if (id) router.knownRuns.add(id);
    for (const id of scope.taskThreadIds ?? []) if (id) router.knownTasks.add(id);
  }

  private async drain(
    id: string,
    router: RouterHandoffs,
    completedRunIds: () => readonly string[],
    observer?: HandoffBatchReadObserver,
  ): Promise<void> {
    while (router.pendingRuns.size || router.pendingTasks.size) {
      const runIds = [...router.pendingRuns].slice(0, MAX_IDS_PER_READ);
      const taskThreadIds = [...router.pendingTasks].slice(0, MAX_IDS_PER_READ - runIds.length);
      for (const run of runIds) router.pendingRuns.delete(run);
      for (const task of taskThreadIds) router.pendingTasks.delete(task);
      const scope = { runIds, taskThreadIds };
      const completed = completedRunIds();
      const token = observer?.beforeRead?.() ?? 0;
      let read: HandoffListSnapshot;
      try {
        read = await this.api.listSnapshot(id, scope, this.lifetime.signal);
      } catch {
        // Keep the last confirmed handoffs; the next refresh reads this scope again.
        for (const run of runIds) router.pendingRuns.add(run);
        for (const task of taskThreadIds) router.pendingTasks.add(task);
        return;
      }
      if (this.routers.get(id) !== router) return;
      this.apply(id, router, scope, read, completed);
      observer?.afterRead?.(scope, read, token);
    }
  }

  private apply(
    id: string,
    router: RouterHandoffs,
    scope: HandoffScope,
    read: HandoffListSnapshot,
    completedRunIds: readonly string[],
  ): void {
    const completed = new Set(completedRunIds);
    router.snapshot = {
      ...mergeHandoffs(router.snapshot, scope, read),
      readRunIds: [...new Set([...(router.snapshot.readRunIds ?? []), ...(scope.runIds ?? []).filter((run) => completed.has(run))])],
    };
    this.remember(router, { taskThreadIds: read.handoffs.map((handoff) => handoff.taskThreadId) });
    if (id === this.selected) this.show(router.snapshot);
  }

  private show(snapshot: HandoffListSnapshot): void {
    this.state.handoffs = [...snapshot.handoffs];
    this.state.runLinks = [...snapshot.runLinks];
  }
}
