import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { DokodTranscriptMessage, Transcript, TranscriptRun } from "./conversation";
import {
  TIME_SEPARATOR_GAP_MS,
  backupReplayInputId,
  messageUnixMs,
  parseRunStartMs,
  userMessageIdentity,
  type Attachment,
  type ConversationMessagesProps,
  type ExecutionBoundaryChange,
} from "./ConversationMessagesContext";
import {
  ACTIVE_RUN_STATES,
  SETTLED_RUN_STATES,
  indexRunMessages,
  isMemorySync,
  isMinimalFoldableWork,
  isSystemNoticeMessage,
  isWork,
  runLayout,
} from "./ConversationRunViews";
import { continuedReplyIds } from "./replySpacing";
import { isGroupableToolMessage } from "./ToolResult";

export type ConversationMessageRow =
  | { kind: "message"; index: number; key: string }
  | {
      kind: "tool-group";
      indices: number[];
      messages: readonly DokodTranscriptMessage[];
      key: string;
    }
  | {
      kind: "run-fold";
      runId: string;
      collapsible: boolean;
      timestampMs: number;
      key: string;
    }
  | {
      kind: "working-header";
      runId: string;
      startedAtMs: number;
      workMessages: readonly DokodTranscriptMessage[];
      key: string;
    }
  | {
      kind: "live-work";
      runId: string;
      indices: number[];
      messages: readonly DokodTranscriptMessage[];
      key: string;
    }
  | {
      kind: "memory-sync";
      runId: string;
      indices: number[];
      messages: readonly DokodTranscriptMessage[];
      key: string;
    };

type TranscriptRowsOptions = Pick<
  ConversationMessagesProps,
  | "runAttachments"
  | "historyFocused"
  | "hideSettledRunWork"
  | "hideSettledRunDuration"
  | "renderExecutionBoundary"
  | "renderRunAttribution"
  | "timeSeparators"
  | "replyGroupById"
> & {
  runEntries: Transcript["runs"];
  messages: readonly DokodTranscriptMessage[];
  activeRun: TranscriptRun | undefined;
  activeRunHasVisibleReply: boolean;
  pendingBeforeReplyRunId: string | undefined;
  effectivePreparingInputId: Transcript["preparingInputId"];
  minimal: boolean;
  compactCommandRunIds: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
};

export function useTranscriptRows({
  runEntries,
  messages,
  activeRun,
  activeRunHasVisibleReply,
  pendingBeforeReplyRunId,
  effectivePreparingInputId,
  minimal,
  compactCommandRunIds,
  expanded,
  runAttachments,
  historyFocused,
  hideSettledRunWork,
  hideSettledRunDuration,
  renderExecutionBoundary,
  renderRunAttribution,
  timeSeparators,
  replyGroupById,
}: TranscriptRowsOptions) {
  const runs = useMemo(() => new Map(runEntries.map(({ run }) => [run.id, run])), [runEntries]);
  const anchors = useMemo(() => indexRunMessages(messages), [messages]);
  const previousInReply = useRef(new Map<number, Attachment[]>());
  const layout = useMemo(() => {
    const next = runLayout(
      messages,
      anchors,
      runs,
      runAttachments,
      previousInReply.current,
      pendingBeforeReplyRunId,
      Boolean(historyFocused),
    );
    previousInReply.current = next.inReplyAt;
    return next;
  }, [messages, anchors, runs, runAttachments, pendingBeforeReplyRunId, historyFocused]);
  const work = useMemo(() => {
    const firstAssistant = new Map<string, number>();
    const collapsible = new Set<string>();
    messages.forEach((m, index) => {
      if (m.role === "user") return;
      if (m.role === "assistant" && !firstAssistant.has(m.runId)) {
        firstAssistant.set(m.runId, index);
      }
      const runState = layout.runs.get(m.runId)?.state;
      if (minimal) {
        if (
          isMinimalFoldableWork(m, compactCommandRunIds) &&
          runState !== undefined &&
          SETTLED_RUN_STATES.has(runState)
        ) {
          collapsible.add(m.runId);
        }
      } else if (
        m.role === "assistant" &&
        isWork(m) &&
        !m.revealed &&
        layout.lastReply.has(m.runId) &&
        runState === "completed"
      ) {
        collapsible.add(m.runId);
      }
    });
    return { firstAssistant, collapsible };
  }, [messages, layout, minimal, compactCommandRunIds]);
  const prevRowMessagesRef = useRef(new Map<string, readonly DokodTranscriptMessage[]>());
  const rows = useMemo<ConversationMessageRow[]>(() => {
    const prevRowMessages = prevRowMessagesRef.current;
    const nextRowMessages = new Map<string, readonly DokodTranscriptMessage[]>();
    const stabilizeRowMessages = (
      key: string,
      next: readonly DokodTranscriptMessage[],
    ): readonly DokodTranscriptMessage[] => {
      const prev = prevRowMessages.get(key);
      if (
        prev &&
        prev.length === next.length &&
        prev.every((item, idx) => item === next[idx])
      ) {
        nextRowMessages.set(key, prev);
        return prev;
      }
      nextRowMessages.set(key, next);
      return next;
    };
    const result: ConversationMessageRow[] = [];
    const usedKeys = new Set<string>();
    const claimKey = (candidate: string, fallback: string) => {
      const key = !usedKeys.has(candidate) ? candidate : fallback;
      usedKeys.add(key);
      return key;
    };
    const prevToolGroupKeyByMsgId = new Map<string, string>();
    for (const [prevKey, prevMsgs] of prevRowMessages) {
      if (prevKey.startsWith("live-work:") || prevKey.startsWith("memory-sync:")) continue;
      for (const prevMsg of prevMsgs) {
        prevToolGroupKeyByMsgId.set(prevMsg.id, prevKey);
      }
    }
    const inheritedToolGroupKey = (groupMsgs: readonly DokodTranscriptMessage[]): string | undefined => {
      for (const msg of groupMsgs) {
        const prevKey = prevToolGroupKeyByMsgId.get(msg.id);
        if (prevKey && !usedKeys.has(prevKey)) return prevKey;
      }
      return undefined;
    };
    const resolveToolGroupRowKey = (groupMsgs: readonly DokodTranscriptMessage[]) => {
      const firstMsg = groupMsgs[0]!;
      const lastMsg = groupMsgs[groupMsgs.length - 1]!;
      const fallback = `tool-group:${firstMsg.id}:${lastMsg.id}`;
      if (minimal) {
        return claimKey(inheritedToolGroupKey(groupMsgs) ?? `tool-group:${lastMsg.id}`, fallback);
      }
      const run = layout.runs.get(firstMsg.runId);
      if (run && !ACTIVE_RUN_STATES.has(run.state)) {
        return claimKey(inheritedToolGroupKey(groupMsgs) ?? lastMsg.id, fallback);
      }
      return claimKey(`tool-group:${firstMsg.id}`, fallback);
    };
    const isCollapsedRunHeaderPlaceholder = (
      runId: string,
      index: number,
      isHiddenWork: boolean,
    ) => isHiddenWork && work.firstAssistant.get(runId) === index;
    let syncIndices: number[] = [];
    const flushMemorySync = () => {
      if (syncIndices.length === 0) return;
      const first = messages[syncIndices[0]!]!;
      const rowKey = claimKey(
        `memory-sync:${first.id}`,
        `memory-sync:${first.id}:${result.length}`,
      );
      result.push({
        kind: "memory-sync",
        runId: first.runId,
        indices: syncIndices,
        messages: stabilizeRowMessages(
          rowKey,
          syncIndices.map((idx) => messages[idx]!),
        ),
        key: rowKey,
      });
      syncIndices = [];
    };
    const collectMemorySync = (idx: number) => {
      const m = messages[idx]!;
      if (!isMemorySync(m)) {
        flushMemorySync();
        return false;
      }
      const head = syncIndices[0];
      if (head !== undefined && messages[head]!.runId !== m.runId) flushMemorySync();
      syncIndices.push(idx);
      return true;
    };

    if (minimal) {
      const visibleActiveRun = activeRun?.exposure === "reply_only" ? undefined : activeRun;
      const activeRunId = visibleActiveRun?.id ?? null;
      const emittedRunHeaders = new Set<string>();
      let workingHeaderEmitted = false;
      let liveWorkEmitted = false;
      const activeWorkIndices: number[] = [];
      if (activeRunId) {
        messages.forEach((m, idx) => {
          if (
            m.runId === activeRunId &&
            m.role !== "user" &&
            isMinimalFoldableWork(m, compactCommandRunIds) &&
            !layout.before.has(idx) &&
            !layout.at.has(idx)
          ) {
            activeWorkIndices.push(idx);
          }
        });
      }
      const activeWorkSet = new Set(activeWorkIndices);
      const emitActiveHeaderAndLive = (fallbackMsg?: DokodTranscriptMessage) => {
        if (!activeRun || !activeRunId) return;
        const activeWorkMessages = activeWorkIndices.map((idx) => messages[idx]!);
        if (!workingHeaderEmitted) {
          workingHeaderEmitted = true;
          const headerKey = claimKey(
            `working-header:${activeRunId}`,
            `working-header:${activeRunId}:${result.length}`,
          );
          result.push({
            kind: "working-header",
            runId: activeRunId,
            startedAtMs: parseRunStartMs(activeRun, fallbackMsg),
            workMessages: stabilizeRowMessages(headerKey, activeWorkMessages),
            key: headerKey,
          });
        }
        if (!liveWorkEmitted && (activeWorkIndices.length > 0 || !activeRunHasVisibleReply)) {
          liveWorkEmitted = true;
          const rowKey = claimKey(
            `live-work:${activeRunId}`,
            `live-work:${activeRunId}:${result.length}`,
          );
          result.push({
            kind: "live-work",
            runId: activeRunId,
            indices: activeWorkIndices,
            messages: stabilizeRowMessages(rowKey, activeWorkMessages),
            key: rowKey,
          });
        }
      };

      let groupIndices: number[] = [];
      let groupRunId: string | null = null;
      const flushMinimalGroup = () => {
        if (groupIndices.length === 0) {
          groupRunId = null;
          return;
        }
        if (groupIndices.length >= 2) {
          const groupMsgs = groupIndices.map((idx) => messages[idx]!);
          const rowKey = resolveToolGroupRowKey(groupMsgs);
          result.push({
            kind: "tool-group",
            indices: groupIndices,
            messages: stabilizeRowMessages(rowKey, groupMsgs),
            key: rowKey,
          });
        } else {
          const onlyIdx = groupIndices[0]!;
          const onlyMsg = messages[onlyIdx]!;
          result.push({
            kind: "message",
            index: onlyIdx,
            key: claimKey(onlyMsg.id, `${onlyMsg.id}:${onlyIdx}`),
          });
        }
        groupIndices = [];
        groupRunId = null;
      };

      for (let idx = 0; idx < messages.length; idx += 1) {
        const m = messages[idx]!;
        const isAssistantSide = m.role !== "user";
        const run = layout.runs.get(m.runId);
        const isRunActive = Boolean(activeRunId && m.runId === activeRunId);
        const isRunSettled = Boolean(run && SETTLED_RUN_STATES.has(run.state));
        if (isMemorySync(m)) {
          flushMinimalGroup();
          if (isRunActive) emitActiveHeaderAndLive(m);
        }
        if (collectMemorySync(idx)) continue;

        if (isRunActive && isAssistantSide) {
          flushMinimalGroup();
          emitActiveHeaderAndLive(m);
          if (activeWorkSet.has(idx)) {
            continue;
          }
          result.push({
            kind: "message",
            index: idx,
            key: claimKey(userMessageIdentity(m), m.id),
          });
          continue;
        }

        if (
          isAssistantSide &&
          isRunSettled &&
          !hideSettledRunWork &&
          !emittedRunHeaders.has(m.runId)
        ) {
          flushMinimalGroup();
          emittedRunHeaders.add(m.runId);
          const canToggle = work.collapsible.has(m.runId);
          const elapsed = Math.floor(Number(run?.totalElapsedMs || 0) / 1000);
          const showDuration = elapsed > 0 && !hideSettledRunDuration;
          const isStopped =
            run?.state === "interrupted" || run?.state === "canceled";
          if (canToggle || showDuration || isStopped) {
            result.push({
              kind: "run-fold",
              runId: m.runId,
              collapsible: canToggle,
              timestampMs: parseRunStartMs(run, m),
              key: claimKey(
                `run-fold:${m.runId}`,
                `run-fold:${m.runId}:${idx}`,
              ),
            });
          }
        }

        const isFoldable =
          isAssistantSide && isMinimalFoldableWork(m, compactCommandRunIds);
        const isHiddenWork =
          isFoldable &&
          work.collapsible.has(m.runId) &&
          !expanded.has(m.runId);
        const hasAttachments = layout.before.has(idx) || layout.at.has(idx);

        if (isHiddenWork) {
          flushMinimalGroup();
          if (hasAttachments) {
            result.push({
              kind: "message",
              index: idx,
              key: claimKey(`hidden-attach:${m.id}`, `${m.id}:${idx}`),
            });
          }
          continue;
        }

        const canGroupMinimal =
          isAssistantSide &&
          !hasAttachments &&
          (isGroupableToolMessage(m, { includeSubagent: true }) ||
            m.kind === "reasoning");
        if (canGroupMinimal) {
          if (groupRunId !== null && groupRunId !== m.runId) {
            flushMinimalGroup();
          }
          groupRunId = m.runId;
          groupIndices.push(idx);
          continue;
        }

        flushMinimalGroup();
        result.push({
          kind: "message",
          index: idx,
          key: claimKey(userMessageIdentity(m), m.id),
        });
      }
      flushMinimalGroup();
      flushMemorySync();

      if (visibleActiveRun && !workingHeaderEmitted) {
        const activeUserMsg = messages.findLast((m) => m.runId === visibleActiveRun.id);
        emitActiveHeaderAndLive(activeUserMsg);
      } else if (!visibleActiveRun && effectivePreparingInputId) {
        result.push({
          kind: "working-header",
          runId: "__preparing__",
          startedAtMs: Date.now(),
          workMessages: [],
          key: claimKey(
            `working-header:preparing:${effectivePreparingInputId}`,
            "working-header:preparing",
          ),
        });
        result.push({
          kind: "live-work",
          runId: "__preparing__",
          indices: [],
          messages: [],
          key: claimKey(
            `live-work:preparing:${effectivePreparingInputId}`,
            "live-work:preparing",
          ),
        });
      }
      prevRowMessagesRef.current = nextRowMessages;
      return result;
    }

    const visible = messages.flatMap((m, i) =>
      !isWork(m) ||
      m.revealed ||
      !work.collapsible.has(m.runId) ||
      expanded.has(m.runId) ||
      work.firstAssistant.get(m.runId) === i ||
      layout.before.has(i) ||
      layout.at.has(i)
        ? [i]
        : [],
    );
    let currentCalls = 0;
    let currentIndices: number[] = [];
    let pendingBridgeIndices: number[] = [];
    let currentRunId: string | null = null;
    const flushGroup = () => {
      if (currentCalls >= 1 && currentIndices.length > 0) {
        const merged = [...currentIndices, ...pendingBridgeIndices];
        if (merged.length >= 2) {
          const groupMsgs = merged.map((idx) => messages[idx]!);
          const rowKey = resolveToolGroupRowKey(groupMsgs);
          result.push({
            kind: "tool-group",
            indices: merged,
            messages: stabilizeRowMessages(rowKey, groupMsgs),
            key: rowKey,
          });
        } else {
          const idx = merged[0]!;
          result.push({
            kind: "message",
            index: idx,
            key: claimKey(messages[idx]!.id, `${messages[idx]!.id}:${idx}`),
          });
        }
      } else {
        for (const idx of pendingBridgeIndices) {
          result.push({
            kind: "message",
            index: idx,
            key: claimKey(messages[idx]!.id, `${messages[idx]!.id}:${idx}`),
          });
        }
      }
      currentCalls = 0;
      currentIndices = [];
      pendingBridgeIndices = [];
      currentRunId = null;
    };
    for (const idx of visible) {
      const m = messages[idx]!;
      if (isMemorySync(m)) flushGroup();
      if (collectMemorySync(idx)) continue;
      const isHiddenWork =
        work.collapsible.has(m.runId) &&
        isWork(m) &&
        !m.revealed &&
        !expanded.has(m.runId);
      const hasBoundaryAttachments =
        layout.before.has(idx) ||
        layout.at.has(idx) ||
        layout.last.get(m.runId) === idx;
      if (
        !isHiddenWork &&
        !hasBoundaryAttachments &&
        isGroupableToolMessage(m)
      ) {
        if (currentRunId !== null && currentRunId !== m.runId) {
          flushGroup();
        }
        currentRunId = m.runId;
        if (pendingBridgeIndices.length > 0) {
          currentIndices.push(...pendingBridgeIndices);
          pendingBridgeIndices = [];
        }
        currentCalls += 1;
        currentIndices.push(idx);
        continue;
      }
      if (
        !isHiddenWork &&
        !hasBoundaryAttachments &&
        m.kind === "reasoning"
      ) {
        if (currentRunId !== null && currentRunId !== m.runId) {
          flushGroup();
        }
        currentRunId = m.runId;
        pendingBridgeIndices.push(idx);
        continue;
      }
      flushGroup();
      const rowKey =
        isCollapsedRunHeaderPlaceholder(m.runId, idx, isHiddenWork)
          ? claimKey(`run-work-header:${m.runId}`, m.id)
          : claimKey(userMessageIdentity(m), m.id);
      result.push({ kind: "message", index: idx, key: rowKey });
    }
    flushGroup();
    flushMemorySync();
    prevRowMessagesRef.current = nextRowMessages;
    return result;
  }, [
    messages,
    work,
    expanded,
    layout,
    minimal,
    activeRun,
    activeRunHasVisibleReply,
    effectivePreparingInputId,
    hideSettledRunWork,
    hideSettledRunDuration,
    compactCommandRunIds,
  ]);
  const lastRowIndexByRun = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((row, vIndex) => {
      const runId =
        row.kind === "message"
          ? messages[row.index]?.runId
          : row.kind === "tool-group"
            ? messages[row.indices[0]!]?.runId
            : row.runId;
      if (runId && runId !== "__preparing__") {
        map.set(runId, vIndex);
      }
    });
    return map;
  }, [rows, messages]);
  const showExecutionBoundaries = !!renderExecutionBoundary;
  const showRunAttribution = !!renderRunAttribution;
  const { executionBoundaryByIndex, attributionByIndex } = useMemo(() => {
    const boundaries = new Map<number, ExecutionBoundaryChange>();
    const attributions = new Map<number, TranscriptRun>();
    if (!showExecutionBoundaries && !showRunAttribution) {
      return { executionBoundaryByIndex: boundaries, attributionByIndex: attributions };
    }
    const agentKeys = new Set<string>();
    const attributedRuns = new Set<string>();
    let previousRun: TranscriptRun | undefined;
    rows.forEach((row, index) => {
      const message = row.kind === "message" ? messages[row.index] : undefined;
      const runId = row.kind === "message" ? message?.runId
        : row.kind === "tool-group" ? row.messages[0]?.runId : row.runId;
      const nextRun = runId ? layout.runs.get(runId) : undefined;
      if (!nextRun) return;
      if (showExecutionBoundaries && previousRun && previousRun.id !== nextRun.id) {
        const agentChanged = Boolean(previousRun.agentKey && nextRun.agentKey && previousRun.agentKey !== nextRun.agentKey);
        const modelChanged = Boolean(previousRun.model && nextRun.model && previousRun.model !== nextRun.model);
        const computerChanged = Boolean(previousRun.agentComputerId && nextRun.agentComputerId && previousRun.agentComputerId !== nextRun.agentComputerId);
        const workspaceChanged = Boolean(previousRun.workspaceComputerId && nextRun.workspaceComputerId && previousRun.workspaceComputerId !== nextRun.workspaceComputerId);
        // Every automatic move to the backup names its cause as "<cause>_backup". It also applies to
        // later independent inputs; only a replay of the failed message goes on with the same work.
        const resumedOnBackup = Boolean(nextRun.switchReason?.endsWith("_backup")) &&
          previousRun.threadId === nextRun.threadId &&
          message?.role === "user" && message.input?.inputId === backupReplayInputId(previousRun.id);
        if (agentChanged || modelChanged || computerChanged || workspaceChanged || resumedOnBackup) {
          boundaries.set(index, { previousRun, nextRun, agentChanged, modelChanged, computerChanged, workspaceChanged, resumedOnBackup });
        }
      }
      previousRun = nextRun;
      if (!showRunAttribution || !nextRun.agentKey) return;
      agentKeys.add(nextRun.agentKey);
      if (message?.role === "assistant" && !message.child && message.kind === "text" &&
          !isSystemNoticeMessage(message) && !isWork(message) && !isMemorySync(message) &&
          !attributedRuns.has(nextRun.id)) {
        attributedRuns.add(nextRun.id);
        attributions.set(index, nextRun);
      }
    });
    if (agentKeys.size < 2) attributions.clear();
    return { executionBoundaryByIndex: boundaries, attributionByIndex: attributions };
  }, [layout.runs, messages, rows, showExecutionBoundaries, showRunAttribution]);
  const committedRowsRef = useRef(rows);
  useLayoutEffect(() => {
    committedRowsRef.current = rows;
  }, [rows]);
  const findRowIndex = useCallback(
    (msgIndex: number, list: readonly ConversationMessageRow[] = committedRowsRef.current) =>
      list.findIndex((row) => {
        if (row.kind === "message") return row.index === msgIndex;
        if (
          row.kind === "tool-group" ||
          row.kind === "live-work" ||
          row.kind === "memory-sync"
        ) {
          return row.indices.includes(msgIndex);
        }
        return false;
      }),
    [],
  );

  const timeSeparatorByIndex = useMemo(() => {
    if (!timeSeparators || minimal) return null;
    const map = new Map<number, number>();
    let previous: number | null = null;
    let previousRunId: string | null = null;
    rows.forEach((row, vIndex) => {
      const msgIndex =
        row.kind === "message"
          ? row.index
          : row.kind === "tool-group"
            ? row.indices[0]
            : undefined;
      if (msgIndex === undefined) return;
      const m = messages[msgIndex]!;
      const run = layout.runs.get(m.runId);
      const canToggle = work.collapsible.has(m.runId);
      const firstAssistant = work.firstAssistant.get(m.runId) === msgIndex;
      const hidden = canToggle && isWork(m) && !m.revealed && !expanded.has(m.runId);
      const elapsed =
        run?.state === "completed"
          ? Math.floor(Number(run.totalElapsedMs || 0) / 1000)
          : 0;
      const showHeader =
        firstAssistant &&
        !hideSettledRunWork &&
        (canToggle || (elapsed > 0 && !hideSettledRunDuration));
      if (hidden && !showHeader) return;
      const t = messageUnixMs(m);
      if (!Number.isFinite(t) || t <= 0) return;
      const sameRunContinuation =
        m.role !== "user" && Boolean(m.runId) && m.runId === previousRunId;
      if (
        !sameRunContinuation &&
        (previous === null || t - previous >= TIME_SEPARATOR_GAP_MS)
      ) {
        map.set(vIndex, t);
      }
      previous = previous === null ? t : Math.max(previous, t);
      previousRunId = m.runId || null;
    });
    return map;
  }, [
    timeSeparators,
    hideSettledRunWork,
    hideSettledRunDuration,
    minimal,
    rows,
    messages,
    layout.runs,
    work,
    expanded,
  ]);
  const compactReplies = useMemo(
    () => replyGroupById?.size
      ? continuedReplyIds(rows, messages, layout, replyGroupById, timeSeparatorByIndex)
      : undefined,
    [rows, messages, layout, replyGroupById, timeSeparatorByIndex],
  );
  const firstVisibleAssistantRow = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((row) => {
      const idx =
        row.kind === "message"
          ? row.index
          : row.kind === "tool-group"
            ? row.indices[0]
            : undefined;
      if (idx === undefined) return;
      const m = messages[idx]!;
      if (m.role !== "assistant" || isSystemNoticeMessage(m) || m.kind === "reference") return;
      if (map.has(m.runId)) return;
      if (row.kind === "tool-group") {
        map.set(m.runId, idx);
        return;
      }
      const canToggle = work.collapsible.has(m.runId);
      const hidden = canToggle && isWork(m) && !m.revealed && !expanded.has(m.runId);
      if (!hidden) map.set(m.runId, idx);
    });
    return map;
  }, [rows, messages, work.collapsible, expanded]);
  return {
    layout,
    work,
    rows,
    lastRowIndexByRun,
    executionBoundaryByIndex,
    attributionByIndex,
    committedRowsRef,
    findRowIndex,
    timeSeparatorByIndex,
    compactReplies,
    firstVisibleAssistantRow,
  };
}
