import type { ConversationSnapshot, DokodClient, RouterRunTaskLink, ThreadSummary } from "@dokod/sdk";
import { subscribeKey } from "valtio/vanilla/utils";
import { t } from "../i18n";
import type { AgentWorkbenchService } from "../modules/agent/contract";
import type { AssistantSnapshot } from "../modules/assistant/contract";
import type { DesktopNotifications } from "../modules/settings/contract";
import { conversationMessageText } from "../shared/chat/conversation";
import { extractInlineChoices } from "../shared/chat/inlineChoices";
import { stripMarkdownForPlainText } from "../shared/chat/textPreview";

type Target = "router" | "task";
interface Inputs {
  accountId: string;
  notifications: DesktopNotifications;
  workbench: AgentWorkbenchService;
  dokod: DokodClient;
  apiTimeAt(monotonicTime: number): number | undefined;
  assistant(): AssistantSnapshot | undefined;
  covered(target: Target): boolean;
  openRouter(id: string): void;
  openTask(id: string): void;
  lifetime: AbortSignal;
}

function preview(text: string) {
  const { body } = extractInlineChoices(text);
  const plain = stripMarkdownForPlainText(body, { dropDeliverableMentions: true })
    .replace(/(?:mention|file|workspace):\/\/\S+|<[^>]*>/gu, "")
    .replace(/\s+/gu, " ").trim();
  const chars = Array.from(plain);
  return chars.length > 100 ? chars.slice(0, 99).join("") + "…" : plain;
}

const foreground = () => document.visibilityState === "visible" && document.hasFocus();

// Ask the foreground tab directly. A hidden tab may receive the socket hint before
// the visible tab, or be the only one that receives it. No title or text crosses tabs.
function bindAttention(input: Inputs, signal: AbortSignal) {
  const viewing = (target: Target, id: string) => foreground() && !input.covered(target) &&
    (target === "task" ? input.workbench.store.taskDrawerThreadId === id :
      input.workbench.store.surface === "home" && input.assistant()?.selectedRouterConversationId === id);
  let channel: BroadcastChannel | undefined;
  try {
    if (window.BroadcastChannel) channel = new window.BroadcastChannel("dokod.notifications:" + input.accountId);
  } catch {
    // Restricted contexts can still deduplicate through the shared receipts.
  }
  const pending = new Map<string, (seen: boolean) => void>();
  if (channel) {
    channel.onmessage = ({ data }) => {
      if (typeof data?.tag !== "string" || signal.aborted) return;
      if (data.seen === true) pending.get(data.tag)?.(true);
      else if (viewing(data.target, data.id)) channel?.postMessage({ tag: data.tag, seen: true });
    };
    signal.addEventListener("abort", () => {
      channel?.close();
      for (const cancel of pending.values()) cancel(false);
    }, { once: true });
  }
  function send(target: Target, id: string, tag: string, title: string, body: string, seen: boolean,
                relatedTags: readonly string[] = [], recordTags: readonly string[] = []) {
    if (signal.aborted) return;
    const deliver = (muted: boolean) => {
      if (signal.aborted) return;
      input.notifications.show(tag, title, preview(body),
        () => target === "task" ? input.openTask(id) : input.openRouter(id),
        signal, { muted: muted || viewing(target, id), relatedTags, recordTags });
    };
    if (seen || foreground() || !channel) return deliver(seen);
    if (pending.has(tag)) return;
    const timer = setTimeout(() => finish(false), 120);
    const finish = (muted: boolean) => {
      clearTimeout(timer);
      pending.delete(tag);
      deliver(muted);
    };
    pending.set(tag, finish);
    channel.postMessage({ target, id, tag });
  }
  return { viewing, send };
}

function taskTag(id: string, run: string, kind: string, activity?: string) {
  return JSON.stringify(["dokod-task", id, run, kind, ...(kind === "waiting" ? [activity] : [])]);
}

function reportTag(id: string, run: string) {
  return JSON.stringify(["dokod-report", id, run]);
}

interface RunHint {
  waiting: boolean;
  activity?: string;
  viewed: boolean;
}

interface PendingRead {
  replies?: { viewed: boolean; viewedThrough?: number };
  runs: Map<string, RunHint>;
}

const maxFailedReads = 32;

function combineRunHint(previous: RunHint | undefined, hint: RunHint): RunHint {
  return previous?.waiting === hint.waiting && previous.activity === hint.activity && previous.viewed
    ? { ...hint, viewed: true } : hint;
}

function listen(input: Inputs, signal: AbortSignal) {
  const { dokod, workbench } = input;
  const { viewing, send } = bindAttention(input, signal);
  const started = performance.now();
  let baseline = input.apiTimeAt(started);
  const initialized = new Set<string>();
  const suppressedRunsByRouter = new Map<string, Set<string>>();
  const recordSuppressedRuns = (
    routerId: string,
    queriedRunIds: readonly string[] | undefined,
    suppressedNativeReplyRunIds: readonly string[] | undefined,
    dispatchReceiptRunIds?: readonly string[] | undefined,
  ) => {
    const next = new Set<string>();
    for (const id of suppressedNativeReplyRunIds ?? []) if (id) next.add(id);
    for (const id of dispatchReceiptRunIds ?? []) if (id) next.add(id);
    let set = suppressedRunsByRouter.get(routerId);
    if (!set) {
      set = new Set<string>();
      suppressedRunsByRouter.set(routerId, set);
    }
    if (queriedRunIds) {
      for (const id of queriedRunIds) {
        if (id && !next.has(id)) set.delete(id);
      }
    }
    for (const id of next) set.add(id);
  };
  const reads = new Map<string, PendingRead>();
  const failedReads = new Map<string, PendingRead>();
  let recoveryRevision = 0;

  function routerReply(id: string, run: string, kind: "reply" | "message" | "question" | "interaction" | "waiting",
                       key: string, text: string, viewed: boolean, links?: readonly RouterRunTaskLink[]) {
    if (signal.aborted || !key) return;
    const blocking = kind === "question" || kind === "interaction" || kind === "waiting";
    const related: string[] = [];
    const reports: string[] = [];
    // If the task already notified before its report reached the Router, don't alert twice.
    if (!blocking && run) {
      for (const link of links ?? input.assistant()?.routerViews[id]?.runLinks ?? []) {
        if (link.relation === "report" && link.routerRunId === run) {
          reports.push(reportTag(link.taskThreadId, link.taskRunId));
          related.push(taskTag(link.taskThreadId, link.taskRunId, "completed"),
            taskTag(link.taskThreadId, link.taskRunId, "failed"));
        }
      }
    }
    send("router", id, JSON.stringify(["dokod-router", id, run, kind, key]),
      blocking ? t("settings.notifications.question") : t("settings.notifications.reply"), text, viewed, related, reports);
  }

  function finalReply(id: string, requested: string, snapshot: ConversationSnapshot, hint: RunHint,
                      links?: readonly RouterRunTaskLink[],
                      suppressedNativeReplyRunIds?: readonly string[],
                      dispatchReceiptRunIds?: readonly string[]) {
    const { thread, messages, runs } = snapshot;
    if (thread.id !== id || thread.origin !== "router" || thread.status !== "open" || thread.readOnlyReason) return;
    const runId = requested || thread.progress?.runId || runs.at(-1)?.run.id;
    const result = runs.find(row => row.run.id === runId);
    if (!runId) return;
    const waiting = thread.progress?.state === "waiting" && thread.progress.runId === runId ? thread.progress : undefined;
    if (hint.waiting !== !!waiting) return;
    const viewed = hint.viewed && (!waiting || !hint.activity || hint.activity === waiting.lastActivityAt);
    if (waiting) {
      if (baseline !== undefined && Date.parse(waiting.lastActivityAt) < baseline) return;
      let hasPending = false;
      for (const item of [...snapshot.interactions, ...(result?.interactions ?? [])]) {
        if (item.runId !== runId || item.status !== "pending") continue;
        hasPending = true;
        routerReply(id, runId, "interaction", item.id, item.form.title || item.form.questions[0]?.title || "", viewed);
      }
      if (hasPending) return;
    }
    if (result?.run.state !== "completed") return;
    const view = input.assistant()?.routerViews[id];
    const effectiveSuppressed = suppressedNativeReplyRunIds ?? view?.suppressedNativeReplyRunIds ?? [];
    const effectiveDispatchReceipts = dispatchReceiptRunIds ?? view?.dispatchReceiptRunIds ?? [];
    const suppressed =
      effectiveSuppressed.includes(runId) ||
      effectiveDispatchReceipts.includes(runId) ||
      Boolean(suppressedRunsByRouter.get(id)?.has(runId));
    if (!waiting && suppressed) return;
    const message = suppressed
      ? undefined
      : messages.findLast(item =>
          item.runId === runId && item.role === "assistant" && item.kind === "text" &&
          !item.child && !item.notice && !item.semantics?.memorySync &&
          item.semantics?.userVisibleAssistantResponse !== false && item.status === "completed" &&
          item.agentItem?.item?.assistantText?.phase !== "ASSISTANT_PHASE_COMMENTARY");
    const text = message && (baseline === undefined || Number(message.updatedAtUnixMs || message.createdAtUnixMs) >= baseline)
      ? conversationMessageText(message) ?? "" : "";
    // Authorization and secret requests can end the run with only an action card.
    if (waiting) routerReply(id, runId, "waiting", waiting.lastActivityAt || runId, text, viewed);
    else if (message && text) routerReply(id, runId, "message", message.id, text, viewed, links);
  }

  async function readBatch(id: string, batch: PendingRead) {
    const home = batch.replies ? await dokod.assistant.home(signal, 8, 2048, id) : undefined;
    if (signal.aborted) return;
    if (home) {
      recordSuppressedRuns(id, undefined, home.suppressedNativeReplyRunIds, home.dispatchReceiptRunIds);
    }
    if (home && batch.replies) {
      baseline ??= input.apiTimeAt(started);
      // Without a server clock the first page can only seed receipts.
      const seed = baseline === undefined && !initialized.has(id);
      initialized.add(id);
      for (const reply of home.replies) {
        if (reply.routerConversationId !== id || reply.origin === "native_mirror" ||
            (baseline !== undefined && !(Date.parse(reply.createdAt) >= baseline))) continue;
        const viewed = seed || batch.replies.viewed ||
          Date.parse(reply.createdAt) <= (batch.replies.viewedThrough ?? -Infinity);
        if (reply.question?.pending) routerReply(id, reply.runId, "question", reply.id, reply.question.title?.trim() || reply.question.prompt, viewed);
        else if (reply.kind === "reply" && !(reply.runId && home.dispatchReceiptRunIds?.includes(reply.runId))) routerReply(id, reply.runId, "reply", reply.id, reply.text, viewed, home.runLinks);
      }
    }
    if (batch.runs.size) {
      const snapshot = home?.conversation ?? await dokod.thread.snapshot(id, undefined, signal,
        { viewMode: "dialogue", pageSize: 8 });
      if (signal.aborted) return;
      let linkSource = home?.runLinks;
      let suppressedSource = home?.suppressedNativeReplyRunIds;
      let dispatchReceiptSource = home?.dispatchReceiptRunIds;
      if (!home && snapshot.thread.origin === "router") {
        const queriedRuns = [...new Set(
          [...batch.runs.keys()]
            .map(run => run || snapshot.thread.progress?.runId || snapshot.runs.at(-1)?.run.id || "")
            .filter(Boolean),
        )];
        if (queriedRuns.length > 0) {
          const cachedLinks = input.assistant()?.routerViews[id]?.runLinks;
          const needsLinks =
            typeof dokod.assistant.workSnapshot === "function" &&
            (!cachedLinks || queriedRuns.some(run => !cachedLinks.some(link => link.routerRunId === run)));
          const [page, work] = await Promise.all([
            typeof dokod.assistant.replies === "function"
              ? dokod.assistant.replies(id, signal, "", queriedRuns)
              : Promise.resolve(undefined),
            needsLinks
              ? dokod.assistant.workSnapshot(id, { runIds: queriedRuns }, signal).catch(() => undefined)
              : Promise.resolve(undefined),
          ]);
          if (signal.aborted) return;
          if (page) {
            suppressedSource = page.suppressedNativeReplyRunIds;
            dispatchReceiptSource = page.dispatchReceiptRunIds;
            recordSuppressedRuns(id, queriedRuns, page.suppressedNativeReplyRunIds, page.dispatchReceiptRunIds);
          }
          if (work) {
            linkSource = work.runLinks;
          }
        }
      }
      baseline ??= input.apiTimeAt(started);
      for (const [run, hint] of batch.runs) {
        finalReply(id, run, snapshot, hint, linkSource, suppressedSource, dispatchReceiptSource);
      }
    }
  }

  // One reader per conversation. Merge failed work into a newer batch when
  // possible so bursts still cause just one trailing read.
  async function drain(id: string) {
    let retrying = false;
    try {
      while (!signal.aborted) {
        const pending = reads.get(id)!;
        if (!retrying && !pending.replies && !pending.runs.size) return;
        reads.set(id, { runs: new Map() });
        const failed = failedReads.get(id);
        failedReads.delete(id);
        const batch: PendingRead = {
          runs: new Map(failed?.runs),
          replies: pending.replies ?? failed?.replies,
        };
        for (const [run, hint] of pending.runs) {
          batch.runs.set(run, combineRunHint(batch.runs.get(run), hint));
        }
        if (pending.replies && failed?.replies?.viewedThrough !== undefined) {
          batch.replies = {
            ...pending.replies,
            viewedThrough: Math.max(pending.replies.viewedThrough ?? -Infinity, failed.replies.viewedThrough),
          };
        }
        const revisionAtRead = recoveryRevision;
        try {
          await readBatch(id, batch);
          retrying = false;
        } catch {
          if (signal.aborted) return;
          // Retry once, then wait for a fresh hint or realtime recovery.
          failedReads.set(id, batch);
          if (failedReads.size > maxFailedReads) failedReads.delete(failedReads.keys().next().value!);
          retrying = !retrying || revisionAtRead !== recoveryRevision;
        }
      }
    } finally {
      reads.delete(id);
    }
  }

  function startRead(id: string, pending: PendingRead) {
    reads.set(id, pending);
    queueMicrotask(() => void drain(id));
  }

  function recoverReads() {
    recoveryRevision++;
    // Recover only work identified by a live hint in this notification session.
    for (const [id, batch] of failedReads) {
      if (!reads.has(id)) startRead(id, batch);
    }
  }

  function enqueue(id: string, change?: ThreadSummary) {
    let pending = reads.get(id);
    if (!pending) {
      pending = { runs: new Map() };
      startRead(id, pending);
    }
    const viewed = viewing("router", id);
    if (!change) {
      // Don't transfer the foreground status of one question to a later question.
      const viewedThrough = viewed ? input.apiTimeAt(performance.now()) : pending.replies?.viewedThrough;
      pending.replies = { viewed, viewedThrough };
      return;
    }
    const run = change.progress?.runId ?? "";
    const waiting = change.progress?.state === "waiting";
    const activity = change.progress?.lastActivityAt;
    pending.runs.set(run, combineRunHint(pending.runs.get(run), { waiting, activity, viewed }));
  }

  function readThread(change: ThreadSummary) {
    const { threadId: id, threadState, currentRunState, progress } = change;
    if (threadState || (currentRunState !== "completed" && progress?.state !== "waiting" && progress?.state !== "finished")) return;
    const origin = workbench.peekThread(id)?.origin;
    if (origin && origin !== "router") return;
    enqueue(id, change);
  }

  const releaseThreads = workbench.onRealtimeHint("dokod.thread.changed", { apply: readThread, reread: recoverReads });
  const releaseQuestions = workbench.onRealtimeHint("dokod.router.state.changed", {
    apply: ({ routerConversationId: id, resource, replyId, guestThreadId }) => {
      if (guestThreadId && !replyId) return;
      if (id && resource === "replies") enqueue(id);
    },
    reread: recoverReads,
  });
  const releaseTasks = workbench.onTaskAttention(({ threadId, runId, title, kind, lastActivityAt }) => {
    const assistant = input.assistant();
    // The Router is telling the user about this result; its reply notifies.
    if (kind !== "waiting" && assistant?.agent?.pendingReports.some(row => row.taskThreadId === threadId && row.taskRunId === runId)) return;
    send("task", threadId, taskTag(threadId, runId, kind, lastActivityAt), t(`settings.notifications.${kind}`),
      title, viewing("task", threadId), kind === "waiting" ? [] : [reportTag(threadId, runId)]);
  });
  signal.addEventListener("abort", () => {
    failedReads.clear();
    releaseThreads();
    releaseQuestions();
    releaseTasks();
  }, { once: true });
}

export function bindDesktopNotifications(input: Inputs) {
  let session: AbortController | undefined;
  function start(enabled: boolean) {
    session?.abort();
    if (!enabled || input.lifetime.aborted) return;
    session = new AbortController();
    listen(input, session.signal);
  }
  const release = subscribeKey(input.notifications.store, "enabled", start, true);
  start(input.notifications.store.enabled);
  const dispose = () => {
    input.lifetime.removeEventListener("abort", dispose);
    release();
    session?.abort();
  };
  input.lifetime.addEventListener("abort", dispose, { once: true });
  return dispose;
}
