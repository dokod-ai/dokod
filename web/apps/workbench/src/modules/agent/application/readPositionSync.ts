import type { DokodPort } from "../ports/dokodPort";
import type { WorkbenchVisibilityPort } from "../ports/workbenchVisibility";
import { threadReadHighWaterStore, type ThreadReadHighWaterStore } from "../../../shared/chat/threadReadPosition";

/** Reading moves the position message by message; one report covers what was read meanwhile. */
export const READ_POSITION_REPORT_DELAY_MS = 2_000;

/**
 * Tells the server how far the owner has read, so every device opens a conversation at the same first unread reply.
 * A failed report is not retried on its own: the next message read, or the next time the conversation is read from
 * the server, finds the server behind and reports again.
 */
export class ReadPositionSync {
  /** Which position the server is known to have; absent while unknown, 0 when it knows that nothing was read. */
  private readonly reported = new Map<string, number>();
  private readonly pending = new Map<string, number>();
  private readonly releases: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly port: Pick<DokodPort, "reportReadPosition">,
    private readonly signal: AbortSignal,
    visibility?: Pick<WorkbenchVisibilityPort, "onForeground" | "onPageHide">,
    store: Pick<ThreadReadHighWaterStore, "subscribeReadPosition"> = threadReadHighWaterStore,
  ) {
    this.releases.push(store.subscribeReadPosition((threadId, ordinal, serverOrdinal) => {
      if (serverOrdinal !== undefined) this.confirm(threadId, serverOrdinal);
      this.offer(threadId, ordinal);
    }));
    // The page may never come back once hidden. Closing a visible tab ends the account before it turns hidden.
    if (visibility) {
      this.releases.push(
        visibility.onForeground((visible) => { if (!visible) this.flush(true); }),
        visibility.onPageHide(() => this.flush(true)),
      );
    }
    signal.addEventListener("abort", () => this.stop(), { once: true });
  }

  private confirm(threadId: string, ordinal: number): void {
    if (ordinal >= (this.reported.get(threadId) ?? 0)) this.reported.set(threadId, ordinal);
  }

  private offer(threadId: string, ordinal: number): void {
    const known = this.reported.get(threadId);
    if (known !== undefined && ordinal <= known) {
      this.pending.delete(threadId);
      return;
    }
    this.pending.set(threadId, ordinal);
    this.timer ??= setTimeout(() => this.flush(false), READ_POSITION_REPORT_DELAY_MS);
  }

  private flush(keepalive: boolean): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const due = [...this.pending];
    this.pending.clear();
    // A report sent as the page closes outlives the account's own signal; the request keeps its deadline.
    const signal = keepalive ? new AbortController().signal : this.signal;
    for (const [threadId, ordinal] of due) {
      this.port.reportReadPosition(threadId, String(ordinal), signal, { keepalive }).then(
        () => this.confirm(threadId, ordinal),
        () => undefined,
      );
    }
  }

  private stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
    for (const release of this.releases) release();
  }
}
