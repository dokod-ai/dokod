export interface TaskLocateBudgetConfig {
  readonly maxPages: number;
  readonly timeoutMs: number;
}

export const DEFAULT_TASK_LOCATE_BUDGET: TaskLocateBudgetConfig = {
  maxPages: 6,
  timeoutMs: 8_000,
};

export type TaskLocateResult = "found" | "missing" | "failed";

export interface TaskLocatePage {
  readonly count: number;
  readonly loadingOlder: boolean;
  readonly olderError: string;
  readonly hasMore: boolean;
  /** False while rendering a cached snapshot before the authoritative fetch settles. */
  readonly authoritative?: boolean;
  prepareReply?(signal: AbortSignal): Promise<void>;
  /** Catch up the latest tail once when a target is absent from local state. */
  refreshLatest?(): Promise<void>;
  onAsyncStart?(): void;
  older(): Promise<void>;
  revealCached?(signal: AbortSignal): boolean;
  reveal(signal: AbortSignal): boolean | Promise<boolean>;
}

/** One search spans pane activation, an existing history request and all pages.
 * Recheck after the transcript commits so attachment locators see the new rows. */
export function startTaskLocate(
  finish: (result: TaskLocateResult) => void,
  recheck: () => void,
  budget = DEFAULT_TASK_LOCATE_BUDGET,
) {
  const request = new AbortController();
  const { signal } = request;
  const deadline = Date.now() + budget.timeoutMs;
  let pages = 0;
  let busy = false;
  let preparedReply = false;
  let refreshedLatest = false;
  let previousCount: number | undefined;
  const timer = setTimeout(() => settle("failed"), budget.timeoutMs);
  function cancel() {
    clearTimeout(timer);
    request.abort();
  }
  function settle(result: TaskLocateResult) {
    if (signal.aborted) return;
    cancel();
    finish(result);
  }
  async function check(page: TaskLocatePage | "failed") {
    if (signal.aborted || busy) return;
    if (Date.now() >= deadline || page === "failed") return settle("failed");
    const authoritative = page.authoritative ?? true;
    const stalled = previousCount !== undefined && page.count <= previousCount;
    const exhausted = !page.hasMore || pages >= budget.maxPages || stalled;
    if (page.loadingOlder) previousCount ??= page.count;
    busy = true;
    try {
      // A visible target needs neither reply metadata nor a spinner. On a
      // cached miss wait for authority before reading history or reporting a miss.
      if (
        (!authoritative ||
          (page.prepareReply && !preparedReply) ||
          (page.refreshLatest && !refreshedLatest)) &&
        page.revealCached?.(signal)
      ) {
        return settle("found");
      }
      if (!authoritative) return;
      // An already-open tab may have missed a recent tail push; catch up the
      // latest cursor once before paginating backwards or reporting a miss.
      if (page.refreshLatest && !refreshedLatest) {
        refreshedLatest = true;
        page.onAsyncStart?.();
        await page.refreshLatest();
        if (!signal.aborted) recheck();
        return;
      }
      // Published replies can arrive after the run's history page. Do not
      // substitute a more recent task card while the exact report is in flight.
      if (page.prepareReply && !preparedReply) {
        preparedReply = true;
        page.onAsyncStart?.();
        await page.prepareReply(signal);
        if (!signal.aborted) recheck();
        return;
      }
      // A previous attempt's error stays on the thread until older() retries.
      const readFailed = previousCount !== undefined && Boolean(page.olderError);
      const hit = page.reveal(signal);
      if (typeof hit === "boolean") {
        if (hit) return settle("found");
      } else {
        page.onAsyncStart?.();
        if (await hit) return settle("found");
      }
      if (signal.aborted) return;
      if (page.loadingOlder) {
        page.onAsyncStart?.();
        return;
      }
      if (readFailed) return settle("failed");
      if (exhausted) return settle("missing");
      page.onAsyncStart?.();
      previousCount = page.count;
      pages++;
      await page.older();
      if (!signal.aborted) recheck();
    } catch {
      settle("failed");
    } finally {
      busy = false;
    }
  }
  return { check, cancel };
}
