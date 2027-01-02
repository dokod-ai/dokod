import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import { subscribeKey } from "valtio/vanilla/utils";
import type { ConversationMessage } from "@dokod/sdk";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { AgentAvatar, normalizeAgentKey } from "../../../shared/chat/agentArtwork";
import { AgentMonoIcon } from "../../../shared/chat/AgentMonoIcon";
import { isRunningActivityStatus } from "../../../shared/chat/conversation";
import { describeTaskPeekToolAction } from "../../../shared/chat/ToolResult";
import { isReplySkipToolCall } from "../../../shared/chat/toolPresentation";
import { observeDocumentVisibility } from "../../../shared/useVisibleInterval";
import { IAgentWorkbench, type AgentWorkbenchService } from "../../agent/contract";
import {
  latestHomeTaskProgress,
  retainHomeTaskPeekActivity,
  type HomeTaskPeekActivity,
} from "../domain/homeTaskPeek";
import { AssistantProfileAvatar } from "./AssistantAvatar";
import { formatTaskElapsed } from "./TaskPeekCard";

/** Minimum interval between live progress text changes so rapid tool steps stay readable. */
export const MATTER_PROGRESS_TEXT_THROTTLE_MS = 3_000;

/** Quiet duration before showing, next to the elapsed time, how long there has been no new activity. */
export const MATTER_PROGRESS_STALE_MS = 10 * 60 * 1000;
/** The same while the task waits for a subagent, which can work for long without reporting. */
const WAITING_STALE_MS = 30 * 60 * 1000;
/** After the page was away this long, what it knows may be outdated. */
const AWAY_MS = 60_000;
/** How long a page that is back waits for fresh data before it judges quietness on what it has. */
const FRESH_DATA_WAIT_MS = 15_000;

const ELAPSED_TICK_MS = 1_000;
const HUB_HANDOFF_GRACE_MS = 150;
const LIVE_SNAPSHOT_PAGE_SIZE = 24;
const LIVE_SNAPSHOT_MAX_BODY_BYTES = 1024;
/** Keep only a small fixed tail window per active Run so hour-long tasks stay O(1) in memory. */
const MAX_HUB_TAIL_MESSAGES = 24;
/** Bounded per-workbench memory so progress never regresses across unmount, scroll, or resubscribe. */
const MAX_REMEMBERED_RUNS = 64;

type ProgressSpeaker = "agent" | "doko";

interface LiveLabelCandidate {
  readonly text: string;
  readonly speaker: ProgressSpeaker;
  readonly isFallback: boolean;
}

/**
 * Monotonic per-`(threadId, runId)` memory that outlives individual live subscriptions and
 * component mounts. Once a Run has shown its own progress or action, it never regresses to
 * doko's dispatch reply or initial "Thinking" until a new `runId` begins.
 */
interface RunProgressMemory {
  readonly threadId: string;
  readonly runId: string;
  hasTaskProgress: boolean;
  lastTaskLabel: string;
  lastActivity: HomeTaskPeekActivity | null;
  startedAtMs: number;
  lastActivityMs: number;
}

/**
 * Bounded O(1) live state per active `(threadId, runId)` shared across Home rows, Matter dialogs,
 * and Home hover peek cards. Never retains full conversation history in memory.
 */
interface SharedLiveRunEntry {
  readonly key: string;
  readonly threadId: string;
  readonly runId: string;
  readonly tailMessages: Map<string, ConversationMessage>;
  /** Subagent calls still running, kept apart from the tail window that may drop them. */
  readonly runningSubagentCalls: Set<string>;
  startedAtMs: number;
  lastActivityMs: number;
  /** When the live stream last delivered anything. */
  receivedAtMs: number;
  readonly listeners: Set<() => void>;
  translate: DokodTranslateFn;
  controller: AbortController | null;
  unsubscribe: (() => void) | null;
  releaseTimer: ReturnType<typeof setTimeout> | null;
}

const hubsByWorkbench = new WeakMap<AgentWorkbenchService, Map<string, SharedLiveRunEntry>>();
const memoriesByWorkbench = new WeakMap<AgentWorkbenchService, Map<string, RunProgressMemory>>();

function hubFor(workbench: AgentWorkbenchService): Map<string, SharedLiveRunEntry> {
  let hub = hubsByWorkbench.get(workbench);
  if (!hub) {
    hub = new Map();
    hubsByWorkbench.set(workbench, hub);
  }
  return hub;
}

function memoryMapFor(workbench: AgentWorkbenchService): Map<string, RunProgressMemory> {
  let map = memoriesByWorkbench.get(workbench);
  if (!map) {
    map = new Map();
    memoriesByWorkbench.set(workbench, map);
  }
  return map;
}

function parseTimestampMs(value: string | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function parseBigIntSafe(value: string | undefined): bigint {
  if (!value) return 0n;
  try {
    return BigInt(value);
  } catch {
    return 0n;
  }
}

function messageTimestampMs(message: ConversationMessage): number {
  const candidates = [message.updatedAtUnixMs, message.occurredAtUnixMs, message.createdAtUnixMs];
  let best = 0;
  for (const raw of candidates) {
    if (!raw) continue;
    const ms = Number(raw);
    if (Number.isFinite(ms) && ms > best) best = ms;
  }
  return best;
}

function sortMessagesByOrdinal(messages: Iterable<ConversationMessage>): ConversationMessage[] {
  return [...messages].sort((a, b) => {
    const diff = parseBigIntSafe(a.ordinal) - parseBigIntSafe(b.ordinal);
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  });
}

function orderedTailMessages(entry: SharedLiveRunEntry): ConversationMessage[] {
  return sortMessagesByOrdinal(entry.tailMessages.values());
}

/**
 * Cold-start recovery after a page refresh that lands in the gap between two tool calls:
 * falls back to the newest settled tool call formatted by the same `describeTaskPeekToolAction`
 * helper used by the left TaskPeekCard.
 */
function recoverSettledToolActivity(
  ordered: readonly ConversationMessage[],
  runId: string,
  t: DokodTranslateFn,
): HomeTaskPeekActivity | null {
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const m = ordered[i]!;
    if (
      m.runId !== runId ||
      m.role !== "assistant" ||
      m.child ||
      m.notice ||
      m.semantics?.memorySync ||
      m.kind !== "tool_call"
    ) {
      continue;
    }
    if (m.status === "completed" && isReplySkipToolCall(m.agentItem?.item)) continue;
    const text = describeTaskPeekToolAction(m, t)?.trim();
    if (text) {
      return {
        runId,
        ordinal: parseBigIntSafe(m.ordinal),
        version: parseBigIntSafe(m.version),
        text,
      };
    }
  }
  return null;
}

function seedRunMemoryFromCachedSnapshots(
  workbench: AgentWorkbenchService,
  memory: RunProgressMemory,
  translate: DokodTranslateFn,
): void {
  const loaded = workbench.peekLoadedThread(memory.threadId)?.store;
  const prefetched = workbench.peekPrefetchedSnapshot(memory.threadId);
  const byId = new Map<string, ConversationMessage>();

  for (const cached of [loaded, prefetched]) {
    if (!cached || cached.thread.id !== memory.threadId) continue;
    const progressRunId = cached.thread.progress?.runId;
    if (!progressRunId || progressRunId === memory.runId) {
      const startMs = parseTimestampMs(cached.thread.progress?.runStartedAt);
      if (startMs > 0 && memory.startedAtMs === 0) memory.startedAtMs = startMs;
      const actMs = parseTimestampMs(cached.thread.progress?.lastActivityAt);
      if (actMs > memory.lastActivityMs) memory.lastActivityMs = actMs;
    }
    for (const message of cached.messages) {
      if (message.runId !== memory.runId || message.child || message.semantics?.memorySync) {
        continue;
      }
      const msgTs = messageTimestampMs(message);
      if (msgTs > memory.lastActivityMs) memory.lastActivityMs = msgTs;
      const prev = byId.get(message.id);
      if (!prev || parseBigIntSafe(message.version) > parseBigIntSafe(prev.version)) {
        byId.set(message.id, message);
      }
    }
  }

  if (byId.size === 0) return;
  let ordered = sortMessagesByOrdinal(byId.values());
  if (ordered.length > MAX_HUB_TAIL_MESSAGES) {
    ordered = ordered.slice(ordered.length - MAX_HUB_TAIL_MESSAGES);
  }

  const describeTool = (m: ConversationMessage) => describeTaskPeekToolAction(m, translate);
  const activity =
    latestHomeTaskProgress(ordered, memory.runId, describeTool) ??
    recoverSettledToolActivity(ordered, memory.runId, translate);
  if (activity) {
    memory.lastActivity = retainHomeTaskPeekActivity(memory.lastActivity, activity);
    memory.hasTaskProgress = true;
    memory.lastTaskLabel = memory.lastActivity?.text || activity.text;
  }
}

function getOrCreateRunMemory(
  workbench: AgentWorkbenchService,
  threadId: string,
  runId: string,
  translate: DokodTranslateFn,
): RunProgressMemory | null {
  if (!threadId || !runId) return null;
  const map = memoryMapFor(workbench);
  const key = `${threadId}:${runId}`;
  const existing = map.get(key);
  if (existing) {
    map.delete(key);
    map.set(key, existing);
    return existing;
  }

  // A new Run started for this thread: discard older remembered runs for the same thread.
  for (const [k, item] of map) {
    if (item.threadId === threadId) {
      map.delete(k);
    }
  }

  const memory: RunProgressMemory = {
    threadId,
    runId,
    hasTaskProgress: false,
    lastTaskLabel: "",
    lastActivity: null,
    startedAtMs: 0,
    lastActivityMs: 0,
  };
  seedRunMemoryFromCachedSnapshots(workbench, memory, translate);
  map.set(key, memory);
  while (map.size > MAX_REMEMBERED_RUNS) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  return memory;
}

function trimTailWindow(entry: SharedLiveRunEntry): void {
  if (entry.tailMessages.size <= MAX_HUB_TAIL_MESSAGES) return;
  const ordered = orderedTailMessages(entry);
  const dropCount = ordered.length - MAX_HUB_TAIL_MESSAGES;
  for (let i = 0; i < dropCount; i += 1) {
    entry.tailMessages.delete(ordered[i]!.id);
  }
}

function isRunningSubagentCall(message: ConversationMessage): boolean {
  const subagent = message.agentItem?.subagent;
  if (!subagent && !message.agentItem?.item?.subagentCall) return false;
  return (
    isRunningActivityStatus(message.status) ||
    subagent?.state === "SUBAGENT_STATE_RUNNING" ||
    subagent?.state === "SUBAGENT_STATE_WAITING"
  );
}

function ingestRunMessage(
  entry: SharedLiveRunEntry,
  message: ConversationMessage,
  isLiveChange: boolean,
): boolean {
  if (message.runId !== entry.runId || message.semantics?.memorySync) return false;
  let changed = false;

  const msgTs = messageTimestampMs(message);
  const activityTs = isLiveChange ? Math.max(msgTs, Date.now()) : msgTs;
  if (activityTs > entry.lastActivityMs) {
    entry.lastActivityMs = activityTs;
    changed = true;
  }
  // A subagent's own steps count as activity but are not the task's progress.
  if (message.child) return changed;

  const prev = entry.tailMessages.get(message.id);
  if (prev && parseBigIntSafe(message.version) <= parseBigIntSafe(prev.version)) {
    return changed;
  }
  entry.tailMessages.set(message.id, message);
  if (isRunningSubagentCall(message)) entry.runningSubagentCalls.add(message.id);
  else entry.runningSubagentCalls.delete(message.id);
  trimTailWindow(entry);
  return true;
}

function notifyEntry(entry: SharedLiveRunEntry): void {
  for (const listener of entry.listeners) {
    listener();
  }
}

function subscribeSharedRunProgress(
  workbench: AgentWorkbenchService,
  threadId: string,
  runId: string,
  translate: DokodTranslateFn,
  memory: RunProgressMemory | null,
  listener: () => void,
): { readonly entry: SharedLiveRunEntry; readonly release: () => void } {
  const hub = hubFor(workbench);
  const key = `${threadId}:${runId}`;
  let entry = hub.get(key);

  if (entry) {
    entry.translate = translate;
    if (entry.releaseTimer !== null) {
      clearTimeout(entry.releaseTimer);
      entry.releaseTimer = null;
    }
  } else {
    entry = {
      key,
      threadId,
      runId,
      tailMessages: new Map(),
      runningSubagentCalls: new Set(),
      startedAtMs: memory?.startedAtMs ?? 0,
      lastActivityMs: memory?.lastActivityMs ?? 0,
      receivedAtMs: 0,
      listeners: new Set(),
      translate,
      controller: null,
      unsubscribe: null,
      releaseTimer: null,
    };
    hub.set(key, entry);

    // Seed from any already-loaded thread snapshot (trimmed to MAX_HUB_TAIL_MESSAGES).
    const loaded = workbench.peekLoadedThread(threadId)?.store;
    const prefetched = workbench.peekPrefetchedSnapshot(threadId);
    for (const cached of [loaded, prefetched]) {
      if (!cached || cached.thread.id !== threadId) continue;
      for (const message of cached.messages) {
        ingestRunMessage(entry, message, false);
      }
    }

    const controller = new AbortController();
    entry.controller = controller;
    const activeEntry = entry;
    /** Until the first snapshot of a stream: the subagent calls that may have ended before it. */
    let unconfirmedCalls: Set<string> | null = new Set(entry.runningSubagentCalls);
    const connect = () => workbench.subscribeThreadLive(
      threadId,
      {
        onSnapshot(snapshot) {
          if (controller.signal.aborted) return;
          const snapshotRunId = snapshot.thread.progress?.runId;
          if (snapshotRunId && snapshotRunId !== runId) return;
          activeEntry.receivedAtMs = Date.now();
          let updated = false;
          const snapStartMs = parseTimestampMs(snapshot.thread.progress?.runStartedAt);
          if (snapStartMs > 0 && snapStartMs !== activeEntry.startedAtMs) {
            activeEntry.startedAtMs = snapStartMs;
            if (memory) memory.startedAtMs = snapStartMs;
            updated = true;
          }
          const snapActMs = parseTimestampMs(snapshot.thread.progress?.lastActivityAt);
          if (snapActMs > activeEntry.lastActivityMs) {
            activeEntry.lastActivityMs = snapActMs;
            if (memory && snapActMs > memory.lastActivityMs) memory.lastActivityMs = snapActMs;
            updated = true;
          }
          for (const message of snapshot.messages) {
            if (ingestRunMessage(activeEntry, message, false)) updated = true;
          }
          if (unconfirmedCalls) {
            for (const message of snapshot.messages) unconfirmedCalls.delete(message.id);
            for (const id of unconfirmedCalls) activeEntry.runningSubagentCalls.delete(id);
            unconfirmedCalls = null;
            // A tool that ran and ended before the stream can be newer than any other progress.
            const ordered = orderedTailMessages(activeEntry);
            const known = retainHomeTaskPeekActivity(
              memory?.lastActivity ?? null,
              latestHomeTaskProgress(ordered, runId, (m) => describeTaskPeekToolAction(m, activeEntry.translate)),
            );
            const settled = recoverSettledToolActivity(ordered, runId, activeEntry.translate);
            if (memory && known && settled && settled.ordinal > known.ordinal) {
              memory.lastActivity = settled;
              memory.hasTaskProgress = true;
              memory.lastTaskLabel = settled.text;
              updated = true;
            }
          }
          if (memory && activeEntry.lastActivityMs > memory.lastActivityMs) {
            memory.lastActivityMs = activeEntry.lastActivityMs;
          }
          if (updated) notifyEntry(activeEntry);
        },
        onChanges(incoming) {
          if (controller.signal.aborted) return;
          activeEntry.receivedAtMs = Date.now();
          let updated = false;
          for (const change of incoming) {
            if (change.message) unconfirmedCalls?.delete(change.message.id);
            if (change.message && ingestRunMessage(activeEntry, change.message, true)) {
              updated = true;
            }
          }
          if (memory && activeEntry.lastActivityMs > memory.lastActivityMs) {
            memory.lastActivityMs = activeEntry.lastActivityMs;
          }
          if (updated) notifyEntry(activeEntry);
        },
        onError() {
          // Keep last known bounded progress and elapsed time if the live stream drops.
        },
      },
      controller.signal,
      {
        // Default "full" view reads only the newest `pageSize` root items (descending, summarized),
        // avoiding dialogue mode's ascending 500-item work scan that misses tail events on long runs.
        pageSize: LIVE_SNAPSHOT_PAGE_SIZE,
        maxBodyBytes: LIVE_SNAPSHOT_MAX_BODY_BYTES,
      },
    );
    // A hidden page holds no live stream. The entry stays, and the next stream brings it up to date.
    let disconnect = document.hidden ? undefined : connect();
    const releaseVisibility = observeDocumentVisibility((visible) => {
      disconnect?.();
      unconfirmedCalls = new Set(activeEntry.runningSubagentCalls);
      disconnect = visible ? connect() : undefined;
    });
    entry.unsubscribe = () => {
      releaseVisibility();
      disconnect?.();
    };
  }

  entry.listeners.add(listener);
  const targetEntry = entry;
  const release = () => {
    targetEntry.listeners.delete(listener);
    if (targetEntry.listeners.size > 0 || targetEntry.releaseTimer !== null) return;
    // Brief grace window lets Home <-> Matter dialog transitions reuse the exact same live stream.
    targetEntry.releaseTimer = setTimeout(() => {
      targetEntry.releaseTimer = null;
      if (targetEntry.listeners.size > 0) return;
      targetEntry.controller?.abort();
      targetEntry.unsubscribe?.();
      if (hub.get(key) === targetEntry) {
        hub.delete(key);
      }
    }, HUB_HANDOFF_GRACE_MS);
  };

  return { entry: targetEntry, release };
}

/**
 * Resolves live progress monotonically for `(threadId, runId)` using the exact same
 * `latestHomeTaskProgress` + `describeTaskPeekToolAction` + `retainHomeTaskPeekActivity`
 * rules as the left TaskPeekCard:
 * 1. Latest ordinal across active todo step, running tool call (specific command/file/tool via
 *    `describeTaskPeekToolAction`), and non-final commentary; retained across tool gaps until a
 *    newer ordinal arrives.
 * 2. Verified current-round doko reply (with doko's avatar, Home row only, strictly before any
 *    task progress).
 * 3. Initial "Thinking" fallback when genuinely nothing has started yet.
 */
function resolveEntryCandidate(
  memory: RunProgressMemory | null,
  entry: SharedLiveRunEntry | null,
  externalLabel: string,
  dokoReply: string,
  t: DokodTranslateFn,
): LiveLabelCandidate {
  const matchingEntry =
    entry && (!memory || (entry.threadId === memory.threadId && entry.runId === memory.runId))
      ? entry
      : null;
  const ordered =
    matchingEntry && matchingEntry.tailMessages.size > 0 ? orderedTailMessages(matchingEntry) : [];
  const describeTool = (m: ConversationMessage) => describeTaskPeekToolAction(m, t);
  const observed =
    matchingEntry && ordered.length > 0
      ? latestHomeTaskProgress(ordered, matchingEntry.runId, describeTool)
      : null;

  // 1a. Monotonic retention matching TaskPeekCard (holds last command/tool/commentary across gaps).
  const retained = retainHomeTaskPeekActivity(memory?.lastActivity ?? null, observed);
  if (retained?.text) {
    if (memory) {
      memory.lastActivity = retained;
      memory.hasTaskProgress = true;
      memory.lastTaskLabel = retained.text;
    }
    return { text: retained.text, speaker: "agent", isFallback: false };
  }

  // 1b. Snapshot-provided task progress (bg task / todoProgress / currentRun reply) before live stream arrives.
  const external = externalLabel.trim();
  if (external) {
    if (memory) {
      memory.hasTaskProgress = true;
      memory.lastTaskLabel = external;
    }
    return { text: external, speaker: "agent", isFallback: false };
  }

  // 1c. Remembered task progress across unmount/scroll/resubscribe.
  if (memory?.hasTaskProgress && memory.lastTaskLabel) {
    return { text: memory.lastTaskLabel, speaker: "agent", isFallback: false };
  }

  // 1d. Cold page refresh landing in a gap between tool calls: recover newest settled tool.
  if (matchingEntry && ordered.length > 0) {
    const recovered = recoverSettledToolActivity(ordered, matchingEntry.runId, t);
    if (recovered?.text) {
      if (memory) {
        memory.lastActivity = recovered;
        memory.hasTaskProgress = true;
        memory.lastTaskLabel = recovered.text;
      }
      return { text: recovered.text, speaker: "agent", isFallback: false };
    }
  }

  // 2. Verified current-round doko reply (attributed to doko's avatar, strictly before task actions)
  const trimmedDoko = dokoReply.trim();
  if (trimmedDoko) {
    return { text: trimmedDoko, speaker: "doko", isFallback: false };
  }

  // 3. Initial thinking fallback
  return {
    text: t("assistant.conversation.processing"),
    speaker: "agent",
    isFallback: true,
  };
}

export interface MatterLiveProgressInput {
  readonly threadId: string;
  readonly runId: string;
  readonly startedAt: string;
  readonly lastActivityAt?: string;
  readonly label?: string;
  /** Verified current-round doko dispatch reply for Level 2 fallback (Home row). */
  readonly dokoReply?: string;
  readonly active: boolean;
  readonly subscribeLive?: boolean;
  readonly enableStaleNotice?: boolean;
  /** The task's background work includes a subagent, so a longer silence is normal. */
  readonly waitingOnSubagent?: boolean;
}

/**
 * Self-contained live progress line shared by the Matter progress card and Home active rows.
 * Owns its own 1s timer and shares one bounded O(1) live subscription per `(threadId, runId)`.
 */
export const MatterCardLiveProgress = memo(function MatterCardLiveProgress({
  threadId,
  runId,
  startedAt,
  lastActivityAt = "",
  label = "",
  dokoReply = "",
  agentKey = "",
  showAvatar = false,
  active,
  subscribeLive = true,
  enableStaleNotice = true,
  waitingOnSubagent = false,
  showElapsed = true,
  elapsedAlign = "inline",
  className = "",
}: MatterLiveProgressInput & {
  readonly agentKey?: string;
  readonly showAvatar?: boolean;
  readonly showElapsed?: boolean;
  readonly elapsedAlign?: "inline" | "end";
  readonly className?: string;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const fallbackStartMsRef = useRef(Date.now());
  const runKeyRef = useRef(`${threadId}:${runId}`);
  const startedAtMsRef = useRef(0);
  const lastActivityMsRef = useRef(0);
  const entryRef = useRef<SharedLiveRunEntry | null>(null);
  const labelRef = useRef(label);
  labelRef.current = label;
  const dokoReplyRef = useRef(dokoReply);
  dokoReplyRef.current = dokoReply;
  const waitingOnSubagentRef = useRef(waitingOnSubagent);
  waitingOnSubagentRef.current = waitingOnSubagent;
  /** When the page last came back; the quiet time waits for data newer than this. */
  const resumedAtMsRef = useRef(0);
  /** Since when nobody can see this line, or 0. */
  const awaySinceMsRef = useRef(0);

  const currentMemory = getOrCreateRunMemory(workbench, threadId, runId, t);
  const memoryRef = useRef<RunProgressMemory | null>(currentMemory);
  memoryRef.current = currentMemory;

  const initialCandidate = resolveEntryCandidate(currentMemory, null, label, dokoReply, t);
  const shownRef = useRef<{
    text: string;
    speaker: ProgressSpeaker;
    isFallback: boolean;
    changedAtMs: number;
  }>({
    text: initialCandidate.text,
    speaker: initialCandidate.speaker,
    isFallback: initialCandidate.isFallback,
    changedAtMs: 0,
  });
  const pendingRef = useRef<LiveLabelCandidate | null>(null);
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const parsedStartedMs = parseTimestampMs(startedAt);
  const parsedLastActivityMs = parseTimestampMs(lastActivityAt);
  // Until the effect below subscribes to a new run, the entry still belongs to the previous one.
  const runEntry =
    runKeyRef.current === `${threadId}:${runId}` ? entryRef.current : null;
  startedAtMsRef.current =
    runEntry?.startedAtMs ||
    currentMemory?.startedAtMs ||
    parsedStartedMs ||
    fallbackStartMsRef.current;
  lastActivityMsRef.current = Math.max(
    parsedLastActivityMs,
    runEntry?.lastActivityMs ?? 0,
    currentMemory?.lastActivityMs ?? 0,
    startedAtMsRef.current,
  );

  const formatState = useCallback(
    (
      nowMs: number,
    ): {
      readonly base: string;
      readonly elapsed: string;
      readonly quiet: string;
      readonly speaker: ProgressSpeaker;
    } => {
      const quietMs = enableStaleNotice ? nowMs - lastActivityMsRef.current : 0;
      const waiting =
        waitingOnSubagentRef.current || (entryRef.current?.runningSubagentCalls.size ?? 0) > 0;
      const sinceResumeMs = nowMs - resumedAtMsRef.current;
      const awaitingFreshData =
        sinceResumeMs >= 0 &&
        sinceResumeMs < FRESH_DATA_WAIT_MS &&
        (entryRef.current?.receivedAtMs ?? 0) < resumedAtMsRef.current;
      const quiet =
        !awaitingFreshData && quietMs >= (waiting ? WAITING_STALE_MS : MATTER_PROGRESS_STALE_MS)
          ? t("assistant.matters.stillRunningNoActivity", { minutes: Math.floor(quietMs / 60_000) })
          : "";
      const base = shownRef.current.text || t("assistant.conversation.processing");
      if (!showElapsed) {
        return {
          base,
          elapsed: "",
          quiet,
          speaker: shownRef.current.speaker,
        };
      }
      const elapsed =
        formatTaskElapsed(Math.max(0, nowMs - startedAtMsRef.current), t, {
          minOneSecond: true,
        }) ?? "";
      return {
        base,
        elapsed,
        quiet,
        speaker: shownRef.current.speaker,
      };
    },
    [enableStaleNotice, showElapsed, t],
  );

  const [rendered, setRendered] = useState(() => formatState(Date.now()));

  const syncDisplay = useCallback(() => {
    const next = formatState(Date.now());
    setRendered((prev) =>
      prev.base === next.base &&
      prev.elapsed === next.elapsed &&
      prev.quiet === next.quiet &&
      prev.speaker === next.speaker
        ? prev
        : next,
    );
  }, [formatState]);

  const clearThrottleTimer = useCallback(() => {
    if (throttleTimerRef.current !== null) {
      clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }
  }, []);

  const commitCandidate = useCallback(
    (candidate: LiveLabelCandidate, immediate = false) => {
      // Never regress once this Run has shown its own progress or action.
      if (
        memoryRef.current?.hasTaskProgress &&
        (candidate.speaker === "doko" || candidate.isFallback)
      ) {
        return;
      }
      const nowMs = Date.now();
      const current = shownRef.current;
      if (candidate.text === current.text && candidate.speaker === current.speaker) {
        pendingRef.current = null;
        clearThrottleTimer();
        return;
      }
      const canUpdateImmediately =
        immediate ||
        current.changedAtMs === 0 ||
        (current.isFallback && !candidate.isFallback) ||
        (current.speaker === "doko" && candidate.speaker === "agent" && !candidate.isFallback) ||
        nowMs - current.changedAtMs >= MATTER_PROGRESS_TEXT_THROTTLE_MS;

      const applyCommitted = (next: LiveLabelCandidate, committedAtMs: number) => {
        shownRef.current = {
          text: next.text,
          speaker: next.speaker,
          isFallback: next.isFallback,
          changedAtMs: committedAtMs,
        };
      };

      if (canUpdateImmediately) {
        clearThrottleTimer();
        pendingRef.current = null;
        applyCommitted(candidate, nowMs);
        syncDisplay();
        return;
      }

      pendingRef.current = candidate;
      if (throttleTimerRef.current === null) {
        const waitMs = Math.max(0, MATTER_PROGRESS_TEXT_THROTTLE_MS - (nowMs - current.changedAtMs));
        throttleTimerRef.current = setTimeout(() => {
          throttleTimerRef.current = null;
          const queued = pendingRef.current;
          pendingRef.current = null;
          if (!queued) return;
          applyCommitted(queued, Date.now());
          syncDisplay();
        }, waitMs);
      }
    },
    [clearThrottleTimer, syncDisplay],
  );

  useEffect(() => {
    syncDisplay();
  }, [lastActivityAt, startedAt, syncDisplay]);

  useEffect(() => {
    if (!active) return;
    // At most one wait per AWAY_MS, so a flapping connection cannot hide the quiet time for good.
    const markResumed = () => {
      const nowMs = Date.now();
      if (document.hidden || Math.abs(nowMs - resumedAtMsRef.current) < AWAY_MS) return;
      resumedAtMsRef.current = nowMs;
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    const resume = () => {
      const awayMs = awaySinceMsRef.current > 0 ? Date.now() - awaySinceMsRef.current : 0;
      awaySinceMsRef.current = 0;
      if (awayMs >= AWAY_MS) markResumed();
      syncDisplay();
      let lastTickMs = Date.now();
      timer = setInterval(() => {
        const nowMs = Date.now();
        // A visible page only skips this many ticks when the computer slept.
        if (nowMs - lastTickMs >= AWAY_MS) markResumed();
        lastTickMs = nowMs;
        syncDisplay();
      }, ELAPSED_TICK_MS);
    };
    const pause = () => {
      clearInterval(timer);
      timer = undefined;
      awaySinceMsRef.current ||= Date.now();
    };
    if (document.hidden) pause();
    else resume();
    const releaseVisibility = observeDocumentVisibility((visible) => {
      pause();
      if (visible) resume();
    });
    const releaseRealtime = subscribeKey(
      workbench.store,
      "realtime",
      (state) => {
        if (state !== "ready") return;
        markResumed();
        syncDisplay();
      },
      true,
    );
    return () => {
      pause();
      releaseVisibility();
      releaseRealtime();
    };
  }, [active, syncDisplay, workbench]);

  useEffect(() => {
    commitCandidate(
      resolveEntryCandidate(memoryRef.current, entryRef.current, label, dokoReply, t),
    );
  }, [commitCandidate, dokoReply, label, t]);

  useEffect(() => {
    clearThrottleTimer();
    pendingRef.current = null;
    entryRef.current = null;
    const nextRunKey = `${threadId}:${runId}`;
    if (runKeyRef.current !== nextRunKey) {
      runKeyRef.current = nextRunKey;
      fallbackStartMsRef.current = Date.now();
    }
    const memory = getOrCreateRunMemory(workbench, threadId, runId, t);
    memoryRef.current = memory;
    if (memory) {
      if (memory.startedAtMs > 0) startedAtMsRef.current = memory.startedAtMs;
      if (memory.lastActivityMs > lastActivityMsRef.current) {
        lastActivityMsRef.current = memory.lastActivityMs;
      }
    }
    const seeded = resolveEntryCandidate(memory, null, labelRef.current, dokoReplyRef.current, t);
    shownRef.current = {
      text: seeded.text,
      speaker: seeded.speaker,
      isFallback: seeded.isFallback,
      changedAtMs: 0,
    };

    if (!subscribeLive || !active || !threadId || !runId) {
      syncDisplay();
      return () => {
        clearThrottleTimer();
      };
    }

    const syncFromEntry = (immediate = false) => {
      const currentEntry = entryRef.current;
      if (!currentEntry) return;
      if (currentEntry.startedAtMs > 0) {
        startedAtMsRef.current = currentEntry.startedAtMs;
      }
      if (currentEntry.lastActivityMs > lastActivityMsRef.current) {
        lastActivityMsRef.current = currentEntry.lastActivityMs;
      }
      commitCandidate(
        resolveEntryCandidate(memory, currentEntry, labelRef.current, dokoReplyRef.current, t),
        immediate || shownRef.current.changedAtMs === 0,
      );
      syncDisplay();
    };

    const { entry, release } = subscribeSharedRunProgress(
      workbench,
      threadId,
      runId,
      t,
      memory,
      () => syncFromEntry(false),
    );
    entryRef.current = entry;
    syncFromEntry(true);

    return () => {
      entryRef.current = null;
      release();
      clearThrottleTimer();
    };
  }, [active, clearThrottleTimer, commitCandidate, runId, subscribeLive, syncDisplay, t, threadId, workbench]);

  const avatarNode = showAvatar
    ? rendered.speaker === "doko" ? (
        <span
          className="dokod-matter-row__line-avatar"
          data-agent="doko"
          aria-hidden="true"
        >
          <AssistantProfileAvatar
            size={12}
            viewBoxMode="tight"
            animated={false}
            followPointer={false}
          />
        </span>
      ) : agentKey ? (
        <span
          className="dokod-matter-row__line-avatar"
          data-agent={normalizeAgentKey(agentKey)}
          aria-hidden="true"
        >
          {normalizeAgentKey(agentKey) === "codex" ? (
            <AgentMonoIcon agentKey={agentKey} label="" size={12} />
          ) : (
            <AgentAvatar agentKey={agentKey} label="" size={12} />
          )}
        </span>
      ) : null
    : null;

  const fullTitle = [rendered.base, rendered.elapsed, rendered.quiet].filter(Boolean).join(" ");
  const quietNode = rendered.quiet ? (
    <span className="dokod-matter-live-progress__quiet tabular-nums">{rendered.quiet}</span>
  ) : null;

  return (
    <>
      {avatarNode}
      {showElapsed ? (
        <OverflowTooltip
          label={fullTitle}
          targetSelector=".dokod-matter-live-progress__text, .dokod-matter-live-progress__quiet"
        >
          <span
            className={className ? `dokod-matter-live-progress ${className}` : "dokod-matter-live-progress"}
            data-elapsed-align={elapsedAlign}
          >
            <span className="dokod-matter-live-progress__text">{rendered.base}</span>
            {elapsedAlign === "end" ? quietNode : null}
            {rendered.elapsed ? (
              <span className="dokod-matter-live-progress__elapsed tabular-nums">
                {rendered.elapsed}
              </span>
            ) : null}
            {elapsedAlign === "end" ? null : quietNode}
          </span>
        </OverflowTooltip>
      ) : (
        <>
          {/* The clamped parent has two lines: the quiet time keeps one of them. */}
          <OverflowTooltip label={fullTitle}>
            <span
              className={rendered.quiet ? "block min-w-0 truncate" : className || "dokod-clamp-text min-w-0"}
            >
              <SoftWrapText text={rendered.base} />
            </span>
          </OverflowTooltip>
          {quietNode}
        </>
      )}
    </>
  );
});
