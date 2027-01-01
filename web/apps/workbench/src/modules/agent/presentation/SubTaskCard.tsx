import { preloadSubTaskSidebar } from "./SubTaskSidebarConfig";
import { useCallback, useEffect, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { toast } from "@dokod/ui-system/components/sonner";
import { ArrowRightIcon, TaskIcon } from "@dokod/ui-system/icons/system-icons";
import { errorMessage, IAgentWorkbench, type SubTask } from "../contract";
import { CardReplyFrame, type CardReplyProps } from "../../../shared/chat/CardReplyFrame";
import { cardQuote } from "../../../shared/chat/cardQuote";
import { AgentAvatar } from "../../../shared/chat/ChatLayout";
import { useDokodI18n } from "../../../i18n";
import {
  prefetchSubTaskSnapshot,
  readSubTaskSnapshot,
  subTaskSnapshotKey,
} from "./subTaskSnapshotCache";
import { isActiveSubTaskState, subTaskStatusLabel, subTaskStatusTone } from "../../../shared/chat/subTaskStatus";

const SUBTASK_HOVER_PREFETCH_DELAY_MS = 60;

export function SubTaskCard({
  rootThreadId,
  childId,
  cardId,
  readOnly,
  onOpen,
  onReply,
  createdAt,
}: {
  rootThreadId: string;
  childId: string;
  cardId?: string;
  readOnly: boolean;
  onOpen(childId: string, title?: string, agentKey?: string): void;
  onReply?: CardReplyProps["onReply"];
  createdAt?: CardReplyProps["createdAt"];
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const inFlightRef = useRef<AbortController | null>(null);
  const queuedReloadRef = useRef(false);
  const stopControllerRef = useRef<AbortController | null>(null);
  const hoverPrefetchTimerRef = useRef<number | null>(null);
  const [data, setData] = useState<SubTask | null>(
    () => readSubTaskSnapshot(subTaskSnapshotKey(rootThreadId, childId))?.subTask ?? null,
  );
  const [stopping, setStopping] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const cancelHoverPrefetch = useCallback(() => {
    if (hoverPrefetchTimerRef.current !== null) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, []);

  const scheduleHoverPrefetch = useCallback(() => {
    preloadSubTaskSidebar();
    cancelHoverPrefetch();
    hoverPrefetchTimerRef.current = window.setTimeout(() => {
      hoverPrefetchTimerRef.current = null;
      prefetchSubTaskSnapshot(workbench, rootThreadId, childId);
    }, SUBTASK_HOVER_PREFETCH_DELAY_MS);
  }, [cancelHoverPrefetch, childId, rootThreadId, workbench]);

  const triggerFocusPrefetch = useCallback(() => {
    preloadSubTaskSidebar();
    cancelHoverPrefetch();
    prefetchSubTaskSnapshot(workbench, rootThreadId, childId);
  }, [cancelHoverPrefetch, childId, rootThreadId, workbench]);

  const load = useCallback(async () => {
    if (inFlightRef.current || stopControllerRef.current) {
      queuedReloadRef.current = true;
      return;
    }
    queuedReloadRef.current = false;
    const controller = new AbortController();
    inFlightRef.current = controller;
    try {
      const next = await workbench.subTask(rootThreadId, childId, controller.signal, {
        includeConversation: false,
      });
      if (controller.signal.aborted) return;
      setData(next);
      setLoadFailed(false);
    } catch {
      if (!controller.signal.aborted) setLoadFailed(true);
    } finally {
      if (inFlightRef.current === controller) {
        inFlightRef.current = null;
        if (queuedReloadRef.current) void load();
      }
    }
  }, [childId, rootThreadId, workbench]);

  useEffect(() => {
    const cached = readSubTaskSnapshot(subTaskSnapshotKey(rootThreadId, childId))?.subTask ?? null;
    setData(cached);
    setLoadFailed(false);
    setStopping(false);
    const offHint = workbench.onRealtimeHint("dokod.task.subtask.changed", {
      apply(hint) {
        if (hint.childThreadId === childId) void load();
      },
      reread() {
        void load();
      },
    });
    void load();
    return () => {
      cancelHoverPrefetch();
      offHint();
      inFlightRef.current?.abort();
      inFlightRef.current = null;
      stopControllerRef.current?.abort();
      stopControllerRef.current = null;
      queuedReloadRef.current = false;
    };
  }, [cancelHoverPrefetch, childId, load, rootThreadId, workbench]);

  const active = isActiveSubTaskState(data?.state);
  const isStoppingState = stopping || data?.stopRequested === true || data?.state === "cancel_requested";

  const handleStop = useCallback(async () => {
    if (stopControllerRef.current || isStoppingState) return;
    setStopping(true);
    if (inFlightRef.current) {
      queuedReloadRef.current = true;
      inFlightRef.current.abort();
      inFlightRef.current = null;
    }
    const controller = new AbortController();
    stopControllerRef.current = controller;
    let shouldClearStopping = true;
    try {
      const updated = await workbench.stopSubTask(rootThreadId, childId, new AbortController().signal);
      if (controller.signal.aborted) return;
      setData(updated);
      setLoadFailed(false);
      if (isActiveSubTaskState(updated.state)) {
        shouldClearStopping = false;
      }
      toast.success(t("agent.conversation.taskTrace.stopRequestedToast"));
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      toast.error(errorMessage(error, t("agent.conversation.taskTrace.stopFailed")));
    } finally {
      if (stopControllerRef.current === controller) {
        stopControllerRef.current = null;
        if (shouldClearStopping) {
          setStopping(false);
        }
        if (queuedReloadRef.current) void load();
      }
    }
  }, [childId, isStoppingState, load, rootThreadId, t, workbench]);

  useEffect(() => {
    if (stopping && data && !isActiveSubTaskState(data.state)) {
      setStopping(false);
    }
  }, [data, stopping]);

  const effectiveState = isStoppingState && active ? "cancel_requested" : data?.state;
  const title = data?.title?.trim() || t("agent.conversation.subtask.fallbackTitle");
  const statusLabel = loadFailed
    ? t("agent.conversation.subtask.unavailable")
    : subTaskStatusLabel(effectiveState, t);
  const tone = loadFailed ? "neutral" : subTaskStatusTone(effectiveState);
  const canStop = !readOnly && !loadFailed && active;

  return (
    <CardReplyFrame
      cardId={cardId}
      className="my-1.5"
      quote={data ? cardQuote(title, statusLabel) : undefined}
      onReply={onReply}
      createdAt={createdAt}
    >
      <div
        data-testid={`subtask-card-${childId}`}
        className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-lg border border-[var(--border-1)] bg-[var(--surface-2)] px-3 py-2 text-xs transition-colors hover:border-[var(--border-2)]"
        onPointerEnter={scheduleHoverPrefetch}
        onPointerLeave={cancelHoverPrefetch}
      >
        <button
          type="button"
          disabled={loadFailed}
          onFocus={triggerFocusPrefetch}
          onClick={() => onOpen(childId, title, data?.agentKey)}
          className="flex min-w-0 flex-[1_1_160px] flex-wrap items-center gap-x-2 gap-y-1 text-left disabled:cursor-default disabled:opacity-70"
        >
          <span className="flex shrink-0 items-center justify-center text-[var(--text-2)]">
            {data?.agentKey ? (
              <AgentAvatar agentKey={data.agentKey} label="" size={16} />
            ) : (
              <TaskIcon size={14} aria-hidden />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-1)]">{title}</span>
          {statusLabel ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-1)] bg-[var(--surface-1)] px-2 py-0.5 text-[11px] text-[var(--text-2)]">
              <StatusDot tone={tone} size="xs" />
              <span>{statusLabel}</span>
            </span>
          ) : null}
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {loadFailed ? (
            <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
              {t("assistant.conversation.retry")}
            </Button>
          ) : null}
          {canStop ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isStoppingState}
              onClick={() => void handleStop()}
            >
              {isStoppingState
                ? t("agent.conversation.subtask.status.stopping")
                : t("agent.conversation.taskTrace.stopTask")}
            </Button>
          ) : null}
          {!loadFailed ? (
            <button
              type="button"
              aria-label={t("agent.conversation.subtask.inspectAria", { title })}
              onFocus={triggerFocusPrefetch}
              onClick={() => onOpen(childId, title, data?.agentKey)}
              className="flex items-center justify-center rounded p-1 text-[var(--text-3)] hover:text-[var(--text-1)]"
            >
              <ArrowRightIcon size={14} aria-hidden />
            </button>
          ) : null}
        </div>
      </div>
    </CardReplyFrame>
  );
}
