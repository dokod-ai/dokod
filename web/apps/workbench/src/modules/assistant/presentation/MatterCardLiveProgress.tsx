import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import type { ConversationMessage } from "@dokod/sdk";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { AgentAvatar, normalizeAgentKey } from "../../../shared/chat/agentArtwork";
import { AgentMonoIcon } from "../../../shared/chat/AgentMonoIcon";
import { describeTaskPeekToolAction } from "../../../shared/chat/ToolResult";
import { isReplySkipToolCall } from "../../../shared/chat/toolPresentation";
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

/** Quiet duration before surfacing that the task has had no new activity while still running. */
export const MATTER_PROGRESS_STALE_MS = 3 * 60 * 1000;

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
  startedAtMs: number;
  lastActivityMs: number;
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

function ingestRunMessage(
  entry: SharedLiveRunEntry,
  message: ConversationMessage,
  isLiveChange: boolean,
): boolean {
  if (message.runId !== entry.runId || message.child || message.semantics?.memorySync) {
    return false;
  }
  let changed = false;

  const msgTs = messageTimestampMs(message);
  const activityTs = isLiveChange ? Math.max(msgTs, Date.now()) : msgTs;
  if (activityTs > entry.lastActivityMs) {
    entry.lastActivityMs = activityTs;
    changed = true;
  }

  const prev = entry.tailMessages.get(message.id);
  if (prev && parseBigIntSafe(message.version) <= parseBigIntSafe(prev.version)) {
    return changed;
  }
  entry.tailMessages.set(message.id, message);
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
      startedAtMs: memory?.startedAtMs ?? 0,
      lastActivityMs: memory?.lastActivityMs ?? 0,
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
    entry.unsubscribe = workbench.subscribeThreadLive(
      threadId,
      {
        onSnapshot(snapshot) {
          if (controller.signal.aborted) return;
          const snapshotRunId = snapshot.thread.progress?.runId;
          if (snapshotRunId && snapshotRunId !== runId) return;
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
          if (memory && activeEntry.lastActivityMs > memory.lastActivityMs) {
            memory.lastActivityMs = activeEntry.lastActivityMs;
          }
          if (updated) notifyEntry(activeEntry);
        },
        onChanges(incoming) {
          if (controller.signal.aborted) return;
          let updated = false;
          for (const change of incoming) {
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
  startedAtMsRef.current =
    entryRef.current?.startedAtMs ||
    currentMemory?.startedAtMs ||
    parsedStartedMs ||
    fallbackStartMsRef.current;
  lastActivityMsRef.current = Math.max(
    parsedLastActivityMs,
    entryRef.current?.lastActivityMs ?? 0,
    currentMemory?.lastActivityMs ?? 0,
    startedAtMsRef.current,
  );

  const formatState = useCallback(
    (
      nowMs: number,
    ): { readonly base: string; readonly elapsed: string; readonly speaker: ProgressSpeaker } => {
      if (enableStaleNotice) {
        const quietMs = Math.max(0, nowMs - lastActivityMsRef.current);
        if (quietMs >= MATTER_PROGRESS_STALE_MS) {
          const minutes = Math.max(1, Math.floor(quietMs / 60_000));
          return {
            base: t("assistant.matters.stillRunningNoActivity", { minutes }),
            elapsed: "",
            speaker: "agent",
          };
        }
      }
      const base = shownRef.current.text || t("assistant.conversation.processing");
      if (!showElapsed) {
        return {
          base,
          elapsed: "",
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
        speaker: shownRef.current.speaker,
      };
    },
    [enableStaleNotice, showElapsed, t],
  );

  const [rendered, setRendered] = useState(() => formatState(Date.now()));

  const syncDisplay = useCallback(() => {
    const next = formatState(Date.now());
    setRendered((prev) =>
      prev.base === next.base && prev.elapsed === next.elapsed && prev.speaker === next.speaker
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
    syncDisplay();
    const timer = setInterval(syncDisplay, ELAPSED_TICK_MS);
    return () => clearInterval(timer);
  }, [active, syncDisplay]);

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

  const fullTitle = rendered.elapsed ? `${rendered.base} ${rendered.elapsed}` : rendered.base;

  return (
    <>
      {avatarNode}
      {showElapsed ? (
        <span
          className={className ? `dokod-matter-live-progress ${className}` : "dokod-matter-live-progress"}
          data-elapsed-align={elapsedAlign}
          title={fullTitle}
        >
          <span className="dokod-matter-live-progress__text">{rendered.base}</span>
          {rendered.elapsed ? (
            <span className="dokod-matter-live-progress__elapsed tabular-nums">
              {rendered.elapsed}
            </span>
          ) : null}
        </span>
      ) : (
        <span className={className || "dokod-clamp-text min-w-0"} title={fullTitle}>
          <SoftWrapText text={rendered.base} />
        </span>
      )}
    </>
  );
});
