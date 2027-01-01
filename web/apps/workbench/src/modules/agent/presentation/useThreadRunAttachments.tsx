import type { InlineHtmlSend } from "../../../shared/chat/markdown/context";
import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import type { Snapshot } from "valtio/vanilla";
import type { useDokodI18n } from "../../../i18n";
import { AgentMessageMarkdown, type ChatReplyCollapseControl } from "../../../shared/chat/ChatMarkdown";
import type { AgentConversationFlow, QuickReplyChoiceSource } from "../../../shared/chat/ConversationMessages";
import { ChatMessageScopeContext } from "../../../shared/chat/expansionState";
import { lazyInlineCard } from "../../../shared/chat/lazyInlineCard";
import type { PromptThreadPeekController } from "../../../shared/chat/promptThreadPeekContext";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import { ConnectorRequestCard } from "../../computers/presentation";
import type { ReplyQuote, ThreadService } from "../contract";
import { blockingConfirmationItemsEqual, type BlockingConfirmationItem } from "../domain/blockingConfirmationState";
import { sameStringSet } from "../domain/conversationDirectoryProjection";
import { choiceTaskStatuses } from "../domain/inlineChoiceDismissal";
import { projectSettledInteractions } from "../domain/interaction";
import { threadAcceptsInput, type ConversationMessage, type ThreadState } from "../domain/models";
import type { PublishedReply } from "../domain/publishedReplies";
import {
  buildChannelReplyAttachmentSignature,
  buildFallbackDispatchAttachmentSignature,
  createStableItemCache,
  stabilizeArrayByElementIdentity,
} from "../domain/runAttachmentStability";
import { extractRunDeliverables, type RunDeliverable } from "../domain/runDeliverables";
import {
  findRunsWithVisibleReplyOrActivity,
  indexRunDeliverableBodies,
  isLiveChannelReply,
  isRunDeliverableReply,
  prepareChannelReplies,
  projectBlockingConfirmations,
  projectInlineChoices,
  projectRequestCardAnchors,
  resolveChannelReplyArrivals,
  resolvePendingGuidanceReceipts,
  resolvePendingRequestRunIds,
} from "../domain/threadRunAttachmentsProjection";
import type { TaskSummaryDispatch } from "../domain/taskSummaryTransition";
import { sameDeliverableList } from "../domain/threadTaskTraceProjection";
import { DispatchKindBadge } from "./DispatchKindBadge";
import { isInlineRunDeliverable, RunDeliverableCards } from "./RunDeliverableCards";
import { SubTaskCard } from "./SubTaskCard";
import { AssistantOriginHeader, TaskExecutionStatusPill, type TaskHeaderUnreadTone } from "./TaskTraceBar";
import { ChannelReplyRow, InteractionCard, MemoWorkspaceFileProvider, renderChannelReplyFooter } from "./ThreadInlineViews";
import type { useThreadTaskTrace } from "./useThreadTaskTrace";

const CustomMCPRequestCard = lazyInlineCard(async () => ({
  default: await (await import("../../custom-mcp/presentation")).loadCustomMCPRequestCard(),
}));
const EnvironmentVariableRequestCard = lazyInlineCard(async () => ({
  default: (await import("../../environment-variables/presentation")).EnvironmentVariableRequestCard,
}));
const BrowserSignInRequestCard = lazyInlineCard(async () => ({
  default: (await import("../../browser/presentation/BrowserSignInRequestCard")).BrowserSignInRequestCard,
}));

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const EMPTY_BLOCKING_CONFIRMATION_ITEMS: readonly BlockingConfirmationItem[] = [];

type RunAttachments = ComponentProps<typeof AgentConversationFlow>["runAttachments"];
type RunAttachmentItem = NonNullable<RunAttachments>[number];
type ThreadSnapshot = Snapshot<ThreadState>;
type ExternalPendingConfirmations = { readonly items: readonly BlockingConfirmationItem[] };
type TaskTrace = ReturnType<typeof useThreadTaskTrace>;
type RequestRefresher = { refreshRequest(requestId: string): unknown };
type PreparedChannelReply = ReturnType<typeof prepareChannelReplies>[number];
type ChannelReplyFooterInput = Parameters<typeof renderChannelReplyFooter>[0];

interface AttachmentCallbacks extends Pick<TaskTrace,
  "jumpToLatestTask" | "jumpToMessage" | "requestStopDispatchedTask"
> {
  readonly buildAssistantCollapseControl: (replyId: string, content?: string, runId?: string) => ChatReplyCollapseControl;
  readonly handleSelectQuickReply?: (
    choice: string,
    source?: QuickReplyChoiceSource & { readonly taskTitle?: string },
    page?: InlineHtmlSend,
  ) => boolean | void;
  readonly handleEditQuickReply?: (
    choice: string,
    source?: QuickReplyChoiceSource & { readonly taskTitle?: string; readonly replyQuote?: ReplyQuote },
  ) => boolean | void;
  readonly onAcknowledgeUnreadTask?: (threadId: string) => void;
  readonly onSaveMessageToInbox?: (messageId: string) => void;
  readonly openAgentThread: (threadId: string) => void;
  readonly openLink: (href: string) => void;
  readonly prefetchAgentThread: (threadId: string) => Promise<void>;
  readonly selectReplyQuote: (quote: ReplyQuote) => void;
  readonly threadPeek: PromptThreadPeekController | null;
}
type AttachmentCallbacksRef = RefObject<AttachmentCallbacks>;

/**
 * Attachment elements are cached across renders until their signature changes, so
 * they are built by the module-level functions below: a handler written inside the
 * hook would keep the whole render it was built in alive, including that render's
 * table of every cached reply. Handlers here capture only these arguments and reach
 * the current callbacks through `callbacksRef`.
 */
function createStableAttachmentActions(callbacksRef: AttachmentCallbacksRef) {
  return {
    openLink: (href: string) => callbacksRef.current.openLink(href),
    acknowledgeUnreadTask: (threadId: string) => callbacksRef.current.onAcknowledgeUnreadTask?.(threadId),
    openAgentThread: (threadId: string) => callbacksRef.current.openAgentThread(threadId),
    prefetchAgentThread: (threadId: string) => callbacksRef.current.prefetchAgentThread(threadId),
  };
}

function buildDispatchAttachment({
  id,
  anchorRunId,
  taskThreadId,
  title,
  dispatchStatus,
  callbacksRef,
}: {
  readonly id: string;
  readonly anchorRunId: string;
  readonly taskThreadId: string;
  readonly title: string;
  readonly dispatchStatus: ComponentProps<typeof TaskExecutionStatusPill>["status"] | undefined;
  readonly callbacksRef: AttachmentCallbacksRef;
}): RunAttachmentItem {
  return {
    id,
    anchorRunId,
    missingAnchorBehavior: "hide",
    content: (
      <button
        type="button"
        className="dokod-dispatch-chip"
        data-status={dispatchStatus}
        data-dispatch-thread-id={taskThreadId}
        onPointerEnter={(event) => {
          if (event.pointerType !== "mouse" || event.buttons !== 0) return;
          callbacksRef.current.threadPeek?.onRowPointerEnter(
            taskThreadId,
            event.currentTarget,
            { placementMode: "conversation" },
          );
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "mouse") return;
          callbacksRef.current.threadPeek?.onRowPointerLeave(
            taskThreadId,
            event.relatedTarget,
          );
        }}
        onPointerDown={() => {
          callbacksRef.current.threadPeek?.onDismiss(taskThreadId);
        }}
        onPointerCancel={() => {
          callbacksRef.current.threadPeek?.onDismiss(taskThreadId);
        }}
        onClick={() => callbacksRef.current.openAgentThread(taskThreadId)}
      >
        <DispatchKindBadge />
        <span className="truncate">
          {title}
        </span>
        {dispatchStatus && dispatchStatus !== "running" ? (
          <TaskExecutionStatusPill
            threadId={taskThreadId}
            status={dispatchStatus}
            className="dokod-dispatch-chip-status"
          />
        ) : null}
      </button>
    ),
  };
}

function buildChannelReplyAttachment({
  item,
  threadId,
  t,
  canReply,
  pendingConfirmation,
  pendingChoiceBadgeLabel,
  hasSelectQuickReply,
  hasEditQuickReply,
  choicesDisabled,
  choicesDismissed,
  animateOnMount,
  collapsed,
  collapsedClues,
  taskStatusById,
  runningTaskIds,
  stoppingThreadIds,
  taskEnvironments,
  todoProgressByThreadId,
  unreadTaskTones,
  hasAcknowledgeUnread,
  canStopTask,
  inboxReferenceMessageId,
  inboxSavedItemId,
  inboxSaving,
  callbacksRef,
  stableActions,
}: Pick<ChannelReplyFooterInput, "taskStatusById" | "runningTaskIds"> &
  Pick<ChannelReplyFooterInput["shared"],
    "stoppingThreadIds" | "taskEnvironments" | "todoProgressByThreadId" | "unreadTaskTones"
  > & {
  readonly item: PreparedChannelReply;
  readonly threadId: string;
  readonly t: ReturnType<typeof useDokodI18n>["t"];
  readonly canReply: boolean;
  readonly pendingConfirmation: boolean;
  readonly pendingChoiceBadgeLabel: string;
  readonly hasSelectQuickReply: boolean;
  readonly hasEditQuickReply: boolean;
  readonly choicesDisabled: boolean | undefined;
  readonly choicesDismissed: boolean;
  readonly animateOnMount: boolean;
  /** Undefined when the reply cannot be collapsed. */
  readonly collapsed: boolean | undefined;
  readonly collapsedClues: ReactNode;
  readonly hasAcknowledgeUnread: boolean;
  readonly canStopTask: boolean;
  readonly inboxReferenceMessageId?: string;
  readonly inboxSavedItemId?: string;
  readonly inboxSaving?: boolean;
  readonly callbacksRef: AttachmentCallbacksRef;
  readonly stableActions: ReturnType<typeof createStableAttachmentActions>;
}): RunAttachmentItem {
  const {
    reply,
    replyAttachmentId,
    replyContent,
    copyableReplyText,
    replyQuote,
    replyTaskTitle,
    replyBodyWithoutChoices,
    replyOriginPrompts,
    replyOriginAutomation,
    replyOwnerKey,
    workspaceFileContext,
  } = item;
  const anchorRunId = reply.runId || null;
  const replyFooter = renderChannelReplyFooter({
    item,
    taskStatusById,
    runningTaskIds,
    shared: {
      stoppingThreadIds,
      taskEnvironments,
      todoProgressByThreadId,
      unreadTaskTones,
      onAcknowledgeUnreadTask: hasAcknowledgeUnread ? stableActions.acknowledgeUnreadTask : undefined,
      onJumpToLatestTask: (id) => callbacksRef.current.jumpToLatestTask(id, replyOwnerKey),
      onOpenTask: stableActions.openAgentThread,
      onPrefetchTask: stableActions.prefetchAgentThread,
      onStopTask: canStopTask ? (id, control) => callbacksRef.current.requestStopDispatchedTask(id, control) : undefined,
    },
  });
  return {
    id: replyAttachmentId,
    anchorRunId,
    occurredAt: Date.parse(reply.createdAt),
    content: (
      <ChannelReplyRow
        replyAttachmentId={replyAttachmentId}
        replyId={reply.id || undefined}
        runId={reply.runId || undefined}
        hasTaskFooter={Boolean(replyFooter)}
        createdAt={reply.createdAt}
        copyableText={copyableReplyText}
        copyAriaLabel={t("agent.conversation.copyMessageAria")}
        copiedLabel={t("common.actions.copied")}
        copyFailedLabel={t("agent.conversation.copyFailed")}
        replyAriaLabel={t("agent.conversation.replyAction")}
        canReply={canReply}
        pendingConfirmation={pendingConfirmation}
        replyQuote={canReply ? (replyQuote ?? undefined) : undefined}
        onReply={
          canReply && replyQuote
            ? () => callbacksRef.current.selectReplyQuote(replyQuote)
            : undefined
        }
        saveToInbox={
          inboxReferenceMessageId
            ? {
                label: t(
                  inboxSavedItemId
                    ? "common.chat.messages.savedInInbox"
                    : "common.chat.messages.saveToInbox",
                ),
                savedItemId: inboxSavedItemId,
                saving: Boolean(inboxSaving),
                onSave: () => callbacksRef.current.onSaveMessageToInbox?.(inboxReferenceMessageId),
              }
            : undefined
        }
      >
        <ChatMessageScopeContext.Provider value={replyAttachmentId}>
        <MemoWorkspaceFileProvider
          threadId={workspaceFileContext.threadId}
          runId={workspaceFileContext.runId}
        >
          <AgentMessageMarkdown
            content={replyContent}
            streamKey={`${threadId}:${replyAttachmentId}`}
            animateOnMount={animateOnMount}
            onLinkClick={stableActions.openLink}
            extractChoices={hasSelectQuickReply}
            onSelectChoice={
              hasSelectQuickReply
                ? (choice, page) =>
                    callbacksRef.current.handleSelectQuickReply?.(choice, {
                      messageId: replyAttachmentId,
                      runId: reply.runId || undefined,
                      bodyText: replyBodyWithoutChoices,
                      rawText: replyContent,
                      taskTitle: replyTaskTitle,
                    }, page)
                : undefined
            }
            onEditChoice={
              hasEditQuickReply
                ? (choice) =>
                    callbacksRef.current.handleEditQuickReply?.(choice, {
                      messageId: replyAttachmentId,
                      runId: reply.runId || undefined,
                      bodyText: replyBodyWithoutChoices,
                      rawText: replyContent,
                      taskTitle: replyTaskTitle,
                      replyQuote: replyQuote ?? undefined,
                    })
                : undefined
            }
            choicesDisabled={choicesDisabled}
            choicesDismissed={choicesDismissed}
            pendingConfirmation={pendingConfirmation}
            pendingConfirmationLabel={
              hasSelectQuickReply ? pendingChoiceBadgeLabel : undefined
            }
            header={
              replyOriginPrompts.length > 0 || replyOriginAutomation ? (
                <AssistantOriginHeader
                  origins={replyOriginPrompts}
                  automationOrigin={replyOriginAutomation}
                  onJump={(targetId) => callbacksRef.current.jumpToMessage(targetId)}
                />
              ) : undefined
            }
            footer={replyFooter}
            collapseControl={
              collapsed !== undefined
                ? {
                    collapsed,
                    ...(collapsedClues ? { collapsedClues } : {}),
                    onToggle: () =>
                      callbacksRef.current
                        .buildAssistantCollapseControl(
                          replyAttachmentId,
                          replyContent,
                          anchorRunId || undefined,
                        )
                        .onToggle(),
                  }
                : undefined
            }
          />
        </MemoWorkspaceFileProvider>
        </ChatMessageScopeContext.Provider>
      </ChannelReplyRow>
    ),
  };
}

/** Whether a reply that just arrived should play its entrance; an expired arrival is forgotten. */
function takeLiveChannelReply(liveAtById: Map<string, number>, replyId: string): boolean {
  const recordedAt = liveAtById.get(replyId);
  if (recordedAt === undefined) return false;
  if (!isLiveChannelReply(recordedAt, Date.now())) {
    liveAtById.delete(replyId);
    return false;
  }
  return true;
}

export function useThreadRequestCards({
  service,
  state,
  messages,
  readOnlyCards,
  externalPendingConfirmations,
  openSubTask,
  environmentVariableService,
  customMCPService,
  connectorGuidance,
  browserSignIns,
}: {
  readonly service: ThreadService;
  readonly state: Pick<ThreadSnapshot, "thread" | "messages" | "phase">;
  readonly messages?: readonly ConversationMessage[];
  readonly readOnlyCards: boolean;
  readonly externalPendingConfirmations?: ExternalPendingConfirmations;
  readonly openSubTask: (childId: string, title?: string, agentKey?: string) => void;
  readonly environmentVariableService: RequestRefresher;
  readonly customMCPService: RequestRefresher;
  readonly connectorGuidance: RequestRefresher;
  readonly browserSignIns: RequestRefresher;
}) {
  const effectiveMessages = messages ?? state.messages;
  const requestCardsCacheRef = useRef<{
    signature: string;
    value: {
      id: string;
      anchorRunId: string;
      placement: "in-reply";
      missingAnchorBehavior: "trailing";
      occurredAt?: number;
      anchorOrdinal?: number;
      content: ReactNode;
    }[];
  }>({ signature: "", value: [] });
  const requestCardAttachments = useMemo(() => {
    const { signature, entries } = projectRequestCardAnchors(effectiveMessages, state.thread.id, readOnlyCards);
    if (signature === requestCardsCacheRef.current.signature) {
      return requestCardsCacheRef.current.value;
    }
    const out: typeof requestCardsCacheRef.current.value = [];
    for (const entry of entries) {
      const card = {
        cardId: entry.id,
        readOnly: readOnlyCards,
        createdAt: entry.occurredAt,
        onReply: readOnlyCards ? undefined : (quote: ReplyQuote) => service.selectReplyQuote(quote),
      };
      let content: ReactNode;
      if (entry.cardKind === "environment_variable") {
        content = <EnvironmentVariableRequestCard requestId={entry.requestId} {...card} />;
      } else if (entry.cardKind === "custom_mcp") {
        content = <CustomMCPRequestCard requestId={entry.requestId} {...card} />;
      } else if (entry.cardKind === "connector") {
        content = <ConnectorRequestCard requestId={entry.requestId} {...card} />;
      } else if (entry.cardKind === "browser_sign_in") {
        content = <BrowserSignInRequestCard requestId={entry.requestId} {...card} />;
      } else if (entry.cardKind === "subtask") {
        content = (
          <SubTaskCard
            rootThreadId={state.thread.id}
            childId={entry.requestId}
            onOpen={openSubTask}
            {...card}
          />
        );
      } else {
        continue;
      }
      out.push({
        id: entry.id,
        anchorRunId: entry.runId,
        placement: "in-reply",
        missingAnchorBehavior: "trailing",
        ...(entry.occurredAt > 0 ? { occurredAt: entry.occurredAt } : {}),
        ...(entry.anchorOrdinal > 0 ? { anchorOrdinal: entry.anchorOrdinal } : {}),
        content,
      });
    }
    requestCardsCacheRef.current = { signature, value: out };
    return out;
  }, [effectiveMessages, openSubTask, readOnlyCards, service, state.thread.id]);
  const pendingRequestRunIds = useMemo(
    () => resolvePendingRequestRunIds(externalPendingConfirmations?.items),
    [externalPendingConfirmations?.items],
  );
  const settledResultNoticesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    settledResultNoticesRef.current.clear();
  }, [state.thread.id]);
  useEffect(() => {
    if (state.phase !== "ready") return;
    for (const message of state.messages) {
      const continuation = message.notice?.continuation;
      const requestId = continuation?.requestId;
      if (message.notice?.noticeKind !== "continuation" || !requestId) continue;
      const noticeKey = `${message.id}:${message.version}`;
      if (settledResultNoticesRef.current.has(noticeKey)) continue;
      settledResultNoticesRef.current.add(noticeKey);
      if (continuation.kind === "environment_variable") {
        void environmentVariableService.refreshRequest(requestId);
      } else if (continuation.kind === "custom_mcp") {
        void customMCPService.refreshRequest(requestId);
      } else if (continuation.kind === "connector") {
        void connectorGuidance.refreshRequest(requestId);
      } else if (continuation.kind === "browser_sign_in") {
        void browserSignIns.refreshRequest(requestId);
      }
    }
  }, [browserSignIns, connectorGuidance, customMCPService, environmentVariableService, state.messages, state.phase]);
  return { requestCardAttachments, pendingRequestRunIds };
}

/** Questions the Agent asked that are answered or closed, each back where it was asked. Open ones stay at the bottom. */
export function useSettledInteractionCards({
  service,
  state,
  messages,
  interactions: interactionsOverride,
  onLinkClick,
}: {
  readonly service: ThreadService;
  readonly state: Pick<ThreadSnapshot, "messages" | "interactions" | "focusedInteractions" | "historyFocus">;
  readonly messages?: readonly ConversationMessage[];
  readonly interactions?: ThreadSnapshot["interactions"];
  /** Must keep its identity between renders. */
  readonly onLinkClick: (href: string) => void;
}): readonly RunAttachmentItem[] {
  const cacheRef = useRef(createStableItemCache<RunAttachmentItem>());
  const interactions = interactionsOverride ?? (state.historyFocus ? state.focusedInteractions : state.interactions);
  const effectiveMessages = messages ?? state.messages;
  return useMemo(
    () =>
      cacheRef.current.reconcile(
        projectSettledInteractions(interactions, effectiveMessages).map(
          ({ id, runId, interaction, anchorOrdinal }) => ({
            id,
            signature: `${runId}:${interaction.status}:${interaction.answer?.id ?? ""}:${anchorOrdinal ?? ""}`,
            build: (): RunAttachmentItem => ({
              id,
              anchorRunId: runId,
              placement: "in-reply",
              missingAnchorBehavior: "hide",
              ...(anchorOrdinal !== undefined ? { anchorOrdinal } : {}),
              content: <InteractionCard interaction={interaction} service={service} onLinkClick={onLinkClick} />,
            }),
          }),
        ),
      ),
    [effectiveMessages, interactions, onLinkClick, service],
  );
}

export function useThreadDeliverableAttachments({
  activeAttachmentId,
  activeDriveItemId,
  channelReplies,
  onCiteAttachment,
  onOpenAttachmentInSidebar,
  onOpenDriveItemInSidebar,
  openWebsiteInSidebar,
  renderedConversation,
  service,
}: {
  readonly activeAttachmentId?: string;
  readonly activeDriveItemId?: string;
  readonly channelReplies: readonly PublishedReply[];
  readonly onCiteAttachment?: ComponentProps<typeof RunDeliverableCards>["onCiteAttachment"];
  readonly onOpenAttachmentInSidebar: NonNullable<ComponentProps<typeof RunDeliverableCards>["onOpenAttachmentInSidebar"]>;
  readonly onOpenDriveItemInSidebar: NonNullable<ComponentProps<typeof RunDeliverableCards>["onOpenDriveItemInSidebar"]>;
  readonly openWebsiteInSidebar: NonNullable<ComponentProps<typeof RunDeliverableCards>["onOpenWebsite"]>;
  readonly renderedConversation: Pick<TaskTrace["renderedConversation"], "messages">;
  readonly service: Pick<ThreadService, "historicalAttachments">;
}) {
  const deliverableRunCacheRef = useRef<
    Map<
      string,
      {
        readonly deliverables: readonly RunDeliverable[];
        readonly activeAttachmentId: string | undefined;
        readonly activeDriveItemId: string | undefined;
        readonly attachments: ThreadService["historicalAttachments"];
        readonly onOpenWebsite: typeof openWebsiteInSidebar;
        readonly onOpenAttachmentInSidebar: typeof onOpenAttachmentInSidebar;
        readonly onOpenDriveItemInSidebar: typeof onOpenDriveItemInSidebar;
        readonly onCiteAttachment: typeof onCiteAttachment;
        readonly entry: {
          id: string;
          anchorRunId: string;
          placement: "in-reply";
          missingAnchorBehavior: "hide";
          content: ReactNode;
        };
      }
    >
  >(new Map());
  const prevDeliverableAttachmentsRef = useRef<
    {
      id: string;
      anchorRunId: string;
      placement: "in-reply";
      missingAnchorBehavior: "hide";
      content: ReactNode;
    }[]
  >([]);
  const prevDeliverableInputsRef = useRef<{
    readonly assistantMessages: readonly ConversationMessage[];
    readonly channelReplies: typeof channelReplies;
    readonly activeAttachmentId: typeof activeAttachmentId;
    readonly activeDriveItemId: typeof activeDriveItemId;
    readonly attachments: ThreadService["historicalAttachments"];
    readonly openWebsiteInSidebar: typeof openWebsiteInSidebar;
    readonly onOpenAttachmentInSidebar: typeof onOpenAttachmentInSidebar;
    readonly onOpenDriveItemInSidebar: typeof onOpenDriveItemInSidebar;
    readonly onCiteAttachment: typeof onCiteAttachment;
  } | null>(null);
  const deliverableAttachments = useMemo(() => {
    const assistantMessages = renderedConversation.messages.filter(isRunDeliverableReply);
    const prevInputs = prevDeliverableInputsRef.current;
    if (
      prevInputs &&
      prevInputs.channelReplies === channelReplies &&
      prevInputs.activeAttachmentId === activeAttachmentId &&
      prevInputs.activeDriveItemId === activeDriveItemId &&
      prevInputs.attachments === service.historicalAttachments &&
      prevInputs.openWebsiteInSidebar === openWebsiteInSidebar &&
      prevInputs.onOpenAttachmentInSidebar === onOpenAttachmentInSidebar &&
      prevInputs.onOpenDriveItemInSidebar === onOpenDriveItemInSidebar &&
      prevInputs.onCiteAttachment === onCiteAttachment &&
      prevInputs.assistantMessages.length === assistantMessages.length &&
      prevInputs.assistantMessages.every((item, idx) => item === assistantMessages[idx])
    ) {
      return prevDeliverableAttachmentsRef.current;
    }
    prevDeliverableInputsRef.current = {
      assistantMessages,
      channelReplies,
      activeAttachmentId,
      activeDriveItemId,
      attachments: service.historicalAttachments,
      openWebsiteInSidebar,
      onOpenAttachmentInSidebar,
      onOpenDriveItemInSidebar,
      onCiteAttachment,
    };
    const { bodiesByRunId, activeRunIds } = indexRunDeliverableBodies(assistantMessages, channelReplies);
    const nextCache = new Map(deliverableRunCacheRef.current);
    const seenRuns = new Set<string>();
    const out: {
      id: string;
      anchorRunId: string;
      placement: "in-reply";
      missingAnchorBehavior: "hide";
      content: ReactNode;
    }[] = [];
    for (const [runId, bodies] of bodiesByRunId) {
      const deliverables = extractRunDeliverables(bodies, window.location.origin, {
        cache: !activeRunIds.has(runId),
      }).filter(
        (deliverable) => !isInlineRunDeliverable(deliverable),
      );
      if (!deliverables.length) continue;
      seenRuns.add(runId);
      const cached = nextCache.get(runId);
      if (
        cached &&
        cached.activeAttachmentId === activeAttachmentId &&
        cached.activeDriveItemId === activeDriveItemId &&
        cached.attachments === service.historicalAttachments &&
        cached.onOpenWebsite === openWebsiteInSidebar &&
        cached.onOpenAttachmentInSidebar === onOpenAttachmentInSidebar &&
        cached.onOpenDriveItemInSidebar === onOpenDriveItemInSidebar &&
        cached.onCiteAttachment === onCiteAttachment &&
        sameDeliverableList(cached.deliverables, deliverables)
      ) {
        out.push(cached.entry);
        continue;
      }
      const entry = {
        id: `deliverables:${runId}`,
        anchorRunId: runId,
        placement: "in-reply" as const,
        missingAnchorBehavior: "hide" as const,
        content: (
          <RunDeliverableCards
            deliverables={deliverables}
            attachments={service.historicalAttachments}
            activeAttachmentId={activeAttachmentId}
            activeDriveItemId={activeDriveItemId}
            onOpenWebsite={openWebsiteInSidebar}
            onOpenAttachmentInSidebar={onOpenAttachmentInSidebar}
            onOpenDriveItemInSidebar={onOpenDriveItemInSidebar}
            onCiteAttachment={onCiteAttachment}
          />
        ),
      };
      nextCache.set(runId, {
        deliverables,
        activeAttachmentId,
        activeDriveItemId,
        attachments: service.historicalAttachments,
        onOpenWebsite: openWebsiteInSidebar,
        onOpenAttachmentInSidebar,
        onOpenDriveItemInSidebar,
        onCiteAttachment,
        entry,
      });
      out.push(entry);
    }
    for (const key of nextCache.keys()) {
      if (!seenRuns.has(key)) nextCache.delete(key);
    }
    deliverableRunCacheRef.current = nextCache;
    const prev = prevDeliverableAttachmentsRef.current;
    if (prev.length === out.length && prev.every((item, idx) => item === out[idx])) {
      return prev;
    }
    prevDeliverableAttachmentsRef.current = out;
    return out;
  }, [
    activeAttachmentId,
    activeDriveItemId,
    channelReplies,
    onCiteAttachment,
    onOpenAttachmentInSidebar,
    onOpenDriveItemInSidebar,
    openWebsiteInSidebar,
    renderedConversation.messages,
    service.historicalAttachments,
  ]);
  return { deliverableAttachments, deliverableRunCacheRef };
}

export function useThreadRunAttachments({
  trace,
  buildAssistantCollapseControl,
  choicesDisabled,
  deliverableAttachments,
  dialogueOnly,
  externalPendingConfirmations,
  handleSelectQuickReply,
  handleEditQuickReply,
  locale,
  mentions,
  onAcknowledgeUnreadTask,
  onSaveMessageToInbox,
  openAgentThread,
  openLink,
  ownerDecisionRunIds,
  pendingChoiceBadgeLabel,
  prefetchAgentThread,
  publishedReplies,
  readOnlyCards,
  referenceMessageIdByReplyId,
  renderReferenceMessage,
  replyTaskTitles,
  requestCardAttachments,
  resolvedRunTaskTitles,
  resumedTaskIds,
  runAttachments,
  savedInboxMessageIds,
  savingInboxMessageIds,
  selectReplyQuote,
  state,
  stoppingTaskIds,
  t,
  taskEnvironments,
  threadPeek,
  unreadTaskTones,
  workDispatches,
}: {
  readonly trace: TaskTrace;
  readonly buildAssistantCollapseControl: (replyId: string, content?: string, runId?: string) => ChatReplyCollapseControl;
  readonly choicesDisabled?: boolean;
  readonly deliverableAttachments: readonly RunAttachmentItem[];
  readonly dialogueOnly: boolean;
  readonly externalPendingConfirmations?: ExternalPendingConfirmations;
  readonly handleSelectQuickReply?: (
    choice: string,
    source?: QuickReplyChoiceSource & { readonly taskTitle?: string },
  ) => boolean | void;
  readonly handleEditQuickReply?: (
    choice: string,
    source?: QuickReplyChoiceSource & { readonly taskTitle?: string; readonly replyQuote?: ReplyQuote },
  ) => boolean | void;
  readonly locale: ReturnType<typeof useDokodI18n>["locale"];
  readonly mentions: ReadonlyMap<string, string>;
  readonly onAcknowledgeUnreadTask?: (threadId: string) => void;
  readonly onSaveMessageToInbox?: (messageId: string) => void;
  readonly openAgentThread: (threadId: string) => void;
  readonly openLink: (href: string) => void;
  readonly ownerDecisionRunIds?: ReadonlySet<string>;
  readonly pendingChoiceBadgeLabel: string;
  readonly prefetchAgentThread: (threadId: string) => Promise<void>;
  readonly publishedReplies: readonly PublishedReply[];
  readonly readOnlyCards: boolean;
  readonly referenceMessageIdByReplyId?: ReadonlyMap<string, string>;
  readonly renderReferenceMessage?: (message: ConversationMessage) => ReactNode;
  readonly replyTaskTitles: Readonly<Record<string, string>>;
  readonly requestCardAttachments: readonly RunAttachmentItem[];
  readonly resolvedRunTaskTitles: ReadonlyMap<string, string>;
  readonly resumedTaskIds: ReadonlySet<string>;
  readonly runAttachments: RunAttachments;
  readonly savedInboxMessageIds?: Readonly<Record<string, string>>;
  readonly savingInboxMessageIds?: ReadonlySet<string>;
  readonly selectReplyQuote: (quote: ReplyQuote) => void;
  readonly state: Pick<ThreadSnapshot,
    "thread" | "phase" | "runs" | "guidanceMessageQuotes" | "choiceAnswerEvidence" |
    "pendingInputs" | "queuedInputs" | "interactions" | "snapshotAuthoritative"
  >;
  readonly stoppingTaskIds: ReadonlySet<string>;
  readonly t: ReturnType<typeof useDokodI18n>["t"];
  readonly taskEnvironments?: Readonly<Record<string, TaskWorkspaceEnvironment>>;
  readonly threadPeek: PromptThreadPeekController | null;
  readonly unreadTaskTones?: Readonly<Record<string, TaskHeaderUnreadTone>>;
  readonly workDispatches: readonly TaskSummaryDispatch[];
}) {
  const {
    renderedConversation,
    taskTrace,
    channelReplies,
    dispatchEntries,
    dispatchThreadsByRun,
    threadIdByHandoffId,
    runLinksByRunId,
    runReportThreads,
    taskStatusById,
    effectiveRunActivities,
    runningTaskIds,
    channelReplyTaskLinks,
    resolveBubbleTaskStatuses,
    threadById,
    resolveTaskTodoProgress,
    filterVisibleTaskLinks,
    resolveSupersededTaskIds,
    jumpToLatestTask,
    canStopDispatchedTask,
    requestStopDispatchedTask,
    jumpToMessage,
  } = trace;
  const liveChannelReplyRef = useRef<{
    scopeKey: string;
    baselineSettled: boolean;
    seenIds: Set<string>;
    liveAtById: Map<string, number>;
  }>({
    scopeKey: "",
    baselineSettled: false,
    seenIds: new Set(),
    liveAtById: new Map(),
  });
  {
    const replyScopeKey = state.thread.id;
    if (liveChannelReplyRef.current.scopeKey !== replyScopeKey) {
      liveChannelReplyRef.current = {
        scopeKey: replyScopeKey,
        baselineSettled: false,
        seenIds: new Set(),
        liveAtById: new Map(),
      };
    }
    const tracker = liveChannelReplyRef.current;
    const nowMs = tracker.baselineSettled ? Date.now() : 0;
    const { seen, live } = resolveChannelReplyArrivals(
      publishedReplies,
      channelReplies,
      tracker.seenIds,
      tracker.baselineSettled,
      nowMs,
    );
    for (const id of seen) tracker.seenIds.add(id);
    if (!tracker.baselineSettled && state.phase === "ready") tracker.baselineSettled = true;
    for (const id of live) {
      tracker.liveAtById.set(id, nowMs);
      if (tracker.liveAtById.size > 32) {
        tracker.liveAtById.delete(tracker.liveAtById.keys().next().value!);
      }
    }
  }
  const preparedChannelReplies = useMemo(() => {
    if (!channelReplies.length) return [];
    return prepareChannelReplies({
      channelReplies,
      channelReplyTaskLinks,
      dialogueOnly,
      effectiveRunActivities,
      extractChoices: Boolean(handleSelectQuickReply),
      fallbackImageLabel: t("common.chat.markdown.imageFallback"),
      filterVisibleTaskLinks,
      origin: window.location.origin,
      replyTaskTitles,
      resolveBubbleTaskStatuses,
      resolveSupersededTaskIds,
      resolvedRunTaskTitles,
      threadIdByHandoffId,
      threadId: state.thread.id,
      taskTrace,
      runLinksByRunId,
      runReportThreads,
    });
  }, [
    channelReplies,
    channelReplyTaskLinks,
    dialogueOnly,
    effectiveRunActivities,
    filterVisibleTaskLinks,
    handleSelectQuickReply,
    replyTaskTitles,
    resolveBubbleTaskStatuses,
    resolveSupersededTaskIds,
    resolvedRunTaskTitles,
    threadIdByHandoffId,
    state.thread.id,
    t,
    taskTrace,
    runLinksByRunId,
    runReportThreads,
  ]);
  const pendingGuidanceReceipts = useMemo(
    () => resolvePendingGuidanceReceipts(state.runs, state.guidanceMessageQuotes),
    [state.guidanceMessageQuotes, state.runs],
  );
  const prevDismissedChoicesRef = useRef<ReadonlySet<string>>(EMPTY_STRING_SET);
  const { dismissed: dismissedChoiceMessageIds, open: openChoiceIds } = useMemo(() => {
    const { dismissed, open } = projectInlineChoices({
      messages: renderedConversation.messages,
      runs: renderedConversation.runs,
      preparedChannelReplies,
      ownerDecisionRunIds,
      messageTaskLinksByMessageId: taskTrace?.byMessageId,
      taskStatuses: choiceTaskStatuses(taskStatusById, resumedTaskIds),
      dispatchThreadsByRun,
      workDispatches,
      pendingInputs: state.pendingInputs,
      queuedInputs: state.queuedInputs,
      guidanceReceipts: pendingGuidanceReceipts,
      answeredEvidence: state.choiceAnswerEvidence,
      isRouterConversation: state.thread.origin === "router" || dialogueOnly,
      mentions,
    });
    if (!sameStringSet(prevDismissedChoicesRef.current, dismissed)) {
      prevDismissedChoicesRef.current = dismissed.size > 0 ? dismissed : EMPTY_STRING_SET;
    }
    return { dismissed: prevDismissedChoicesRef.current, open };
  }, [
    dialogueOnly,
    dispatchThreadsByRun,
    mentions,
    ownerDecisionRunIds,
    pendingGuidanceReceipts,
    preparedChannelReplies,
    renderedConversation.messages,
    renderedConversation.runs,
    state.choiceAnswerEvidence,
    state.pendingInputs,
    state.queuedInputs,
    state.thread.origin,
    resumedTaskIds,
    taskStatusById,
    taskTrace,
    workDispatches,
  ]);
  const prevBlockingConfirmationItemsRef = useRef(EMPTY_BLOCKING_CONFIRMATION_ITEMS);
  const prevPendingConfirmationIdsRef = useRef(EMPTY_STRING_SET);
  const { blockingConfirmationItems, pendingConfirmationIds } = useMemo(() => {
    const next = projectBlockingConfirmations({
      externalItems: externalPendingConfirmations?.items,
      preparedChannelReplies,
      readOnly: readOnlyCards,
      interactions: state.interactions,
      snapshotAuthoritative: state.snapshotAuthoritative,
    });
    if (!blockingConfirmationItemsEqual(prevBlockingConfirmationItemsRef.current, next.blockingConfirmationItems)) {
      prevBlockingConfirmationItemsRef.current = next.blockingConfirmationItems.length
        ? next.blockingConfirmationItems
        : EMPTY_BLOCKING_CONFIRMATION_ITEMS;
    }
    if (!sameStringSet(prevPendingConfirmationIdsRef.current, next.pendingConfirmationIds)) {
      prevPendingConfirmationIdsRef.current = next.pendingConfirmationIds.size
        ? next.pendingConfirmationIds
        : EMPTY_STRING_SET;
    }
    return {
      blockingConfirmationItems: prevBlockingConfirmationItemsRef.current,
      pendingConfirmationIds: prevPendingConfirmationIdsRef.current,
    };
  }, [
    externalPendingConfirmations?.items,
    preparedChannelReplies,
    readOnlyCards,
    state.interactions,
    state.snapshotAuthoritative,
  ]);
  const attachmentCallbacks: AttachmentCallbacks = {
    onSaveMessageToInbox,
    requestStopDispatchedTask,
    openLink,
    handleSelectQuickReply,
    handleEditQuickReply,
    onAcknowledgeUnreadTask,
    jumpToLatestTask,
    jumpToMessage,
    openAgentThread,
    prefetchAgentThread,
    threadPeek,
    selectReplyQuote,
    buildAssistantCollapseControl,
  };
  const attachmentCallbacksRef = useRef(attachmentCallbacks);
  attachmentCallbacksRef.current = attachmentCallbacks;
  const [stableActions] = useState(() => createStableAttachmentActions(attachmentCallbacksRef));
  const dispatchAttachmentCacheRef = useRef(createStableItemCache<RunAttachmentItem>());
  const channelReplyAttachmentCacheRef = useRef(createStableItemCache<RunAttachmentItem>());
  const combinedRunAttachmentsRef = useRef<readonly RunAttachmentItem[]>([]);
  const { combinedRunAttachments, inlineChannelRepliesByReplyId } = useMemo(
    () => {
      const coveredRunIds = findRunsWithVisibleReplyOrActivity(
        renderedConversation.messages,
        channelReplies,
        renderedConversation.runs,
      );
      const dispatchSpecEntries: {
        readonly id: string;
        readonly signature: string;
        readonly build: () => RunAttachmentItem;
      }[] = [];
      for (const { anchorRunId, taskThreadId, title } of dispatchEntries) {
        if (dialogueOnly && coveredRunIds.has(anchorRunId)) continue;
        const trimmedTitle = title.trim();
        const dispatchStatus = taskStatusById.get(taskThreadId);
        const id = `dispatch:${taskThreadId}`;
        dispatchSpecEntries.push({
          id,
          signature: buildFallbackDispatchAttachmentSignature({
            anchorRunId,
            taskThreadId,
            title: trimmedTitle,
            dispatchStatus,
            locale,
          }),
          build: () => buildDispatchAttachment({
            id,
            anchorRunId,
            taskThreadId,
            title: trimmedTitle || t("agent.conversation.dispatchedLabel"),
            dispatchStatus,
            callbacksRef: attachmentCallbacksRef,
          }),
        });
      }
      const fallbackDispatchAttachments =
        dispatchAttachmentCacheRef.current.reconcile(dispatchSpecEntries);

      const inlineChannelRepliesByReplyId = new Map<
        string,
        { readonly content: ReactNode; readonly signature: string }
      >();
      if (renderReferenceMessage) {
        const hasSelectQuickReply = Boolean(handleSelectQuickReply);
        const hasEditQuickReply = Boolean(handleEditQuickReply);
        const hasAcknowledgeUnread = Boolean(onAcknowledgeUnreadTask);
        const canThreadAcceptInput =
          !state.thread.readOnlyReason && threadAcceptsInput(state.thread.status);

        const channelReplySpecEntries = preparedChannelReplies.map((item) => {
          const {
            reply,
            replyAttachmentId,
            replyContent,
            copyableReplyText,
            replyQuote,
            replyTaskTitle,
            replyBodyWithoutChoices,
            replyOriginPrompts,
            replyOriginAutomation,
            replyFooterLinks,
            replyDispatchedLinks,
            replyTaskStatuses,
            replySupersededTaskIds,
            replyRunningThreadIds,
            replyOwnerKey,
          } = item;
          const canReplyToChannelItem = Boolean(replyQuote && canThreadAcceptInput);
          const anchorRunId = reply.runId || null;
          const choicesDismissed = dismissedChoiceMessageIds.has(replyAttachmentId);
          const isPendingConfirmation = pendingConfirmationIds.has(replyAttachmentId);
          const replyTodoProgressByThreadId = resolveTaskTodoProgress(
            replyFooterLinks,
            replyOwnerKey,
          );
          const collapseControl =
            dialogueOnly && reply.kind !== "question"
              ? buildAssistantCollapseControl(replyAttachmentId, replyContent, anchorRunId || undefined)
              : undefined;
          const collapseState: "none" | "collapsed" | "expanded" = !collapseControl
            ? "none"
            : collapseControl.collapsed
              ? "collapsed"
              : "expanded";
          const inboxReferenceMessageId =
            onSaveMessageToInbox && reply.kind === "reply"
              ? referenceMessageIdByReplyId?.get(reply.id)
              : undefined;
          const inboxSavedItemId = inboxReferenceMessageId
            ? savedInboxMessageIds?.[inboxReferenceMessageId]
            : undefined;
          const inboxSaving = Boolean(
            inboxReferenceMessageId && savingInboxMessageIds?.has(inboxReferenceMessageId),
          );
          const signature = buildChannelReplyAttachmentSignature({
            threadId: state.thread.id,
            replyAttachmentId,
            anchorRunId,
            createdAt: reply.createdAt,
            locale,
            replyContent,
            copyableReplyText,
            replyBodyWithoutChoices,
            replyTaskTitle,
            canReply: canReplyToChannelItem,
            hasReplyQuote: Boolean(replyQuote),
            originReturnRevision: undefined,
            hasAcknowledgeUnread,
            hasSelectQuickReply,
            hasEditQuickReply,
            choicesDisabled: Boolean(choicesDisabled),
            choicesDismissed,
            pendingConfirmation: isPendingConfirmation,
            replyOriginPrompts,
            replyOriginAutomation,
            replyDispatchedLinks,
            replyFooterLinks,
            taskStatusById,
            replyTaskStatuses,
            replySupersededTaskIds,
            runningTaskIds,
            replyRunningThreadIds,
            replyTodoProgressByThreadId,
            taskEnvironments,
            unreadTaskTones,
            collapseState,
            inboxSaveState: inboxReferenceMessageId
              ? `${inboxReferenceMessageId}:${inboxSavedItemId ?? ""}:${inboxSaving ? "1" : "0"}`
              : "",
          });
          return {
            id: replyAttachmentId,
            signature,
            build: () => buildChannelReplyAttachment({
              item,
              threadId: state.thread.id,
              t,
              canReply: canReplyToChannelItem,
              pendingConfirmation: isPendingConfirmation,
              pendingChoiceBadgeLabel,
              hasSelectQuickReply,
              hasEditQuickReply,
              choicesDisabled,
              choicesDismissed,
              animateOnMount: takeLiveChannelReply(liveChannelReplyRef.current.liveAtById, reply.id),
              collapsed: collapseControl?.collapsed,
              collapsedClues: collapseControl?.collapsedClues,
              taskStatusById,
              runningTaskIds,
              stoppingThreadIds: stoppingTaskIds,
              taskEnvironments,
              todoProgressByThreadId: replyTodoProgressByThreadId,
              unreadTaskTones,
              hasAcknowledgeUnread,
              canStopTask: canStopDispatchedTask,
              inboxReferenceMessageId,
              inboxSavedItemId,
              inboxSaving,
              callbacksRef: attachmentCallbacksRef,
              stableActions,
            }),
          };
        });
        const channelReplyAttachments =
          channelReplyAttachmentCacheRef.current.reconcile(channelReplySpecEntries);
        const signatureByAttachmentId = new Map<string, string>();
        for (const entry of channelReplySpecEntries) {
          signatureByAttachmentId.set(entry.id, entry.signature);
        }
        for (const attachment of channelReplyAttachments) {
          const replyId = attachment.id.slice("channel-reply:".length);
          if (replyId) {
            inlineChannelRepliesByReplyId.set(replyId, {
              content: attachment.content,
              signature: signatureByAttachmentId.get(attachment.id) ?? "",
            });
          }
        }
      }

      const assembled: RunAttachmentItem[] = [
        ...fallbackDispatchAttachments,
        ...deliverableAttachments,
        ...(runAttachments ?? []),
        ...requestCardAttachments,
      ];
      const stabilized = stabilizeArrayByElementIdentity(
        combinedRunAttachmentsRef.current,
        assembled,
      );
      combinedRunAttachmentsRef.current = stabilized;
      return {
        combinedRunAttachments: stabilized,
        inlineChannelRepliesByReplyId,
      };
    },
    [
      buildAssistantCollapseControl,
      channelReplies,
      choicesDisabled,
      deliverableAttachments,
      dialogueOnly,
      dismissedChoiceMessageIds,
      pendingChoiceBadgeLabel,
      pendingConfirmationIds,
      dispatchEntries,
      handleEditQuickReply,
      handleSelectQuickReply,
      locale,
      onAcknowledgeUnreadTask,
      onSaveMessageToInbox,
      referenceMessageIdByReplyId,
      savedInboxMessageIds,
      savingInboxMessageIds,
      preparedChannelReplies,
      renderReferenceMessage,
      renderedConversation.messages,
      renderedConversation.runs,
      requestCardAttachments,
      resolveTaskTodoProgress,
      runningTaskIds,
      stoppingTaskIds,
      canStopDispatchedTask,
      threadById,
      stableActions,
      state.thread.id,
      state.thread.readOnlyReason,
      state.thread.status,
      t,
      taskEnvironments,
      taskStatusById,
      runAttachments,
      unreadTaskTones,
    ],
  );
  return {
    preparedChannelReplies,
    dismissedChoiceMessageIds,
    openChoiceIds,
    blockingConfirmationItems,
    pendingConfirmationIds,
    combinedRunAttachments,
    inlineChannelRepliesByReplyId,
  };
}
