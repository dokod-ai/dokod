import { DriveSaveAction } from "../../drive/presentation";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ContextType } from "react";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  ArrowLeftIcon,
  CollapseLinedIcon,
  FileIcon,
  MaximizeIcon,
  RestoreIcon,
  TaskIcon,
} from "@dokod/ui-system/icons/system-icons";
import { IDriveItemViewer, isPreviewImageResource } from "../../drive/contract";
import { preloadDriveItemViewerDialog } from "../../drive/presentation";
import { IWebPreview } from "../../web-preview/contract";
import { preloadAttachmentPreviewPanel } from "../../web-preview/presentation";
import {
  errorMessage,
  IAgentWorkbench,
  type ConversationMessage,
  type RunResult,
  type SubTask,
  type SubTaskFile,
} from "../contract";
import { projectRequestCardAnchors } from "../../../shared/chat/requestCardAnchors";
import type { CompanionSidebarScopeKey } from "../../companion-sidebar/contract";
import { CompanionPanelHeader } from "../../../shared/CompanionPanelHeader";
import { PanelPinButton } from "../../companion-sidebar/presentation/PanelPinButton";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { AgentAvatar, AgentTimelineViewport } from "../../../shared/chat/ChatLayout";
import {
  AgentMarkdownArtifactContext,
  AgentMarkdownArtifactFooterContext,
  AgentMarkdownMediaPreviewContext,
} from "../../../shared/chat/ChatMarkdown";
import { formatVersionedModelLabel } from "../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import { AgentConversationFlow, AgentTranscriptSkeleton } from "../../../shared/chat/ConversationMessages";
import { projectDokodConversation } from "../../../shared/chat/conversation";
import { t as translateStatic, useDokodI18n } from "../../../i18n";
import { historicalInput } from "../domain/historicalInput";
import { HistoricalUserInput } from "./HistoricalUserInput";
import { ArtifactCardFooter } from "./RunDeliverableCards";
import { useTakesOverSubTaskSkeleton } from "./SubTaskSidebarSkeleton";
import { SubTaskCard } from "./SubTaskCard";
import { isActiveSubTaskState, subTaskStatusLabel, subTaskStatusTone } from "../../../shared/chat/subTaskStatus";
import {
  readSubTaskSnapshot,
  subTaskSnapshotKey,
  writeSubTaskSnapshot,
  type SubTaskPanelSnapshot,
} from "./subTaskSnapshotCache";

function numericRank(value: string | undefined): bigint {
  if (!value) return 0n;
  try {
    return BigInt(value);
  } catch {
    return 0n;
  }
}

function mergeMessages(
  existing: readonly ConversationMessage[],
  incoming: readonly ConversationMessage[],
): ConversationMessage[] {
  const byId = new Map<string, ConversationMessage>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) {
    const prev = byId.get(m.id);
    if (!prev || numericRank(m.version) >= numericRank(prev.version)) {
      byId.set(m.id, m);
    }
  }
  return [...byId.values()].sort((a, b) => {
    const ao = numericRank(a.ordinal);
    const bo = numericRank(b.ordinal);
    if (ao !== bo) return ao < bo ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

function mergeRuns(existing: readonly RunResult[], incoming: readonly RunResult[]): RunResult[] {
  const byId = new Map<string, RunResult>();
  for (const item of existing) byId.set(item.run.id, item);
  for (const item of incoming) byId.set(item.run.id, item);
  return [...byId.values()];
}

export function SubTaskSidebarPanel({
  scopeKey,
  rootThreadId,
  childId,
  initialTitle,
  initialAgentKey,
  compact,
  maximized,
  parentTitle,
  readOnly = false,
  onToggleMaximized,
  onBack,
  onClose,
  onOpenSubTask,
}: {
  scopeKey: CompanionSidebarScopeKey;
  rootThreadId: string;
  childId: string;
  initialTitle?: string;
  initialAgentKey?: string;
  compact: boolean;
  maximized: boolean;
  parentTitle?: string;
  readOnly?: boolean;
  onToggleMaximized(): void;
  /** Returns to the subtask that this one was opened from. Absent when it was opened from the conversation. */
  onBack?(): void;
  onClose?(options?: { restoreFocus?: boolean }): void;
  onOpenSubTask(childId: string, title?: string, agentKey?: string, parentTitle?: string): void;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const webPreview = useService(IWebPreview);
  const driveViewer = useService(IDriveItemViewer);
  const activeControllerRef = useRef<AbortController | null>(null);
  const stopControllerRef = useRef<AbortController | null>(null);
  const olderControllerRef = useRef<AbortController | null>(null);
  const inFlightLoadRef = useRef(false);
  const queuedReloadRef = useRef(false);
  const seqRef = useRef(0);
  const loadedOlderOnceRef = useRef(false);
  const cacheKey = subTaskSnapshotKey(rootThreadId, childId);
  const initialSnapshotRef = useRef<SubTaskPanelSnapshot | null>(null);
  if (initialSnapshotRef.current === null) {
    initialSnapshotRef.current = readSubTaskSnapshot(cacheKey);
  }
  const [subTask, setSubTask] = useState<SubTask | null>(
    () => initialSnapshotRef.current?.subTask ?? null,
  );
  const [allMessages, setAllMessages] = useState<ConversationMessage[]>(
    () => initialSnapshotRef.current?.messages ?? [],
  );
  const [allRuns, setAllRuns] = useState<RunResult[]>(
    () => initialSnapshotRef.current?.runs ?? [],
  );
  const [olderCursor, setOlderCursor] = useState(
    () => initialSnapshotRef.current?.olderCursor ?? "",
  );
  const [hasOlder, setHasOlder] = useState(
    () => initialSnapshotRef.current?.hasOlder ?? false,
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    if (!subTask) return;
    writeSubTaskSnapshot(cacheKey, {
      subTask,
      messages: allMessages,
      runs: allRuns,
      olderCursor,
      hasOlder,
    });
  }, [allMessages, allRuns, cacheKey, subTask, hasOlder, olderCursor]);

  const loadLatest = useCallback(
    async (initial: boolean) => {
      if (!initial && (inFlightLoadRef.current || stopControllerRef.current !== null)) {
        queuedReloadRef.current = true;
        return;
      }
      queuedReloadRef.current = false;
      activeControllerRef.current?.abort();
      const controller = new AbortController();
      activeControllerRef.current = controller;
      inFlightLoadRef.current = true;
      const seq = ++seqRef.current;
      try {
        const next = await workbench.subTask(rootThreadId, childId, controller.signal, {
          includeConversation: true,
          pageSize: 50,
        });
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setSubTask(next);
        setError("");
        const incomingMessages = next.conversation?.messages ?? [];
        const incomingRuns = next.conversation?.runs ?? [];
        if (initial) {
          setAllMessages(mergeMessages([], incomingMessages));
          setAllRuns(mergeRuns([], incomingRuns));
          setOlderCursor(next.conversation?.nextHistoryCursor ?? "");
          setHasOlder(Boolean(next.conversation?.hasMore && next.conversation?.nextHistoryCursor));
        } else {
          setAllMessages((prev) => {
            const merged = mergeMessages(prev, incomingMessages);
            if (!loadedOlderOnceRef.current) {
              const firstMergedId = merged[0]?.id;
              const firstIncomingId = incomingMessages[0]?.id;
              if (firstMergedId === firstIncomingId && next.conversation?.hasMore && next.conversation?.nextHistoryCursor) {
                setOlderCursor(next.conversation.nextHistoryCursor);
                setHasOlder(true);
              }
            }
            return merged;
          });
          setAllRuns((prev) => mergeRuns(prev, incomingRuns));
        }
      } catch (err: unknown) {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setError(errorMessage(err, t("agent.conversation.subtask.loadFailed")));
      } finally {
        if (activeControllerRef.current === controller) {
          activeControllerRef.current = null;
          inFlightLoadRef.current = false;
          if (!controller.signal.aborted && queuedReloadRef.current) {
            queuedReloadRef.current = false;
            void loadLatest(false);
          }
        }
      }
    },
    [childId, rootThreadId, t, workbench],
  );

  useEffect(() => {
    loadedOlderOnceRef.current = false;
    queuedReloadRef.current = false;
    inFlightLoadRef.current = false;
    const reread = () => { void loadLatest(false); };
    const offSubTask = workbench.onRealtimeHint("dokod.task.subtask.changed", {
      apply(hint) {
        if (hint.childThreadId === childId) reread();
      },
      reread,
    });
    const offOutputs = workbench.onRealtimeHint("dokod.thread.run.outputs.changed", {
      apply(hint) {
        if (hint.threadId === childId) reread();
      },
      // Reconnect recovery is handled by offSubTask's reread, which reads
      // both the conversation and its published files in one request.
      reread() {},
    });
    const cached = readSubTaskSnapshot(cacheKey);
    if (cached) {
      setSubTask(cached.subTask);
      setAllMessages(cached.messages);
      setAllRuns(cached.runs);
      setOlderCursor(cached.olderCursor);
      setHasOlder(cached.hasOlder);
      setError("");
      void loadLatest(attempt > 0);
    } else {
      setSubTask(null);
      setAllMessages([]);
      setAllRuns([]);
      setOlderCursor("");
      setHasOlder(false);
      setError("");
      void loadLatest(true);
    }
    return () => {
      offSubTask();
      offOutputs();
      queuedReloadRef.current = false;
      inFlightLoadRef.current = false;
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      stopControllerRef.current?.abort();
      stopControllerRef.current = null;
      olderControllerRef.current?.abort();
      olderControllerRef.current = null;
    };
  }, [attempt, cacheKey, childId, loadLatest, workbench]);

  const active = isActiveSubTaskState(subTask?.state);

  const handleLoadOlder = useCallback(async () => {
    if (!olderCursor || loadingOlder) return;
    setLoadingOlder(true);
    olderControllerRef.current?.abort();
    const controller = new AbortController();
    olderControllerRef.current = controller;
    try {
      const page = await workbench.subTask(rootThreadId, childId, controller.signal, {
        includeConversation: true,
        cursor: olderCursor,
        pageSize: 50,
      });
      if (controller.signal.aborted) return;
      loadedOlderOnceRef.current = true;
      setAllMessages((prev) => mergeMessages(page.conversation?.messages ?? [], prev));
      setAllRuns((prev) => mergeRuns(page.conversation?.runs ?? [], prev));
      setOlderCursor(page.conversation?.nextHistoryCursor ?? "");
      setHasOlder(Boolean(page.conversation?.hasMore && page.conversation?.nextHistoryCursor));
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      toast.error(errorMessage(err, t("agent.conversation.subtask.loadFailed")));
    } finally {
      if (!controller.signal.aborted) {
        setLoadingOlder(false);
      }
    }
  }, [childId, loadingOlder, olderCursor, rootThreadId, t, workbench]);

  const isStoppingState = stopping || subTask?.stopRequested === true || subTask?.state === "cancel_requested";

  const handleStop = useCallback(async () => {
    if (isStoppingState) return;
    setStopping(true);
    queuedReloadRef.current ||= inFlightLoadRef.current;
    activeControllerRef.current?.abort();
    activeControllerRef.current = null;
    inFlightLoadRef.current = false;
    stopControllerRef.current?.abort();
    const controller = new AbortController();
    stopControllerRef.current = controller;
    const seq = ++seqRef.current;
    let shouldClearStopping = true;
    try {
      const updated = await workbench.stopSubTask(rootThreadId, childId, new AbortController().signal);
      if (controller.signal.aborted || seq !== seqRef.current) return;
      setSubTask((prev) => (prev ? { ...prev, ...updated, conversation: prev.conversation, files: prev.files } : updated));
      if (isActiveSubTaskState(updated.state)) {
        shouldClearStopping = false;
      }
      toast.success(t("agent.conversation.taskTrace.stopRequestedToast"));
    } catch (err: unknown) {
      if (controller.signal.aborted || seq !== seqRef.current) return;
      toast.error(errorMessage(err, t("agent.conversation.taskTrace.stopFailed")));
    } finally {
      if (stopControllerRef.current === controller) {
        stopControllerRef.current = null;
      }
      if (seq === seqRef.current && shouldClearStopping) {
        setStopping(false);
      }
      if (!controller.signal.aborted && queuedReloadRef.current) {
        queuedReloadRef.current = false;
        void loadLatest(false);
      }
    }
  }, [childId, isStoppingState, loadLatest, rootThreadId, t, workbench]);

  useEffect(() => {
    if (stopping && subTask && !isActiveSubTaskState(subTask.state)) {
      setStopping(false);
    }
  }, [stopping, subTask]);

  const handleOpenFile = useCallback(
    (file: SubTaskFile, opener?: HTMLElement | null) => {
      webPreview.openAttachment({
        scopeKey,
        attachmentId: file.attachmentId,
        name: file.name,
        mimeType: file.mimeType,
        resolver: workbench.previewAttachments,
        opener,
      });
    },
    [scopeKey, webPreview, workbench.previewAttachments],
  );
  const artifactFooter = useCallback<
    NonNullable<ContextType<typeof AgentMarkdownArtifactFooterContext>>
  >(
    ({ fileName, previewArtifactId, onOpen, ...props }) => {
      const activeId = previewArtifactId ?? props.artifactId;
      return (
        <ArtifactCardFooter
          {...props}
          name={fileName}
          attachments={workbench.previewAttachments}
          onOpen={onOpen}
          onGlobalPreview={
            onOpen && activeId
              ? () => {
                  preloadDriveItemViewerDialog({
                    includeDocumentViewer: !isPreviewImageResource(fileName, props.mimeType),
                  });
                  const current = workbench.previewAttachments.peekContent(activeId);
                  driveViewer.openAttachment({
                    attachmentId: activeId,
                    name: fileName,
                    mimeType: props.mimeType || "",
                    initialUrl: current?.url || undefined,
                    thumbnailUrl:
                      current?.previewUrl === current?.url ? undefined : current?.previewUrl,
                    resolver: workbench.previewAttachments,
                  });
                }
              : undefined
          }
        />
      );
    },
    [driveViewer, workbench.previewAttachments],
  );
  const artifactContext = useMemo<
    NonNullable<ContextType<typeof AgentMarkdownArtifactContext>>
  >(
    () => ({
      scopeId: "dokod",
      open: async ({ artifactId, fileName, mimeType, opener }) => {
        webPreview.openAttachment({
          scopeKey,
          attachmentId: artifactId,
          name: fileName,
          mimeType,
          resolver: workbench.previewAttachments,
          opener,
        });
      },
      download: ({ artifactId, fileName }) => {
        void driveViewer
          .downloadAttachmentInput({
            attachmentId: artifactId,
            name: fileName,
            resolver: workbench.previewAttachments,
          })
          .catch((err) =>
            toast.error(
              errorMessage(err, translateStatic("agent.deliverables.downloadFailed")),
            ),
          );
      },
      peekContent: ({ artifactId }) => workbench.previewAttachments.peekContent(artifactId),
      resolveContent: ({ artifactId, signal, forceRefresh }) =>
        workbench.previewAttachments.resolveContent(artifactId, signal, { forceRefresh }),
      markPreviewFailed: ({ artifactId }) =>
        workbench.previewAttachments.markPreviewFailed(artifactId),
      preloadPreview: (kind, options) => {
        if (kind === "attachment") {
          preloadAttachmentPreviewPanel();
        } else if (kind === "lightbox") {
          preloadDriveItemViewerDialog(options);
        }
      },
    }),
    [driveViewer, scopeKey, webPreview, workbench.previewAttachments],
  );
  const mediaPreviewContext = useMemo<
    NonNullable<ContextType<typeof AgentMarkdownMediaPreviewContext>>
  >(
    () => ({
      registerImage: () => () => {},
      openImage: (request) => {
        if (request.kind === "artifact" && request.artifactId) {
          driveViewer.openAttachment({
            attachmentId: request.artifactId,
            name: request.fileName,
            mimeType: request.mimeType || "image/*",
            initialUrl: request.url,
            longImage: request.longImage,
            showImageName: request.conversationImage,
            resolver: workbench.previewAttachments,
          });
          return;
        }
        if (request.url) {
          driveViewer.openImageUrl({
            external: true,
            url: request.url,
            name: request.fileName,
            longImage: request.longImage,
            showImageName: request.conversationImage,
          });
        }
      },
    }),
    [driveViewer, workbench.previewAttachments],
  );
  const handleRenderUserMessage = useCallback(
    (message: ConversationMessage) => {
      const blocks = historicalInput(message);
      if (!blocks?.some((block) => block.type !== "text")) return null;
      return (
        <div className="thread-user-message chat-input-bubble">
          <div className="contents">
            <HistoricalUserInput
              message={message}
              service={workbench.previewAttachments}
              documentCacheKey={message.id}
            />
          </div>
        </div>
      );
    },
    [workbench.previewAttachments],
  );

  const effectiveSubTaskState = isStoppingState && active ? "cancel_requested" : subTask?.state;
  const agentKey = subTask?.agentKey || initialAgentKey || "";
  const title = subTask?.title?.trim() || initialTitle?.trim() || t("agent.conversation.subtask.fallbackTitle");
  const statusLabel = subTaskStatusLabel(effectiveSubTaskState, t);
  const statusTone = subTaskStatusTone(effectiveSubTaskState);
  const canStop = !readOnly && Boolean(subTask && active);
  const takesOverSkeleton = useTakesOverSubTaskSkeleton();
  const loadingDelayPassed = useDelayedLoading(!subTask && !error, 120);
  const showLoadingSkeleton = !subTask && !error && (takesOverSkeleton || loadingDelayPassed);

  const transcript = useMemo(
    () =>
      projectDokodConversation({
        thread: { id: childId, agentKey },
        runs: allRuns,
        messages: allMessages,
        keepProcessingIndicator: subTask?.state === "running" && !isStoppingState,
        showToolCalls: true,
      }),
    [agentKey, allMessages, allRuns, childId, isStoppingState, subTask?.state],
  );

  const nestedCards = useMemo(() => {
    const { entries } = projectRequestCardAnchors(allMessages, childId, readOnly);
    return entries
      .filter((entry) => entry.cardKind === "subtask")
      .map((entry) => ({
        id: entry.id,
        anchorRunId: entry.runId,
        placement: "in-reply" as const,
        missingAnchorBehavior: "trailing" as const,
        ...(entry.occurredAt > 0 ? { occurredAt: entry.occurredAt } : {}),
        ...(entry.anchorOrdinal > 0 ? { anchorOrdinal: entry.anchorOrdinal } : {}),
        content: (
          <SubTaskCard
            rootThreadId={rootThreadId}
            childId={entry.requestId}
            readOnly={readOnly}
            onOpen={(id, cardTitle, cardAgent) => onOpenSubTask(id, cardTitle, cardAgent, title)}
          />
        ),
      }));
  }, [allMessages, childId, onOpenSubTask, readOnly, rootThreadId, title]);

  const transcriptLabels = useMemo<ComponentProps<typeof AgentConversationFlow>["labels"]>(
    () => ({
      toolCallsLabel: (count: number) => t("agent.conversation.toolCalls", { count }),
      thinkingLabel: t("agent.conversation.thinkingLabel"),
      processing: t("agent.conversation.processingDefault"),
    }),
    [t],
  );

  const files = subTask?.files ?? [];

  return (
    <aside
      className="dokod-side-thread h-full"
      aria-label={t("agent.conversation.subtask.panelLabel")}
    >
      <div className="dokod-side-thread-body flex h-full flex-col" data-testid={`subtask-sidebar-${childId}`}>
        <CompanionPanelHeader
          className="dokod-side-thread-header"
          ariaLabel={title}
          leading={
            <>
              {onBack ? (
                <QuickTooltip label={t("agent.conversation.subtask.backToParent")}>
                  <BareIconButton
                    aria-label={t("agent.conversation.subtask.backToParent")}
                    title=""
                    className="shrink-0"
                    onClick={onBack}
                  >
                    <ArrowLeftIcon aria-hidden size={15} />
                  </BareIconButton>
                </QuickTooltip>
              ) : null}
              {parentTitle ? (
                <>
                  {/* Gives up its width first, so the subtask's own title stays readable. */}
                  <QuickTooltip label={parentTitle}>
                    {onBack ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="-mx-1 min-w-12 shrink-[9999] justify-start px-1.5"
                        onClick={onBack}
                      >
                        <span className="min-w-0 truncate">{parentTitle}</span>
                      </Button>
                    ) : (
                      <span className="min-w-12 shrink-[9999] truncate type-small text-[var(--text-secondary)]">
                        {parentTitle}
                      </span>
                    )}
                  </QuickTooltip>
                  <span aria-hidden className="shrink-0 text-[var(--text-tertiary)]">
                    /
                  </span>
                </>
              ) : null}
            </>
          }
          icon={
            agentKey ? <AgentAvatar agentKey={agentKey} label="" size={14} /> : <TaskIcon size={13} />
          }
          title={title}
          actions={
            <>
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
              {(!compact || onClose) && canStop ? (
                <span aria-hidden className="mx-0.5 h-4 w-px bg-[var(--border-1)]" />
              ) : null}
              <PanelPinButton />
              {!compact ? (
                <QuickTooltip
                  label={
                    maximized
                      ? t("workspaces.preview.restoreSplitTitle")
                      : t("workspaces.preview.maximizeTitle")
                  }
                >
                  <BareIconButton
                    aria-label={
                      maximized
                        ? t("workspaces.preview.restoreSplitAria")
                        : t("workspaces.preview.maximizePanelAria")
                    }
                    title=""
                    onClick={onToggleMaximized}
                  >
                    {maximized ? <RestoreIcon aria-hidden size={15} /> : <MaximizeIcon aria-hidden size={15} />}
                  </BareIconButton>
                </QuickTooltip>
              ) : null}
              {onClose ? (
                <QuickTooltip label={t("common.actions.collapse")}>
                  <BareIconButton
                    aria-label={t("common.companionSidebar.collapseAction", {
                      label: t("agent.conversation.subtask.panelLabel"),
                    })}
                    sound="off"
                    title=""
                    onClick={() => onClose({ restoreFocus: true })}
                  >
                    <CollapseLinedIcon aria-hidden size={15} />
                  </BareIconButton>
                </QuickTooltip>
              ) : null}
            </>
          }
        />

        <div className="dokod-side-thread-meta flex min-h-[34px] flex-wrap items-center gap-2 border-b border-[var(--border-1)] py-1.5 text-[11px] text-[var(--text-2)]">
          {subTask ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-1)] bg-[var(--surface-2)] px-2 py-0.5">
                <StatusDot tone={statusTone} size="xs" />
                <span>{statusLabel}</span>
              </span>
              {subTask.model ? (
                <ModelLabel
                  className="truncate font-mono text-[11px] text-[var(--text-3)]"
                  label={formatVersionedModelLabel(subTask.model, subTask.model, subTask.reportedModel)}
                  title={subTask.reportedModel || subTask.model}
                />
              ) : null}
              {subTask.cwd ? (
                <span className="truncate font-mono text-[11px] text-[var(--text-3)]">{subTask.cwd}</span>
              ) : null}
            </>
          ) : !error && showLoadingSkeleton ? (
            <>
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-3.5 w-28" />
            </>
          ) : null}
        </div>

        {error ? (
          <div className="dokod-side-thread-error" role="alert">
            <p>{error}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              {t("assistant.conversation.retry")}
            </Button>
          </div>
        ) : subTask ? (
          <div className="chat-pane dokod-side-thread-pane flex min-h-0 flex-1 flex-col overflow-hidden">
            <AgentTimelineViewport>
              {hasOlder ? (
                <div className="mb-2 flex justify-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loadingOlder}
                    onClick={() => void handleLoadOlder()}
                  >
                    {loadingOlder
                      ? t("agent.conversation.loadingOlder")
                      : t("agent.conversation.subtask.loadEarlier")}
                  </Button>
                </div>
              ) : null}
              <AgentMarkdownArtifactContext.Provider value={artifactContext}>
                <AgentMarkdownArtifactFooterContext.Provider value={artifactFooter}>
                  <AgentMarkdownMediaPreviewContext.Provider value={mediaPreviewContext}>
                    <AgentConversationFlow
                      conversation={transcript}
                      isLoading={false}
                      loadingLabel={t("assistant.conversation.loadingTranscript")}
                      empty={<p className="dokod-muted">{t("agent.conversation.empty")}</p>}
                      labels={transcriptLabels}
                      minimalTimeline
                      renderUserMessage={handleRenderUserMessage}
                      runAttachments={nestedCards}
                      liveReady
                    />
                  </AgentMarkdownMediaPreviewContext.Provider>
                </AgentMarkdownArtifactFooterContext.Provider>
              </AgentMarkdownArtifactContext.Provider>
            </AgentTimelineViewport>
            {files.length > 0 ? (
              <div className="border-t border-[var(--border-1)] bg-[var(--surface-2)] px-3 py-2">
                <div className="flex flex-wrap gap-1.5">
                  {files.map((file) => (
                    <div key={file.attachmentId} className="inline-flex min-w-0 max-w-full items-center">
                    <button
                      type="button"
                      onClick={(event) => handleOpenFile(file, event.currentTarget)}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--border-1)] bg-[var(--surface-1)] px-2 py-1 text-xs text-[var(--text-1)] hover:border-[var(--border-2)]"
                    >
                      <FileIcon size={12} aria-hidden className="shrink-0 text-[var(--text-3)]" />
                      <span className="truncate">{file.name}</span>
                    </button>
                    <DriveSaveAction input={{ kind: "attachment", id: file.attachmentId }} />
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : showLoadingSkeleton ? (
          <AgentTimelineViewport>
            <AgentTranscriptSkeleton label={t("assistant.conversation.loadingTranscript")} />
          </AgentTimelineViewport>
        ) : null}
      </div>
    </aside>
  );
}
