import type { ConversationDeltaHint, ConversationSnapshot, ThreadSummary } from "@dokod/sdk";
import { isEligibleUnreadAssistantReply, isOwnUserTranscriptMessage } from "../../../shared/chat/unreadAssistantReplyState";
import {
  MAX_STORED_UNREAD_REPLIES,
  normalizeMessageOrdinal,
  threadReadHighWaterStore,
} from "../../../shared/chat/threadReadPosition";
import { apiTimeAt } from "../../../shared/dokodClient";
import { isSuppressedNativeAssistantText } from "../../../shared/chat/publishedReplySuppression";
import { subscribeKey } from "valtio/vanilla/utils";
import type { AgentWorkbenchService } from "../../agent/contract";
import type { Assistant, AssistantSnapshot } from "../contract";
import type { AssistantApiPort, AssistantHomePayload } from "../ports/assistant";
import type { RouterConversationsService } from "./router-conversations-service";

const PROBE_INTERVAL_MS = 4_000;
const MAX_UNSEEN_PAGES = 3;
const MAX_UNSEEN_BATCHES_PER_READ = 2;
const MAX_CONCURRENT_BACKGROUND_READS = 2;

interface UnseenHistory {
  readonly cursor: string;
  readonly knownOrdinal: number | null;
}

/** Resolve background hints against the visible conversation and count each update once. */
class RouterTabUnread {
  private readonly started = performance.now();
  private readonly startedWallTime = Date.now();
  private readonly reads = new Map<string, { next?: "home" | "dialogue"; active?: boolean }>();
  private readonly readQueue: string[] = [];
  private activeReadCount = 0;
  private readonly unseenHistory = new Map<string, UnseenHistory>();
  private readonly streams = new Map<string, { runId: string; probeAt: number }>();
  private readonly missed = new Map<string, "home" | "dialogue">();
  private readonly suppressedRuns = new Map<string, ReadonlySet<string>>();
  private readonly dispatchReceiptRuns = new Map<string, ReadonlySet<string>>();
  private readonly lastWaiting = new Map<string, string>();
  /** The conversation change cursor each tab was last read at. */
  private readonly readVersions = new Map<string, string>();

  constructor(
    private readonly tabs: RouterConversationsService,
    private readonly api: AssistantApiPort,
    private readonly signal: AbortSignal,
    private readonly assistant: AssistantSnapshot,
    private readonly onBackgroundHandoffs: (id: string, home: AssistantHomePayload) => void,
  ) {}

  preview({ threadId, kind, text }: ConversationDeltaHint): void {
    if (kind === "KIND_ASSISTANT_TEXT" && text.trim()) this.probe(threadId);
  }

  thread({ threadId: id, currentRunState, progress }: ThreadSummary): void {
    if (!currentRunState && !progress) return;
    const stream = this.streams.get(id);
    const runId = progress?.runId || stream?.runId || "";
    const failed = currentRunState === "failed" || currentRunState === "interrupted";
    const waiting = progress?.state === "waiting" ||
      (!progress && !failed && currentRunState !== "canceled" &&
        this.tabs.store.runActivity[id] === "waiting");
    const running = currentRunState === "running" || currentRunState === "pending" ||
      currentRunState === "cancel_requested" || (!currentRunState && progress?.section === "working");
    this.tabs.setRunActivity(id, failed ? "failed" : waiting ? "waiting" : running ? "running" : "idle");
    if (waiting && !failed) {
      const prefix = `waiting:${runId}:`;
      const previous = this.lastWaiting.get(id);
      const key = previous?.startsWith(prefix) ? previous : prefix + (progress?.lastActivityAt ?? "");
      this.lastWaiting.set(id, key);
      this.tabs.markUnread(id, { key });
    } else {
      this.lastWaiting.delete(id);
    }
    if (failed && (runId || progress)) {
      this.tabs.markUnread(id, { key: `failed:${runId || progress?.lastActivityAt}`, failure: "run" });
    }
    if (running) {
      if (!stream || (runId && runId !== stream.runId)) {
        this.streams.set(id, { runId, probeAt: stream?.probeAt ?? -Infinity });
      }
      if (!waiting) this.probe(id);
    } else if (currentRunState) {
      this.streams.delete(id);
      if (currentRunState === "completed" || failed || currentRunState === "canceled") this.refresh(id);
    }
  }

  // Owner-scoped durable checkpoints reach background tabs without opening a live
  // Thread subscription. Coalesce run progress hints as the Run streams.
  private probe(id: string): void {
    if (!this.isBackground(id)) return;
    let stream = this.streams.get(id);
    if (!stream) {
      stream = { runId: "", probeAt: -Infinity };
      this.streams.set(id, stream);
    }
    const now = performance.now();
    if (now - stream.probeAt < PROBE_INTERVAL_MS) return;
    stream.probeAt = now;
    this.refresh(id, "dialogue");
  }

  reports(reports: Assistant["pendingReports"], seed = false): void {
    for (const { routerConversationId, taskThreadId, taskRunId } of reports ?? []) {
      this.tabs.markUnread(routerConversationId, { key: `report:${taskThreadId}:${taskRunId}`, viewed: seed });
    }
  }

  forget(id: string): void {
    this.reads.delete(id);
    const queuedIdx = this.readQueue.indexOf(id);
    if (queuedIdx >= 0) this.readQueue.splice(queuedIdx, 1);
    this.unseenHistory.delete(id);
    this.suppressedRuns.delete(id);
    this.dispatchReceiptRuns.delete(id);
    this.missed.delete(id);
    this.streams.delete(id);
    this.lastWaiting.delete(id);
    this.readVersions.delete(id);
  }

  /**
   * Rereads the tabs whose conversation moved past what was read here; every
   * reconnect brings a new list. A conversation just created has no version yet.
   */
  syncRouterSummaries(routers: Assistant["routers"]): void {
    for (const { routerConversationId: id, version } of routers) {
      const read = this.readVersions.get(id);
      if (read && version && read !== version) this.refresh(id, "dialogue");
    }
  }

  recover(): void {
    for (const [id, kind] of [...this.missed]) this.refresh(id, kind);
  }

  /**
   * Recovers all open background tabs after a real WebSocket disconnect/gap,
   * prioritizing actively streaming, failed, or partially-scanned tabs first
   * and keeping concurrency strictly bounded by `MAX_CONCURRENT_BACKGROUND_READS`.
   *
   * An idle tab read before waits for `syncRouterSummaries`; one never read may
   * hold replies from before this page opened.
   */
  recoverAll(): void {
    const candidates = new Map<string, "home" | "dialogue">();
    for (const [id, kind] of this.missed) candidates.set(id, kind);
    for (const id of this.unseenHistory.keys()) {
      if (!candidates.has(id)) candidates.set(id, "dialogue");
    }
    for (const id of this.streams.keys()) {
      if (!candidates.has(id)) candidates.set(id, "dialogue");
    }
    for (const id of this.tabs.store.openTabOrder) {
      const activity = this.tabs.store.runActivity[id];
      if ((activity === "running" || activity === "waiting") && !candidates.has(id)) {
        candidates.set(id, "dialogue");
      }
    }
    for (const id of this.tabs.store.openTabOrder) {
      if (this.isBackground(id) && !this.readVersions.has(id) && !candidates.has(id)) {
        candidates.set(id, "dialogue");
      }
    }
    for (const [id, kind] of candidates) {
      this.refresh(id, kind);
    }
  }

  private isBackground(id: string): boolean {
    return this.tabs.store.activeTabId !== id && this.tabs.store.openTabOrder.includes(id);
  }

  refresh(id: string, kind: "home" | "dialogue" = "home"): void {
    if (!this.isBackground(id) || !this.api.home || this.signal.aborted) return;
    const existing = this.reads.get(id);
    if (existing) {
      if (kind === "home" || !existing.next) existing.next = kind;
      return;
    }
    this.missed.delete(id);
    const read: { next?: "home" | "dialogue"; active?: boolean } = { next: kind, active: false };
    this.reads.set(id, read);
    if (this.activeReadCount < MAX_CONCURRENT_BACKGROUND_READS) {
      this.startRead(id, read);
    } else if (!this.readQueue.includes(id)) {
      this.readQueue.push(id);
    }
  }

  private startRead(id: string, read: { next?: "home" | "dialogue"; active?: boolean }): void {
    read.active = true;
    this.activeReadCount += 1;
    void this.read(id, read);
  }

  private drainQueue(): void {
    while (this.activeReadCount < MAX_CONCURRENT_BACKGROUND_READS && this.readQueue.length > 0 && !this.signal.aborted) {
      const nextId = this.readQueue.shift()!;
      const nextRead = this.reads.get(nextId);
      if (!nextRead || nextRead.active) continue;
      if (!this.isBackground(nextId)) {
        this.reads.delete(nextId);
        continue;
      }
      this.startRead(nextId, nextRead);
    }
  }

  private async read(id: string, read: { next?: "home" | "dialogue"; active?: boolean }): Promise<void> {
    let attemptedKind: "home" | "dialogue" = read.next ?? "dialogue";
    let errored = false;
    let yieldedUnseen = false;
    try {
      let pass = 0;
      let unseenBatches = 0;
      const canRead = () => this.reads.get(id) === read && this.isBackground(id) && !this.signal.aborted;
      while ((read.next || (this.unseenHistory.has(id) && unseenBatches < MAX_UNSEEN_BATCHES_PER_READ)) && canRead()) {
        // Coalesce dialogue probes and follow-up bursts within the same microtask
        // so a "home" hint supersedes "dialogue" without issuing two reads, while
        // keeping an initial "home" read's viewedAt snapshot synchronous.
        if (pass > 0 || read.next === "dialogue") {
          await Promise.resolve();
          if (!canRead()) break;
        }
        pass++;
        // Finish a saved gap before consuming a new head request. New hints
        // stay queued, so a later burst can start its own scan at the head.
        const history = this.unseenHistory.get(id);
        const kind = history ? undefined : read.next;
        if (kind) attemptedKind = kind;
        else if (read.next === "home") attemptedKind = "home";
        if (!history) read.next = undefined;
        const viewedAt = this.tabs.lastSelectedAt(id);
        const hasDialogueReader = Boolean(this.api.routerConversation || this.api.routerDialogue);
        const home = kind === "home" || (kind === "dialogue" && !hasDialogueReader)
          ? await this.api.home?.(this.signal, id, { pageSize: 12, maxBodyBytes: 2048 })
          : undefined;
        const since = apiTimeAt(this.started) ?? this.startedWallTime;
        const knownOrdinal = history ? history.knownOrdinal : this.knownUnreadOrdinal(id);
        const firstRead = home
          ? {
              conversation: home.conversation,
              suppressedNativeReplyRunIds: home.suppressedNativeReplyRunIds,
              dispatchReceiptRunIds: home.dispatchReceiptRunIds,
              authoritativeContext: true,
            }
          : ((history || kind === "dialogue") && hasDialogueReader
              ? await this.readDialoguePage(id, history?.cursor)
              : undefined);
        const {
          conversation,
          nextCursor,
          suppressedNativeReplyRunIds: pageSuppressed,
          dispatchReceiptRunIds: pageDispatchReceipts,
          authoritativeContext,
        } = await this.collectUnseenPages(id, read, firstRead, since, knownOrdinal, history?.cursor);
        if (this.signal.aborted || this.reads.get(id) !== read ||
            !this.tabs.store.openTabOrder.includes(id)) return;

        const viewed = this.tabs.lastSelectedAt(id) !== viewedAt;
        const coveredRunIds = new Set<string>();
        for (const item of conversation?.runs ?? []) {
          if (item.run.id) coveredRunIds.add(item.run.id);
        }
        for (const msg of conversation?.messages ?? []) {
          if (msg.runId) coveredRunIds.add(msg.runId);
        }
        if (authoritativeContext) {
          const nextSuppressed = home ? new Set<string>() : new Set(this.suppressedRuns.get(id));
          const nextDispatch = home ? new Set<string>() : new Set(this.dispatchReceiptRuns.get(id));
          if (!home) {
            for (const runId of coveredRunIds) {
              nextSuppressed.delete(runId);
              nextDispatch.delete(runId);
            }
          }
          for (const runId of pageSuppressed) nextSuppressed.add(runId);
          for (const runId of pageDispatchReceipts) nextDispatch.add(runId);
          this.suppressedRuns.set(id, nextSuppressed);
          this.dispatchReceiptRuns.set(id, nextDispatch);
        }
        // Merge any cached RouterView suppression/dispatch state only for Runs
        // not covered by an authoritative server context on this read.
        const view = this.assistant.routerViews[id];
        const suppressed = new Set(this.suppressedRuns.get(id));
        const dispatchReceipts = new Set(this.dispatchReceiptRuns.get(id));
        if (!home && view) {
          for (const runId of view.suppressedNativeReplyRunIds ?? []) {
            if (runId && (!authoritativeContext || !coveredRunIds.has(runId))) suppressed.add(runId);
          }
          for (const runId of view.dispatchReceiptRunIds ?? []) {
            if (runId && (!authoritativeContext || !coveredRunIds.has(runId))) dispatchReceipts.add(runId);
          }
        }
        this.recordMessages(id, conversation, knownOrdinal === null ? since : undefined, suppressed, dispatchReceipts, Boolean(nextCursor));
        const storedUnreadCount = threadReadHighWaterStore.readUnreadReplies?.(id).length ?? 0;
        if (nextCursor && storedUnreadCount < MAX_STORED_UNREAD_REPLIES) {
          this.unseenHistory.set(id, { cursor: nextCursor, knownOrdinal });
          unseenBatches += 1;
        } else {
          this.unseenHistory.delete(id);
        }
        if (conversation) this.readVersions.set(id, conversation.changeCursor);
        if (!home) continue;
        if (this.isBackground(id)) this.onBackgroundHandoffs(id, home);
        const seenReplyIds = new Set<string>();
        for (const reply of home.replies) {
          if (seenReplyIds.has(reply.id)) continue;
          seenReplyIds.add(reply.id);
          if (!(Date.parse(reply.createdAt) >= since)) continue;
          if (reply.question?.pending) {
            const wait = this.lastWaiting.get(id);
            const alreadyWaiting = Boolean(wait && reply.runId && wait.startsWith(`waiting:${reply.runId}:`));
            this.tabs.markUnread(id, { key: `question:${reply.id}`, viewed: viewed || alreadyWaiting });
          } else if (reply.kind === "reply" && reply.origin !== "native_mirror") {
            if (!reply.runId || !dispatchReceipts.has(reply.runId)) {
              this.tabs.markUnread(id, { key: `published-reply:${reply.id}`, viewed });
            }
          }
        }
        for (const link of home.runLinks) {
          if (link.relation !== "report" || !(Date.parse(link.createdAt ||
            conversation?.runs.find(({ run }) => run.id === link.routerRunId)?.run.createdAt || "") >= since)) continue;
          this.tabs.markUnread(id, { key: `report:${link.taskThreadId}:${link.taskRunId}`, viewed });
        }
      }
      if (canRead() && !read.next && this.unseenHistory.has(id) && unseenBatches >= MAX_UNSEEN_BATCHES_PER_READ) {
        yieldedUnseen = true;
      }
    } catch {
      errored = true;
      if (!this.signal.aborted && this.reads.get(id) === read) {
        const prevMissed = this.missed.get(id);
        this.missed.set(id, prevMissed === "home" || read.next === "home" ? "home" : attemptedKind);
      }
    } finally {
      this.activeReadCount = Math.max(0, this.activeReadCount - 1);
      if (!errored && yieldedUnseen && this.reads.get(id) === read && !this.signal.aborted && this.isBackground(id)) {
        // Yield the concurrency slot every 2 unseen batches and move this tab's
        // unfinished cursor to the tail so other background tabs are never starved.
        read.active = false;
        const hadOtherQueued = this.readQueue.some((queuedId) => queuedId !== id);
        if (!this.readQueue.includes(id)) {
          this.readQueue.push(id);
        }
        if (hadOtherQueued) {
          this.drainQueue();
        } else {
          void Promise.resolve().then(() => this.drainQueue());
        }
      } else {
        if (this.reads.get(id) === read) this.reads.delete(id);
        this.drainQueue();
      }
    }
  }

  private knownUnreadOrdinal(id: string): number | null {
    let knownOrdinal = threadReadHighWaterStore.read(id);
    for (const [, ordinal] of threadReadHighWaterStore.readUnreadReplies?.(id) ?? []) {
      knownOrdinal = Math.max(knownOrdinal ?? 0, ordinal);
    }
    return knownOrdinal;
  }

  private async readDialoguePage(
    id: string,
    cursor?: string,
  ): Promise<{
    readonly conversation: ConversationSnapshot;
    readonly suppressedNativeReplyRunIds?: readonly string[];
    readonly dispatchReceiptRunIds?: readonly string[];
    readonly authoritativeContext: boolean;
  } | undefined> {
    if (this.api.routerConversation) {
      const page = await this.api.routerConversation(id, cursor, this.signal, {
        viewMode: "dialogue",
        pageSize: 12,
        summarizeTools: true,
        maxBodyBytes: 2048,
      });
      return {
        conversation: page.conversation,
        suppressedNativeReplyRunIds: page.context.suppressedNativeReplyRunIds,
        dispatchReceiptRunIds: page.context.dispatchReceiptRunIds,
        authoritativeContext: true,
      };
    }
    if (this.api.routerDialogue) {
      return {
        conversation: await this.api.routerDialogue(id, this.signal, cursor),
        authoritativeContext: false,
      };
    }
    return undefined;
  }

  private async collectUnseenPages(
    id: string,
    read: object,
    firstRead: {
      readonly conversation: ConversationSnapshot | null | undefined;
      readonly suppressedNativeReplyRunIds?: readonly string[];
      readonly dispatchReceiptRunIds?: readonly string[];
      readonly authoritativeContext: boolean;
    } | undefined,
    since: number,
    knownOrdinal: number | null,
    previousCursor?: string,
  ): Promise<{
    conversation: ConversationSnapshot | null | undefined;
    nextCursor?: string;
    suppressedNativeReplyRunIds: Set<string>;
    dispatchReceiptRunIds: Set<string>;
    authoritativeContext: boolean;
  }> {
    const first = firstRead?.conversation;
    let authoritativeContext = Boolean(firstRead?.authoritativeContext);
    const suppressedNativeReplyRunIds = new Set<string>(
      (firstRead?.suppressedNativeReplyRunIds ?? []).filter(Boolean),
    );
    const dispatchReceiptRunIds = new Set<string>(
      (firstRead?.dispatchReceiptRunIds ?? []).filter(Boolean),
    );
    const hasDialogueReader = Boolean(this.api.routerConversation || this.api.routerDialogue);
    if (!first?.hasMore || !hasDialogueReader) {
      return { conversation: first, suppressedNativeReplyRunIds, dispatchReceiptRunIds, authoritativeContext };
    }
    const nextUnreadPage = (page: ConversationSnapshot, previous?: string) => {
      const cursor = page.nextHistoryCursor;
      if (!page.hasMore || !cursor || cursor === previous) return undefined;
      if (page.messages.some(message => isOwnUserTranscriptMessage(message, id) ||
        (knownOrdinal === null ? Number(message.createdAtUnixMs || Infinity) < since :
          normalizeMessageOrdinal(message.ordinal) <= knownOrdinal))) return undefined;
      return cursor;
    };
    let page = first;
    let combined = first;
    let nextCursor = nextUnreadPage(page, previousCursor);
    for (let pages = 1; pages < MAX_UNSEEN_PAGES && nextCursor &&
         this.reads.get(id) === read && this.isBackground(id) && !this.signal.aborted; pages++) {
      const next = await this.readDialoguePage(id, nextCursor);
      if (!next) break;
      if (!next.authoritativeContext) authoritativeContext = false;
      page = next.conversation;
      for (const runId of next.suppressedNativeReplyRunIds ?? []) {
        if (runId) suppressedNativeReplyRunIds.add(runId);
      }
      for (const runId of next.dispatchReceiptRunIds ?? []) {
        if (runId) dispatchReceiptRunIds.add(runId);
      }
      combined = { ...combined, messages: [...page.messages, ...combined.messages], runs: [...page.runs, ...combined.runs] };
      nextCursor = nextUnreadPage(page, nextCursor);
    }
    return { conversation: combined, nextCursor, suppressedNativeReplyRunIds, dispatchReceiptRunIds, authoritativeContext };
  }

  private recordMessages(
    id: string,
    conversation: ConversationSnapshot | null | undefined,
    since: number | undefined,
    suppressed: ReadonlySet<string>,
    dispatchReceipts: ReadonlySet<string>,
    hasMoreUnread: boolean,
  ): void {
    if (!conversation) return;
    threadReadHighWaterStore.mergeServerOrdinal(id, conversation.readOrdinal);
    const stored = threadReadHighWaterStore.readState?.(id);
    const additions = new Map<string, number>();
    const removed = new Set<string>();
    let minOrdinal = Infinity;
    let maxOrdinal = 0;
    const lastUserOrdinal = conversation.messages.reduce((ordinal, message) =>
      isOwnUserTranscriptMessage(message, id)
        ? Math.max(ordinal, normalizeMessageOrdinal(message.ordinal))
        : ordinal, 0);
    const readThrough = Math.max(lastUserOrdinal, stored?.lastReadOrdinal ?? 0);
    const readAbove = new Set(stored?.readOrdinalsAbove);
    for (const message of conversation.messages) {
      const ord = normalizeMessageOrdinal(message.ordinal);
      if (ord > 0) {
        minOrdinal = Math.min(minOrdinal, ord);
        maxOrdinal = Math.max(maxOrdinal, ord);
      }
      if (ord <= readThrough || readAbove.has(ord) || isSuppressedNativeAssistantText(message, suppressed) ||
          !isEligibleUnreadAssistantReply(message, id, dispatchReceipts)) {
        removed.add(message.id);
        continue;
      }
      if (since === undefined || Number(message.createdAtUnixMs) >= since) additions.set(message.id, ord);
    }
    for (const [messageId, ord] of threadReadHighWaterStore.readUnreadReplies?.(id) ?? []) {
      if (ord >= minOrdinal && ord <= maxOrdinal && !additions.has(messageId)) removed.add(messageId);
    }
    if (readThrough > (stored?.lastReadOrdinal ?? 0)) threadReadHighWaterStore.advance(id, readThrough);
    if (!stored && additions.size > 0) {
      // A partial batch cannot set the read floor above replies still to scan.
      threadReadHighWaterStore.seedIfMissing(id, hasMoreUnread ? 0 : Math.min(...additions.values()) - 1, true);
    }
    threadReadHighWaterStore.updateUnreadReplies?.(id, [...additions], removed);
  }
}


export function bindRouterTabUnread(
  tabs: RouterConversationsService,
  api: AssistantApiPort,
  signal: AbortSignal,
  assistant: AssistantSnapshot,
  workbench: Pick<AgentWorkbenchService, "onRealtimeHint">,
  onBackgroundHandoffs: (id: string, home: AssistantHomePayload) => void,
): void {
  const unread = new RouterTabUnread(tabs, api, signal, assistant, onBackgroundHandoffs);
  let previousOrder = tabs.store.openTabOrder;
  let pendingReports = assistant.agent?.pendingReports;
  let previousRouters = assistant.agent?.routers;
  unread.reports(pendingReports ?? [], true);
  const syncReplyCount = (id: string) => tabs.setReplyUnreadCount(
    id, threadReadHighWaterStore.readUnreadReplies?.(id).length ?? 0,
  );
  for (const id of previousOrder) syncReplyCount(id);
  const releases = [
    threadReadHighWaterStore.subscribeUnreadReplies?.(syncReplyCount),
    subscribeKey(tabs.store, "openTabOrder", order => {
      for (const id of previousOrder) {
        if (!order.includes(id)) unread.forget(id);
      }
      for (const id of order) if (!previousOrder.includes(id)) syncReplyCount(id);
      previousOrder = order;
    }),
    subscribeKey(assistant, "agent", agent => {
      if (!agent) return;
      if (pendingReports !== agent.pendingReports) {
        unread.reports(agent.pendingReports, pendingReports === undefined);
        pendingReports = agent.pendingReports;
      }
      if (previousRouters !== agent.routers) {
        unread.syncRouterSummaries(agent.routers);
        previousRouters = agent.routers;
      }
    }),
    workbench.onRealtimeHint("dokod.router.state.changed", {
      apply: ({ routerConversationId, resource, runId, taskThreadId, replyId, guestThreadId }) => {
        // Scoped work is queued by AssistantService. Published replies and
        // terminal Thread changes independently refresh unread messages;
        // guest-only timeline hints do not affect owner reply unread counts.
        if (resource === "handoffs" && (runId || taskThreadId)) return;
        if (resource === "replies" && guestThreadId && !replyId) return;
        if (routerConversationId && (resource === "handoffs" || resource === "replies")) {
          unread.refresh(routerConversationId);
        }
      },
      reread: () => unread.recover(),
    }),
    workbench.onRealtimeHint("dokod.thread.conversation.delta", {
      apply: delta => unread.preview(delta),
      reread: () => unread.recoverAll(),
    }),
    workbench.onRealtimeHint("dokod.thread.changed", {
      apply: hint => {
        const { threadId, threadState, progress, currentRunState } = hint;
        if (threadState) return;
        if (tabs.store.openTabOrder.includes(threadId)) {
          unread.thread(hint);
          return;
        }
        const kind = currentRunState === "failed" || currentRunState === "interrupted"
          ? "failed" : progress?.state === "waiting" ? "waiting" : "";
        if (!kind || !progress?.runId) return;
        for (const [id, view] of Object.entries(assistant.routerViews)) {
          if (!view.handoffs.some(handoff => handoff.taskThreadId === threadId)) continue;
          tabs.markUnread(id, {
            key: `task:${threadId}:${progress.runId}:${kind}`,
            failure: kind === "failed" ? "run" : undefined,
          });
        }
      },
      reread: () => unread.recover(),
    }),
  ];
  signal.addEventListener("abort", () => {
    for (const release of releases) release?.();
  }, { once: true });
}
