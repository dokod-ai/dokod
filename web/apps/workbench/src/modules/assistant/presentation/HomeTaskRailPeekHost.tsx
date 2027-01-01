import { memo, useCallback, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { FloatingHoverPopover } from "../../../shared/FloatingHoverPopover";
import {
  IAgentWorkbench,
  isWorkingAfterRunEnded,
  progressTimeLabel,
  type HistoricalAttachmentService,
  type Thread,
} from "../../agent/contract";
import type { HomeTaskPeekController } from "../domain/homeTaskHoverPolicy";
import type {
  HomeTaskDeliverable,
  HomeTaskPeekData,
  HomeTaskPrimaryArtifact,
} from "../domain/homeTaskPeek";
import { buildNeedsYouItemQuote, formatNeedsYouItemTitle, type NeedsYouItem } from "../domain/needsYouItems";
import {
  TASK_PEEK_ACTIONS_MENU_CLASS,
  TASK_PEEK_OVERLAY_BOUNDARY_SELECTOR,
  resolveTaskPeekActionState,
  type TaskPeekActionHandlers,
  type TaskPeekActions,
} from "../domain/taskPeekActions";
import {
  EMPTY_PEEK_DATA,
  HomeTaskPeekCardContent,
  NeedsYouPeekCardContent,
  TASK_PEEK_AUXILIARY_OVERLAY_SELECTOR,
  TASK_PEEK_WIDTH,
  taskHandoffMention,
  useHomeTaskPeekProgress,
  useTaskPeekSummary,
  type PeekPendingQuestion,
  type PeekRelatedTask,
} from "./TaskPeekCard";
import {
  resolveTaskTooltipPlacement,
  type HomeTaskCardDerived,
  type HomeTaskEntry,
  type TaskTooltipPlacement,
} from "./homeTaskRailShared";

type HomeTaskPeekRequestClose = (
  threadId: string,
  context?: {
    readonly fromRow?: boolean;
    readonly clientX?: number;
    readonly clientY?: number;
    readonly relatedTarget?: EventTarget | null;
  },
) => void;

function resolvePeekBridgeWidth({ side, sideOffset }: TaskTooltipPlacement): string {
  return side === "left" ? "0px" : `${Math.max(2, sideOffset + 1)}px`;
}

export function HomeTaskRailPeekShell({
  threadId,
  anchorElement,
  isPeekHeldOpen,
  onPeekClose,
  onPeekCancelClose,
  onPeekRequestClose,
  children,
}: {
  threadId: string;
  anchorElement: HTMLElement | null;
  isPeekHeldOpen: boolean;
  onPeekClose(threadId: string): void;
  onPeekCancelClose(threadId?: string): void;
  onPeekRequestClose: HomeTaskPeekRequestClose;
  children: ReactNode;
}) {
  const peekPlacement = useMemo(
    () => resolveTaskTooltipPlacement(anchorElement),
    [anchorElement, threadId],
  );

  if (!anchorElement || !anchorElement.isConnected) {
    return null;
  }

  return (
    <FloatingHoverPopover
      open
      anchorElement={anchorElement}
      side={peekPlacement.side}
      align={peekPlacement.align}
      alignOffset={peekPlacement.alignOffset}
      sideOffset={peekPlacement.sideOffset}
      collisionPadding={12}
      holdOpen={isPeekHeldOpen}
      ignoreOutsideSelector={TASK_PEEK_AUXILIARY_OVERLAY_SELECTOR}
      className="dokod-home-task-peek"
      style={
        {
          "--dokod-task-peek-width": `${TASK_PEEK_WIDTH}px`,
          "--dokod-task-peek-bridge": resolvePeekBridgeWidth(peekPlacement),
        } as CSSProperties
      }
      onEscapeKeyDown={(event) => {
        if (
          isPeekHeldOpen ||
          document.querySelector(
            `.drive-lightbox-shell, .dokod-home-task-peek__followup-popover, .${TASK_PEEK_ACTIONS_MENU_CLASS}, ${TASK_PEEK_OVERLAY_BOUNDARY_SELECTOR}`,
          )
        ) {
          event.preventDefault();
        }
      }}
      onDismiss={() => onPeekClose(threadId)}
      onPointerEnter={(event) => {
        if (event.pointerType !== "mouse") return;
        onPeekCancelClose(threadId);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "mouse") return;
        if (isPeekHeldOpen) return;
        const relatedEl =
          event.relatedTarget instanceof Element ? event.relatedTarget : null;
        if (relatedEl?.closest(TASK_PEEK_AUXILIARY_OVERLAY_SELECTOR)) {
          return;
        }
        onPeekRequestClose(threadId, { relatedTarget: event.relatedTarget });
      }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children}
    </FloatingHoverPopover>
  );
}

const HomeTaskRailPeekOpen = memo(function HomeTaskRailPeekOpen({
  threadId,
  syncEnabled,
  entry,
  derived,
  peek,
  anchorElement,
  isPeekHeldOpen,
  stopping,
  previewAttachments,
  onPeekClose,
  onPeekDismiss,
  onPeekSuspendForDrawer,
  onPeekCancelClose,
  onPeekRequestClose,
  onPeekMenuOpenChange,
  onSelectThread,
  onPrefetchThread,
  onOpenDeliverable,
  onOpenArtifact,
  onOpenAgent,
  onOpenWorkspace,
  onHandoffTask,
  handoffMention,
  onTogglePinned,
  onStopTask,
  onToggleArchive,
}: {
  threadId: string;
  syncEnabled: boolean;
  entry: HomeTaskEntry;
  derived: HomeTaskCardDerived;
  peek: HomeTaskPeekData;
  anchorElement: HTMLElement | null;
  isPeekHeldOpen: boolean;
  stopping: boolean;
  previewAttachments: HistoricalAttachmentService;
  onPeekClose(threadId: string): void;
  onPeekDismiss(): void;
  onPeekSuspendForDrawer(threadId: string): void;
  onPeekCancelClose(threadId?: string): void;
  onPeekRequestClose(
    threadId: string,
    context?: {
      readonly fromRow?: boolean;
      readonly clientX?: number;
      readonly clientY?: number;
      readonly relatedTarget?: EventTarget | null;
    },
  ): void;
  onPeekMenuOpenChange(open: boolean): void;
  onSelectThread(threadId: string): void;
  onPrefetchThread?(threadId: string): Promise<void>;
  onOpenDeliverable(threadId: string, deliverable: HomeTaskDeliverable): void;
  onOpenArtifact(threadId: string, artifact: HomeTaskPrimaryArtifact): void;
  onOpenAgent(computerId: string, agentKey: string): void;
  onOpenWorkspace(computerId: string): void;
} & TaskPeekActionHandlers) {
  const { t } = useDokodI18n();
  const [stepsExpanded, setStepsExpanded] = useState(false);

  const peekStatus = entry.status;
  const statusLabel = t(`assistant.tasksRail.status.${peekStatus}`);
  const hasDeliverables = peek.deliverables.length > 0;
  const showHeaderDiff =
    Boolean(peek.diff) &&
    peek.pullRequests.length === 0 &&
    (hasDeliverables || peek.primaryArtifact?.kind !== "git-diff");
  const canToggleSteps =
    Boolean(peek.stepsProgress) &&
    (peekStatus === "running" || peekStatus === "stopping" || peekStatus === "waiting");
  const runningProgress = useHomeTaskPeekProgress(threadId, peekStatus, peek, true, {
    subscribeLive:
      syncEnabled &&
      !isWorkingAfterRunEnded(entry.thread) &&
      (peekStatus === "running" || peekStatus === "stopping"),
  });

  useEffect(() => {
    setStepsExpanded(false);
  }, [threadId]);

  useEffect(() => {
    if (!canToggleSteps) {
      setStepsExpanded(false);
    }
  }, [canToggleSteps]);

  const peekSummary = useTaskPeekSummary(peek, derived.title, derived.meta.workspaceLocation);

  const taskActions = useMemo<TaskPeekActions>(() => {
    const state = resolveTaskPeekActionState({
      thread: entry.thread,
      status: entry.status,
      stoppingThreadIds: stopping ? [entry.thread.id] : [],
    });
    return {
      ...state,
      onHandoffTask,
      handoffMention,
      onTogglePinned,
      onStopTask,
      onToggleArchive,
    };
  }, [
    entry.status,
    entry.thread,
    handoffMention,
    onHandoffTask,
    onStopTask,
    onToggleArchive,
    onTogglePinned,
    stopping,
  ]);

  return (
    <HomeTaskRailPeekShell
      threadId={threadId}
      anchorElement={anchorElement}
      isPeekHeldOpen={isPeekHeldOpen}
      onPeekClose={onPeekClose}
      onPeekCancelClose={onPeekCancelClose}
      onPeekRequestClose={onPeekRequestClose}
    >
      <HomeTaskPeekCardContent
        threadId={threadId}
        title={derived.title}
        status={peekStatus}
        statusLabel={statusLabel}
        timeLabel={derived.timeLabel}
        runningStartedAtMs={derived.runningStartedAtMs}
        peekTimeLabel={derived.peekTimeLabel}
        peek={peek}
        peekSummary={peekSummary}
        runningProgress={runningProgress}
        meta={derived.meta}
        isPeekOpen
        remoteSyncEnabled={syncEnabled}
        canToggleSteps={canToggleSteps}
        stepsExpanded={stepsExpanded}
        onToggleSteps={() => setStepsExpanded((prev) => !prev)}
        showHeaderDiff={showHeaderDiff}
        hasDeliverables={hasDeliverables}
        previewAttachments={previewAttachments}
        onPeekDismiss={onPeekDismiss}
        onPeekSuspendForDrawer={() => onPeekSuspendForDrawer(threadId)}
        onPeekCancelClose={onPeekCancelClose}
        onPeekRequestClose={onPeekRequestClose}
        onSelectThread={onSelectThread}
        onPrefetchThread={onPrefetchThread}
        onOpenDeliverable={onOpenDeliverable}
        onOpenArtifact={onOpenArtifact}
        onOpenAgent={onOpenAgent}
        onOpenWorkspace={onOpenWorkspace}
        taskActions={taskActions}
        onActionsMenuOpenChange={onPeekMenuOpenChange}
      />
    </HomeTaskRailPeekShell>
  );
});

interface HomeTaskRailPeekHostProps extends Omit<TaskPeekActionHandlers, "handoffMention"> {
  peekController: HomeTaskPeekController;
  resolveCardElement(threadId: string): HTMLElement | null;
  entryById: ReadonlyMap<string, HomeTaskEntry>;
  cardDerivedByThreadId: ReadonlyMap<string, HomeTaskCardDerived>;
  computeCardDerived(entry: HomeTaskEntry): HomeTaskCardDerived;
  peekByThreadId: ReadonlyMap<string, HomeTaskPeekData>;
  needsYouByKey: ReadonlyMap<string, NeedsYouItem>;
  resolveUnlistedPeek(thread: Thread): {
    readonly entry: HomeTaskEntry;
    readonly peek: HomeTaskPeekData;
  };
  onOpenNeedsYou(key: string): void;
  onQuoteNeedsYou(key: string): void;
  onDismissNeedsYou(key: string): void;
  isNeedsYouDismissing(item: NeedsYouItem): boolean;
  onAnswerNeedsYou(key: string, optionId: string): void;
  onAnswerNeedsYouInConversation(key: string): void;
  answeringQuestionOptionIds: Readonly<Record<string, string>>;
  isPeekHeldOpen: boolean;
  stoppingThreadIds: readonly string[];
  previewAttachments: HistoricalAttachmentService;
  onPeekClose(threadId: string): void;
  onPeekDismiss(): void;
  onPeekSuspendForDrawer(threadId: string): void;
  onPeekCancelClose(threadId?: string): void;
  onPeekRequestClose(
    threadId: string,
    context?: {
      readonly fromRow?: boolean;
      readonly clientX?: number;
      readonly clientY?: number;
      readonly relatedTarget?: EventTarget | null;
    },
  ): void;
  onPeekMenuOpenChange(open: boolean): void;
  onSelectThread(threadId: string): void;
  onPrefetchThread?(threadId: string): Promise<void>;
  onOpenDeliverable(threadId: string, deliverable: HomeTaskDeliverable): void;
  onOpenArtifact(threadId: string, artifact: HomeTaskPrimaryArtifact): void;
  onOpenAgent(computerId: string, agentKey: string): void;
  onOpenWorkspace(computerId: string): void;
}

function HomeTaskRailNeedsYouPeek({
  rowKey,
  item,
  anchorElement,
  entryById,
  cardDerivedByThreadId,
  computeCardDerived,
  resolveUnlistedPeek,
  onOpenNeedsYou,
  onQuoteNeedsYou,
  onDismissNeedsYou,
  isNeedsYouDismissing,
  onAnswerNeedsYou,
  onAnswerNeedsYouInConversation,
  answeringQuestionOptionIds,
  onPeekClose,
  onPeekCancelClose,
  onPeekRequestClose,
  onPeekDismiss,
  onSelectThread,
  isPeekHeldOpen,
}: Pick<
  HomeTaskRailPeekHostProps,
  | "entryById"
  | "cardDerivedByThreadId"
  | "computeCardDerived"
  | "resolveUnlistedPeek"
  | "onOpenNeedsYou"
  | "onQuoteNeedsYou"
  | "onDismissNeedsYou"
  | "isNeedsYouDismissing"
  | "onAnswerNeedsYou"
  | "onAnswerNeedsYouInConversation"
  | "answeringQuestionOptionIds"
  | "onPeekClose"
  | "onPeekCancelClose"
  | "onPeekRequestClose"
  | "onPeekDismiss"
  | "onSelectThread"
  | "isPeekHeldOpen"
> & {
  rowKey: string;
  item: NeedsYouItem;
  anchorElement: HTMLElement | null;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const taskThreadId = item.taskThreadId ?? "";
  const listedEntry = entryById.get(taskThreadId);
  const needsMetadata = Boolean(taskThreadId && !listedEntry);
  const [metadata, setMetadata] = useState<Thread | null>(() =>
    needsMetadata ? workbench.taskProgress.peekThreadMetadata(taskThreadId) : null,
  );
  useEffect(() => {
    if (!needsMetadata) return;
    let cancelled = false;
    void workbench.taskProgress.readThreadMetadata(taskThreadId).then((thread) => {
      if (!cancelled && thread) setMetadata(thread);
    });
    return () => {
      cancelled = true;
    };
  }, [needsMetadata, taskThreadId, workbench]);
  const unlisted = useMemo(
    () => (!listedEntry && metadata ? resolveUnlistedPeek(metadata) : null),
    [listedEntry, metadata, resolveUnlistedPeek],
  );

  const handleCancelClose = useCallback(
    (id?: string) => onPeekCancelClose(id ? rowKey : undefined),
    [onPeekCancelClose, rowKey],
  );
  const handleRequestClose = useCallback<HomeTaskPeekRequestClose>(
    (_id, context) => onPeekRequestClose(rowKey, context),
    [onPeekRequestClose, rowKey],
  );
  const handleClose = useCallback(() => onPeekClose(rowKey), [onPeekClose, rowKey]);
  const handleOpenItem = useCallback(() => {
    onPeekDismiss();
    onOpenNeedsYou(rowKey);
  }, [onOpenNeedsYou, onPeekDismiss, rowKey]);
  const handleQuote = useCallback(() => {
    onPeekDismiss();
    onQuoteNeedsYou(rowKey);
  }, [onPeekDismiss, onQuoteNeedsYou, rowKey]);
  const canQuote =
    item.kind === "question" ||
    (item.kind === "setup-request" && Boolean(item.routerConversationId));
  const quoteMention = useCallback(
    () => buildNeedsYouItemQuote(item, formatNeedsYouItemTitle(item, t)),
    [item, t],
  );
  const handleDismiss = useCallback(() => {
    onPeekDismiss();
    onDismissNeedsYou(rowKey);
  }, [onDismissNeedsYou, onPeekDismiss, rowKey]);
  const handleAnswer = useCallback(
    (optionId: string) => onAnswerNeedsYou(rowKey, optionId),
    [onAnswerNeedsYou, rowKey],
  );
  const handleAnswerInConversation = useCallback(() => {
    onPeekDismiss();
    onAnswerNeedsYouInConversation(rowKey);
  }, [onAnswerNeedsYouInConversation, onPeekDismiss, rowKey]);
  const dismissing = isNeedsYouDismissing(item);
  const answeringOptionId =
    item.kind === "question" ? answeringQuestionOptionIds[item.replyId] : undefined;

  const pendingQuestion = useMemo<PeekPendingQuestion>(() => {
    const q = item.kind === "question" ? item.reply?.question : undefined;
    return {
      key: rowKey,
      ...(q?.title?.trim() ? { title: q.title.trim() } : {}),
      ...(q?.background?.trim() ? { background: q.background.trim() } : {}),
      ...(q?.details?.trim() ? { details: q.details.trim() } : {}),
      prompt: q?.prompt || formatNeedsYouItemTitle(item, t),
      options: q?.options ?? [],
      ...(q ? { onAnswer: handleAnswer, onAnswerInConversation: handleAnswerInConversation } : {}),
      answeringOptionId,
      onDismiss: item.dismissible ? handleDismiss : undefined,
      dismissing: dismissing || Boolean(answeringOptionId),
    };
  }, [answeringOptionId, dismissing, handleAnswer, handleAnswerInConversation, handleDismiss, item, rowKey, t]);

  // Keep Needs You cards anchored to the pending action itself rather than
  // wrapping them in a Task execution status shell. Surface any linked Task as
  // a compact footer reference that opens the Task drawer on demand.
  const relatedEntry = listedEntry ?? unlisted?.entry;
  const relatedTask = useMemo<PeekRelatedTask | undefined>(() => {
    if (!taskThreadId) return undefined;
    const derived = relatedEntry
      ? (cardDerivedByThreadId.get(taskThreadId) ?? computeCardDerived(relatedEntry))
      : null;
    const title =
      derived?.title?.trim() ||
      metadata?.title?.trim() ||
      "";
    if (!title) return undefined;
    const status = relatedEntry?.status;
    return {
      threadId: taskThreadId,
      title,
      ...(status ? { status, statusLabel: t(`assistant.tasksRail.status.${status}`) } : {}),
      onOpen: () => {
        onPeekDismiss();
        onSelectThread(taskThreadId);
      },
    };
  }, [cardDerivedByThreadId, computeCardDerived, item, metadata, onPeekDismiss, onSelectThread, relatedEntry, t, taskThreadId]);

  return (
    <HomeTaskRailPeekShell
      threadId={rowKey}
      anchorElement={anchorElement}
      isPeekHeldOpen={isPeekHeldOpen}
      onPeekClose={handleClose}
      onPeekCancelClose={handleCancelClose}
      onPeekRequestClose={handleRequestClose}
    >
      <NeedsYouPeekCardContent
        timeLabel={item.timestamp ? progressTimeLabel(item.timestamp) : ""}
        question={pendingQuestion}
        quoteMention={canQuote ? quoteMention : undefined}
        onQuote={canQuote ? handleQuote : undefined}
        onOpenItem={item.kind !== "question" ? handleOpenItem : undefined}
        relatedTask={relatedTask}
      />
    </HomeTaskRailPeekShell>
  );
}

export const HomeTaskRailPeekHost = memo(function HomeTaskRailPeekHost({
  peekController,
  resolveCardElement,
  entryById,
  cardDerivedByThreadId,
  computeCardDerived,
  peekByThreadId,
  needsYouByKey,
  resolveUnlistedPeek,
  onOpenNeedsYou,
  onQuoteNeedsYou,
  onDismissNeedsYou,
  isNeedsYouDismissing,
  onAnswerNeedsYou,
  onAnswerNeedsYouInConversation,
  answeringQuestionOptionIds,
  isPeekHeldOpen,
  stoppingThreadIds,
  previewAttachments,
  onPeekClose,
  onPeekDismiss,
  onPeekSuspendForDrawer,
  onPeekCancelClose,
  onPeekRequestClose,
  onPeekMenuOpenChange,
  onSelectThread,
  onPrefetchThread,
  onOpenDeliverable,
  onOpenArtifact,
  onOpenAgent,
  onOpenWorkspace,
  onHandoffTask,
  onTogglePinned,
  onStopTask,
  onToggleArchive,
}: HomeTaskRailPeekHostProps) {
  const peekState = useSyncExternalStore(
    peekController.subscribe,
    peekController.get,
    peekController.get,
  );
  const activeThreadId = peekState.threadId;
  if (!activeThreadId) return null;
  const needsYouItem = needsYouByKey.get(activeThreadId);
  if (needsYouItem) {
    return (
      <HomeTaskRailNeedsYouPeek
        key={activeThreadId}
        rowKey={activeThreadId}
        item={needsYouItem}
        anchorElement={resolveCardElement(activeThreadId)}
        entryById={entryById}
        cardDerivedByThreadId={cardDerivedByThreadId}
        computeCardDerived={computeCardDerived}
        resolveUnlistedPeek={resolveUnlistedPeek}
        onOpenNeedsYou={onOpenNeedsYou}
        onQuoteNeedsYou={onQuoteNeedsYou}
        onDismissNeedsYou={onDismissNeedsYou}
        isNeedsYouDismissing={isNeedsYouDismissing}
        onAnswerNeedsYou={onAnswerNeedsYou}
        onAnswerNeedsYouInConversation={onAnswerNeedsYouInConversation}
        answeringQuestionOptionIds={answeringQuestionOptionIds}
        isPeekHeldOpen={isPeekHeldOpen}
        onPeekClose={onPeekClose}
        onPeekDismiss={onPeekDismiss}
        onPeekCancelClose={onPeekCancelClose}
        onPeekRequestClose={onPeekRequestClose}
        onSelectThread={onSelectThread}
      />
    );
  }
  const entry = entryById.get(activeThreadId);
  if (!entry) return null;
  const derived = cardDerivedByThreadId.get(activeThreadId) ?? computeCardDerived(entry);
  const peek = peekByThreadId.get(activeThreadId) ?? EMPTY_PEEK_DATA;
  const anchorElement = resolveCardElement(activeThreadId);

  return (
    <HomeTaskRailPeekOpen
      threadId={activeThreadId}
      syncEnabled={peekState.syncEnabled}
      entry={entry}
      derived={derived}
      peek={peek}
      anchorElement={anchorElement}
      isPeekHeldOpen={isPeekHeldOpen}
      stopping={stoppingThreadIds.includes(activeThreadId)}
      previewAttachments={previewAttachments}
      onPeekClose={onPeekClose}
      onPeekDismiss={onPeekDismiss}
      onPeekSuspendForDrawer={onPeekSuspendForDrawer}
      onPeekCancelClose={onPeekCancelClose}
      onPeekRequestClose={onPeekRequestClose}
      onPeekMenuOpenChange={onPeekMenuOpenChange}
      onSelectThread={onSelectThread}
      onPrefetchThread={onPrefetchThread}
      onOpenDeliverable={onOpenDeliverable}
      onOpenArtifact={onOpenArtifact}
      onOpenAgent={onOpenAgent}
      onOpenWorkspace={onOpenWorkspace}
      onHandoffTask={onHandoffTask}
      handoffMention={taskHandoffMention}
      onTogglePinned={onTogglePinned}
      onStopTask={onStopTask}
      onToggleArchive={onToggleArchive}
    />
  );
});
