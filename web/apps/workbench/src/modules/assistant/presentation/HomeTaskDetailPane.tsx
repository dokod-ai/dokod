import { useTaskConversationLocate } from "./useTaskConversationLocate";
import { useTaskRoundLocate, type TaskRoundLocateRequest } from "./useTaskRoundLocate";
import { questionAttachmentId } from "../domain/needsYouItems";
import { isProactiveSuggestionReply } from "../domain/proactiveSuggestions";
import {
  projectConversationTasks,
  questionCardQuote,
  questionCardQuoteLabels,
  resolveQuestionTaskBinding,
  unavailableTaskThreadIds,
} from "../domain/questionBinding";
import { useQuestionLinkClick } from "./useQuestionLinkClick";
import type { ListedThreads } from "../../agent/domain/listedThreads";
import { threadAcceptsInput } from "../../agent/domain/models";
import { HandoffQuestionView } from "../../handoffs/presentation";
import { ProactiveSuggestionBubble } from "./ProactiveSuggestionBubble";
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { ArrowForwardIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { useRunFailureActions } from "./RunFailureAction";
import { errorMessage } from "../../../shared/errors";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { isSplitTransitionActive, subscribeSplitTransitionEnd } from "../../../shared/splitTransition";
import { usePaneSnapshot, usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { AgentTimelineViewport } from "../../../shared/chat/ChatLayout";
import {
  MarkdownPullRequestContext,
  type MarkdownPullRequestBridge,
  type OpenPullRequestOptions,
  type PullRequestLinkTab,
} from "../../../shared/chat/MarkdownPullRequestContext";
import type { ThreadSettingsService } from "../../threads/contract";
import { IAssistantTaskThreads } from "../contract";
import { AgentTranscriptSkeleton } from "../../../shared/chat/ConversationMessages";
import type { CompanionSidebarScopeKey } from "../../companion-sidebar/contract";
import {
  IAgentWorkbench,
  threadLabel,
  type ConversationQuotePayload,
  type MessageQuotePayload,
  type QuickReplySendOptions,
  type Thread,
  type ThreadService,
} from "../../agent/contract";
import {
  ThreadComposer,
  ThreadConversation,
  useListedThreads,
} from "../../agent/presentation";
import {
  extractWebsiteCommentIds,
  replaceWebsiteCommentMention,
} from "../../agent/domain/websiteCommentMentions";
import { AssistantProfileAvatar } from "./AssistantAvatar";
import {
  IAssistantService,
  type RouterReply,
} from "../contract";
import type { HomeTaskAgentMeta } from "./TaskPeekCard";
import { HomeTaskDetailHeader } from "./TaskDetailHeader";
import { homeTaskEntry } from "./homeTaskRailShared";

const DETAIL_SWITCH_SKELETON_DELAY_MS = 150;

export const HomeTaskDetailPane = memo(function HomeTaskDetailPane({
  threadId,
  bodyReady,
  knownThread,
  canPinSplit,
  backButton,
  roundLocate,
  onConsumeRoundLocate,
  computerScopeKey,
  locating,
  resolveAgentMeta,
  onSelectThread,
  onLocateInConversation,
  onHandoffTask,
  onSwitchComputer,
  onPreviewSwitchComputer,
  onTogglePinned,
  onToggleArchive,
  onClose,
}: {
  threadId: string;
  bodyReady: boolean;
  knownThread: Thread | undefined;
  canPinSplit: boolean;
  backButton?: ReactNode;
  roundLocate?: TaskRoundLocateRequest;
  onConsumeRoundLocate?(nonce: number): void;
  computerScopeKey: CompanionSidebarScopeKey | null;
  /** The locate under way: the whole Task, or the message that sent one input. */
  locating?: { readonly inputId?: string };
  resolveAgentMeta(thread: Thread): HomeTaskAgentMeta;
  onSelectThread(threadId: string): void;
  onLocateInConversation?(threadId: string, inputId?: string): void;
  onHandoffTask(threadId: string, title: string, draft?: string): void;
  onSwitchComputer?(threadId: string, title: string): void;
  onPreviewSwitchComputer?(threadId: string, title: string, trigger: HTMLElement): (() => void) | undefined;
  onTogglePinned(threadId: string): void;
  onToggleArchive(threadId: string, currentlyArchived: boolean): void;
  onClose(): void;
}) {
  const knownEntry = useMemo(
    () => (knownThread ? homeTaskEntry(knownThread) : undefined),
    [knownThread],
  );
  const handleTogglePinnedSelf = useCallback(
    () => onTogglePinned(threadId),
    [onTogglePinned, threadId],
  );
  const { t } = useDokodI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const workbench = useService(IAgentWorkbench);
  const assistant = useService(IAssistantService);
  const taskThreads = useService(IAssistantTaskThreads);
  const paneVisible = usePaneVisibility();
  const locate = useVisibleSnapshot(workbench.store, paneVisible).taskDrawerLocate;
  const archivedRouterView = useVisibleSnapshot(assistant.store, paneVisible).routerViews[threadId];
  const bodyReadyRef = useRef(bodyReady);
  bodyReadyRef.current = bodyReady;
  const knownRouterRef = useRef(knownThread?.origin === "router");
  knownRouterRef.current = knownThread?.origin === "router";
  const [observed, setObserved] = useState<ThreadService | null>(() =>
    bodyReady ? workbench.peekLoadedThread(threadId) : null,
  );
  const [observedSettings, setObservedSettings] = useState<ThreadSettingsService | null>(null);
  const [threadReady, setThreadReady] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [skeletonReady, setSkeletonReady] = useState(false);
  // The Task whose failed run asked for its model picker, until the picker opens.
  const [modelPickerThreadId, setModelPickerThreadId] = useState("");
  const openModelPicker = useCallback(() => setModelPickerThreadId(threadId), [threadId]);
  const consumeModelPickerRequest = useCallback(() => setModelPickerThreadId(""), []);
  const autoFocusedRef = useRef(false);
  const pendingObservedRef = useRef<{
    readonly threadId: string;
    thread: ThreadService | null;
    settings: ThreadSettingsService | null;
    ready: boolean;
    error: string;
  } | null>(null);

  const isMatchingObserved = observed?.store.thread.id === threadId;
  const activeObserved = isMatchingObserved ? observed : null;

  useEffect(() => {
    if (!paneVisible) return;
    const controller = new AbortController();
    let release: (() => void) | null = null;
    const existing = workbench.peekLoadedThread(threadId);
    const pending = {
      threadId,
      thread: existing,
      settings: null as ThreadSettingsService | null,
      ready: false,
      error: "",
    };
    pendingObservedRef.current = pending;
    if (bodyReadyRef.current) {
      if (existing) {
        setObserved(existing);
      }
      setThreadReady(false);
      setError("");
      setObservedSettings(null);
    }
    void Promise.resolve(taskThreads.observe(threadId, controller.signal, knownRouterRef.current ? { router: true } : undefined))
      .then(async (handle) => {
        if (controller.signal.aborted) {
          handle.dispose();
          return;
        }
        release = handle.dispose;
        pending.settings = handle.settings;
        pending.thread = handle.thread;
        if (bodyReadyRef.current) {
          setObservedSettings(handle.settings);
          setObserved(handle.thread);
        }
        void handle.settings.load();
        await handle.initialRead();
        if (!controller.signal.aborted) {
          pending.ready = true;
          if (bodyReadyRef.current) {
            setThreadReady(true);
          }
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const resolvedError = errorMessage(err, tRef.current("assistant.layout.sideThreadLoadFailed"));
        pending.error = resolvedError;
        if (bodyReadyRef.current) {
          setError(resolvedError);
        }
      });
    return () => {
      controller.abort();
      if (pendingObservedRef.current === pending) {
        pendingObservedRef.current = null;
      }
      release?.();
    };
  }, [attempt, paneVisible, threadId, taskThreads, workbench]);

  useEffect(() => {
    if (!bodyReady) return;
    const pending = pendingObservedRef.current;
    if (!pending || pending.threadId !== threadId) return;
    setError(pending.error);
    if (pending.settings) setObservedSettings(pending.settings);
    if (pending.thread) setObserved(pending.thread);
    setThreadReady(pending.ready);
  }, [bodyReady, threadId]);

  const replyLocator = useRef<(id: string) => boolean>(null);
  const returnToLatestRef = useRef<(() => void) | null>(null);
  const {
    suppressScrollRestore: suppressRoundScrollRestore,
    onUserScrollIntent: handleRoundLocateUserScroll,
  } = useTaskRoundLocate({
    threadId,
    thread: error ? null : activeObserved,
    bodyReady,
    paneVisible,
    threadReady,
    error,
    locate: roundLocate,
    returnToLatestRef,
    onConsume: onConsumeRoundLocate,
  });
  const drawerLocate = !backButton && locate?.threadId === threadId ? locate : undefined;
  const [archivedTarget, setArchivedTarget] = useState<typeof drawerLocate>();
  useEffect(() => {
    if (drawerLocate) setArchivedTarget(drawerLocate);
  }, [drawerLocate]);
  const locateReplies = useMemo(() => {
    const map = new Map<string, RouterReply>();
    for (const item of archivedRouterView?.replies ?? []) map.set(item.id, item);
    if (drawerLocate?.reply) map.set(drawerLocate.reply.id, drawerLocate.reply);
    return [...map.values()];
  }, [archivedRouterView?.replies, drawerLocate?.reply]);
  const locateToolSettledRunIds = useMemo(() => {
    const merged = new Set<string>();
    for (const id of archivedRouterView?.toolSettledRunIds ?? []) if (id) merged.add(id);
    for (const id of drawerLocate?.toolSettledRunIds ?? []) if (id) merged.add(id);
    return merged.size > 0 ? [...merged] : undefined;
  }, [archivedRouterView?.toolSettledRunIds, drawerLocate?.toolSettledRunIds]);
  const locateSuppressedNativeReplyRunIds = useMemo(() => {
    const merged = new Set<string>();
    for (const id of archivedRouterView?.suppressedNativeReplyRunIds ?? []) if (id) merged.add(id);
    for (const id of drawerLocate?.suppressedNativeReplyRunIds ?? []) if (id) merged.add(id);
    return merged.size > 0 ? [...merged] : undefined;
  }, [archivedRouterView?.suppressedNativeReplyRunIds, drawerLocate?.suppressedNativeReplyRunIds]);
  useTaskConversationLocate({
    nonce: drawerLocate?.nonce,
    thread: error ? null : activeObserved,
    ready: !error && paneVisible && bodyReady && threadReady && archivedTarget?.nonce === drawerLocate?.nonce,
    failed: false,
    anchor: {
      routerConversationId: threadId,
      messageId: drawerLocate?.messageId,
      attachmentId: drawerLocate?.attachmentId,
      runId: drawerLocate?.reply?.runId || drawerLocate?.runId || "",
      replyId: drawerLocate?.reply?.id,
    },
    replies: locateReplies,
    toolSettledRunIds: locateToolSettledRunIds,
    suppressedNativeReplyRunIds: locateSuppressedNativeReplyRunIds,
    terms: drawerLocate?.terms,
    quote: drawerLocate?.quote,
    locateAttachment: id => replyLocator.current?.(id) ?? false,
    isCurrent: () => Boolean(drawerLocate && workbench.store.taskDrawerLocate?.nonce === drawerLocate.nonce),
    complete: () => { if (drawerLocate) workbench.consumeTaskDrawerLocate(drawerLocate.nonce); },
  });

  useEffect(() => {
    if (
      !bodyReady ||
      !paneVisible ||
      !threadReady ||
      !activeObserved ||
      activeObserved.store.thread.id !== threadId
    ) {
      autoFocusedRef.current = false;
      return;
    }
    if (backButton || autoFocusedRef.current) return;
    autoFocusedRef.current = true;
    const hasPendingLocate =
      Boolean(locate && locate.threadId === threadId) ||
      Boolean(workbench.store.taskDrawerLocate);
    if (
      hasPendingLocate ||
      Boolean(activeObserved.store.thread.readOnlyReason) ||
      typeof window.matchMedia !== "function" ||
      window.matchMedia("(pointer: coarse)").matches
    ) {
      return;
    }
    if (isSplitTransitionActive()) {
      return subscribeSplitTransitionEnd(() => {
        activeObserved.focusComposer();
      });
    }
    activeObserved.focusComposer();
  }, [activeObserved, backButton, bodyReady, locate, paneVisible, threadId, threadReady, workbench]);

  useEffect(() => {
    if (isMatchingObserved || !observed || error) {
      setSkeletonReady(false);
      return;
    }
    setSkeletonReady(false);
    const timer = window.setTimeout(() => setSkeletonReady(true), DETAIL_SWITCH_SKELETON_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [error, isMatchingObserved, observed, threadId]);

  const locateInputSource = useCallback(
    (inputId: string) => onLocateInConversation?.(threadId, inputId),
    [onLocateInConversation, threadId],
  );

  const settings = observedSettings?.store.threadId === threadId
    ? observedSettings
    : undefined;
  const fallbackThread = knownEntry?.thread;
  const archived = knownEntry?.archived ?? false;
  const isGuestReadOnly =
    (activeObserved?.store.thread.readOnlyReason ?? fallbackThread?.readOnlyReason) ===
    "guest_conversation";

  return (
    <div className="dokod-home-task-detail" data-testid="home-task-detail">
      <HomeTaskDetailHeader
        observed={activeObserved}
        settings={settings}
        fallbackThread={fallbackThread}
        fallbackStatus={knownEntry?.status ?? "done"}
        archived={archived}
        composerShown={!error && bodyReady && Boolean(activeObserved)}
        canPinSplit={canPinSplit}
        backButton={backButton}
        locating={Boolean(locating && !locating.inputId)}
        modelPickerRequested={modelPickerThreadId === threadId}
        onConsumeModelPickerRequest={consumeModelPickerRequest}
        resolveAgentMeta={resolveAgentMeta}
        onLocateInConversation={isGuestReadOnly ? undefined : onLocateInConversation}
        onHandoffTask={onHandoffTask}
        onSwitchComputer={onSwitchComputer}
        onPreviewSwitchComputer={onPreviewSwitchComputer}
        onTogglePinned={handleTogglePinnedSelf}
        onToggleArchive={() => onToggleArchive(threadId, archived)}
        onClose={onClose}
      />
      {error ? (
        <div className="dokod-home-task-detail__error">
          <div className="dokod-home-tasks__empty" role="alert">
            <p className="m-0">{error}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setAttempt((count) => count + 1)}
            >
              {t("assistant.conversation.retry")}
            </Button>
          </div>
        </div>
      ) : !bodyReady ? (
        <div className="chat-pane dokod-home-task-detail__pane" aria-busy="true" />
      ) : activeObserved ? (
        <div className="chat-pane dokod-home-task-detail__pane">
          <HomeTaskDetailBody
            key={activeObserved.store.thread.id}
            embedded={Boolean(backButton)}
            service={activeObserved}
            publishedReply={archivedTarget?.reply?.routerConversationId === threadId ? archivedTarget.reply : undefined}
            toolSettledRunIds={archivedTarget?.threadId === threadId ? archivedTarget.toolSettledRunIds : undefined}
            suppressedNativeReplyRunIds={archivedTarget?.threadId === threadId ? archivedTarget.suppressedNativeReplyRunIds : undefined}
            replyLocator={replyLocator}
            returnToLatestRef={returnToLatestRef}
            suppressScrollRestore={suppressRoundScrollRestore}
            onUserScrollIntent={handleRoundLocateUserScroll}
            settings={settings}
            onOpenModelPicker={openModelPicker}
            computerScopeKey={computerScopeKey}
            locatingInputId={locating?.inputId}
            onLocateInputSource={isGuestReadOnly || !onLocateInConversation ? undefined : locateInputSource}
            onSelectThread={onSelectThread}
            onHandoffTask={onHandoffTask}
          />
        </div>
      ) : !skeletonReady && observed ? (
        <div
          className="chat-pane dokod-home-task-detail__pane pointer-events-none opacity-60 transition-opacity duration-150"
          aria-busy="true"
        >
          <HomeTaskDetailBody
            key={observed.store.thread.id}
            service={observed}
            computerScopeKey={computerScopeKey}
            onSelectThread={onSelectThread}
            onHandoffTask={onHandoffTask}
          />
        </div>
      ) : skeletonReady ? (
        <div className="chat-pane dokod-home-task-detail__pane" aria-busy="true">
          <AgentTimelineViewport>
            <AgentTranscriptSkeleton label={t("assistant.conversation.loadingTranscript")} />
          </AgentTimelineViewport>
        </div>
      ) : (
        <div className="chat-pane dokod-home-task-detail__pane" aria-busy="true" />
      )}
    </div>
  );
});

function stripWebsiteCommentMentionsForHandoff(text: string): string {
  let result = text;
  for (const id of extractWebsiteCommentIds(text)) {
    result = replaceWebsiteCommentMention(result, id, "").text;
  }
  return result.trim();
}

const HomeTaskDetailBody = memo(function HomeTaskDetailBody({
  service,
  embedded,
  publishedReply,
  toolSettledRunIds,
  suppressedNativeReplyRunIds,
  replyLocator,
  returnToLatestRef,
  suppressScrollRestore,
  onUserScrollIntent,
  settings,
  onOpenModelPicker,
  computerScopeKey,
  locatingInputId,
  onLocateInputSource,
  onSelectThread,
  onHandoffTask,
}: {
  service: ThreadService;
  embedded?: boolean;
  publishedReply?: RouterReply;
  toolSettledRunIds?: readonly string[];
  suppressedNativeReplyRunIds?: readonly string[];
  replyLocator?: Ref<(id: string) => boolean>;
  returnToLatestRef?: Ref<(() => void) | null>;
  suppressScrollRestore?: boolean;
  onUserScrollIntent?: () => void;
  settings?: ThreadSettingsService;
  onOpenModelPicker?(): void;
  computerScopeKey: CompanionSidebarScopeKey | null;
  locatingInputId?: string;
  onLocateInputSource?(inputId: string): void;
  onSelectThread(nextThreadId: string): void;
  onHandoffTask(threadId: string, title: string, draft?: string): void;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const assistant = useService(IAssistantService);
  const parentPullRequestBridge = useContext(MarkdownPullRequestContext);
  const paneVisible = usePaneVisibility();
  const state = usePaneSnapshot(service.store);
  const routerView = useVisibleSnapshot(assistant.store, paneVisible).routerViews[state.thread.id];
  const routerRepliesMap = useMemo(() => {
    const map = new Map<string, RouterReply>();
    for (const item of routerView?.replies ?? []) map.set(item.id, item);
    if (publishedReply && publishedReply.routerConversationId === state.thread.id) {
      map.set(publishedReply.id, publishedReply);
    }
    return map;
  }, [publishedReply, routerView?.replies, state.thread.id]);
  const publishedReplies = useMemo(() => {
    const list: RouterReply[] = [];
    for (const item of routerRepliesMap.values()) {
      if (!item.question && !isProactiveSuggestionReply(item)) list.push(item);
    }
    return list.length > 0 ? list : undefined;
  }, [routerRepliesMap]);
  const effectiveToolSettledRunIds = useMemo(() => {
    const merged = new Set<string>();
    for (const id of toolSettledRunIds ?? []) if (id) merged.add(id);
    for (const id of routerView?.toolSettledRunIds ?? []) if (id) merged.add(id);
    return merged.size > 0 ? [...merged] : undefined;
  }, [routerView?.toolSettledRunIds, toolSettledRunIds]);
  const effectiveSuppressedNativeReplyRunIds = useMemo(() => {
    const merged = new Set<string>();
    for (const id of suppressedNativeReplyRunIds ?? []) if (id) merged.add(id);
    for (const id of routerView?.suppressedNativeReplyRunIds ?? []) if (id) merged.add(id);
    return merged.size > 0 ? [...merged] : undefined;
  }, [routerView?.suppressedNativeReplyRunIds, suppressedNativeReplyRunIds]);
  const canRenderReferenceMessage = useCallback(
    (message: import("../../../shared/chat/conversation").DokodTranscriptMessage): boolean => {
      if (message.reference?.refKind !== "router_reply" || !message.reference.refId) return false;
      const reply = routerRepliesMap.get(message.reference.refId);
      return Boolean(reply && (reply.question || isProactiveSuggestionReply(reply)));
    },
    [routerRepliesMap],
  );
  const selectQuestionTasks = useCallback(
    ({ byId }: ListedThreads) =>
      projectConversationTasks({
        threads: byId,
        handoffs: routerView?.handoffs ?? [],
        dispatches: [],
        runLinks: routerView?.runLinks ?? [],
        replies: [...routerRepliesMap.values()],
        currentThreadId: state.thread.id,
      }),
    [routerRepliesMap, routerView?.handoffs, routerView?.runLinks, state.thread.id],
  );
  const questionTasks = useListedThreads(selectQuestionTasks, paneVisible);
  const unavailableTaskIds = useMemo(
    () => unavailableTaskThreadIds(routerView?.handoffs ?? []),
    [routerView?.handoffs],
  );
  const questionTask = useCallback(
    (reply: RouterReply) =>
      resolveQuestionTaskBinding({ replyId: reply.id, runId: reply.runId, ...questionTasks, unavailableTaskIds }),
    [questionTasks, unavailableTaskIds],
  );
  const handleQuestionLinkClick = useQuestionLinkClick(onSelectThread);
  const canQuote = !state.thread.readOnlyReason && threadAcceptsInput(state.thread.status);
  const referenceMessageSignature = useCallback(
    (message: import("../../../shared/chat/conversation").DokodTranscriptMessage): string => {
      if (message.reference?.refKind !== "router_reply" || !message.reference.refId) return "";
      const reply = routerRepliesMap.get(message.reference.refId);
      if (reply?.question) {
        const { taskTitle, taskThreadId } = questionTask(reply);
        const { decisionState, answerOptionId, answerText } = reply.question;
        return ["archived", reply.id, decisionState, answerOptionId, answerText, taskTitle, taskThreadId, canQuote].join(":");
      }
      return reply && isProactiveSuggestionReply(reply) ? `archived:${reply.id}:${canQuote}` : "";
    },
    [canQuote, questionTask, routerRepliesMap],
  );
  const renderReferenceMessage = useCallback(
    (message: import("../../../shared/chat/conversation").DokodTranscriptMessage): ReactNode => {
      if (message.reference?.refKind !== "router_reply" || !message.reference.refId) return null;
      const reply = routerRepliesMap.get(message.reference.refId);
      if (!reply) return null;
      if (reply.question) {
        const question = { ...reply.question, pending: false };
        const { taskTitle, taskThreadId } = questionTask(reply);
        return (
          <HandoffQuestionView
            attachmentId={questionAttachmentId(reply.id)}
            question={question}
            source={reply.channel}
            createdAt={reply.createdAt}
            taskTitle={taskTitle || undefined}
            answer={question.answerText || undefined}
            answerOptionId={question.answerOptionId || undefined}
            disabled
            onSelect={() => {}}
            quote={questionCardQuote({
              question,
              taskTitle: taskTitle || undefined,
              labels: questionCardQuoteLabels(t),
            })}
            onReply={canQuote ? (quote) => service.selectReplyQuote(quote) : undefined}
            onPrefetchTask={taskThreadId ? () => workbench.prefetchThread(taskThreadId) : undefined}
            onOpenTask={taskThreadId ? () => onSelectThread(taskThreadId) : undefined}
            onLinkClick={handleQuestionLinkClick}
          />
        );
      }
      if (isProactiveSuggestionReply(reply)) {
        return (
          <ProactiveSuggestionBubble
            reply={reply}
            disabled
            onFollowUp={() => {}}
            onReply={canQuote ? (quote) => service.selectReplyQuote(quote) : undefined}
          />
        );
      }
      return null;
    },
    [canQuote, handleQuestionLinkClick, onSelectThread, questionTask, routerRepliesMap, service, t, workbench],
  );
  const modelEditable = Boolean(settings) && state.thread.status === "open" && !state.thread.readOnlyReason;
  const renderRunFailureActions = useRunFailureActions(state.thread, state.runs, {
    onOpenModelPicker: modelEditable ? onOpenModelPicker : undefined,
  });
  const taskPullRequests = state.thread.pullRequests;
  const pullRequestBridgeWithTaskCollection = useMemo<MarkdownPullRequestBridge | undefined>(() => {
    if (!parentPullRequestBridge) return undefined;
    return {
      ...parentPullRequestBridge,
      openPullRequest(
        repository: string,
        number: number,
        tab: PullRequestLinkTab,
        options?: OpenPullRequestOptions,
      ) {
        if (!options?.collection && taskPullRequests && taskPullRequests.length > 1) {
          const key = `${repository.toLowerCase()}#${number}`;
          if (
            taskPullRequests.some(
              (pr) => `${pr.repository.toLowerCase()}#${pr.number}` === key,
            )
          ) {
            return parentPullRequestBridge.openPullRequest(repository, number, tab, {
              ...options,
              collection: taskPullRequests,
            });
          }
        }
        return parentPullRequestBridge.openPullRequest(repository, number, tab, options);
      },
    };
  }, [parentPullRequestBridge, taskPullRequests]);
  const choicesDisabled = state.switchingExecution || state.sendUnconfirmed;
  const sidebarTarget = useMemo(
    () =>
      computerScopeKey
        ? {
            scopeKey: computerScopeKey,
            attachmentResolver: workbench.previewAttachments,
            allowCite: false,
            annotationContext: null,
            registerCatalog: false,
          }
        : undefined,
    [computerScopeKey, workbench.previewAttachments],
  );
  const handleSelectChoice = useCallback(
    (choice: string, options?: QuickReplySendOptions): boolean => {
      if (!choice.trim() || service.store.switchingExecution || service.store.command || service.store.sendUnconfirmed) {
        return false;
      }
      return service.sendTextPreservingDraft(choice, "auto", options) !== undefined;
    },
    [service],
  );
  const title = threadLabel(state.thread as Thread);
  const handoffLabel = t("assistant.inbox.handoffAction");
  const handoffButton = useMemo(
    () => (
      <QuickTooltip label={handoffLabel}>
        <BareIconButton
          aria-label={handoffLabel}
          className="dokod-home-task-detail__handoff-btn"
          title=""
          onClick={() =>
            onHandoffTask(service.store.thread.id, title, stripWebsiteCommentMentionsForHandoff(service.store.text))
          }
        >
          <AssistantProfileAvatar size={28} />
          <span aria-hidden className="dokod-home-task-detail__handoff-badge">
            <ArrowForwardIcon className="size-2.5 rotate-180" strokeWidth={2.5} />
          </span>
        </BareIconButton>
      </QuickTooltip>
    ),
    [handoffLabel, onHandoffTask, service, title],
  );
  const quoteJumpRef = useRef<((payload: MessageQuotePayload) => void) | null>(null);
  const handleComposerJumpToQuote = useCallback(
    (payload: ConversationQuotePayload) => {
      if (!payload.messageId) return;
      if (quoteJumpRef.current) {
        quoteJumpRef.current(payload);
        return;
      }
      void service.locateMessage(payload.messageId, [], undefined, payload);
    },
    [service],
  );
  return (
    <>
      <MarkdownPullRequestContext.Provider value={pullRequestBridgeWithTaskCollection}>
        <ThreadConversation
          renderRunFailureActions={renderRunFailureActions}
          renderReferenceMessage={renderReferenceMessage}
          referenceMessageSignature={referenceMessageSignature}
          canRenderReferenceMessage={canRenderReferenceMessage}
          service={service}
          publishedReplies={publishedReplies}
          toolSettledRunIds={effectiveToolSettledRunIds}
          suppressedNativeReplyRunIds={effectiveSuppressedNativeReplyRunIds}
          dialogueOnly={state.thread.origin === "router"}
          runAttachmentLocatorRef={replyLocator}
          quoteJumpRef={quoteJumpRef}
          returnToLatestRef={returnToLatestRef}
          suppressScrollRestore={suppressScrollRestore}
          onUserScrollIntent={onUserScrollIntent}
          webPreviewInCorner={false}
          sidebarTarget={sidebarTarget}
          scrollVisible={paneVisible}
          onSelectChoice={handleSelectChoice}
          choicesDisabled={choicesDisabled}
          onOpenAgentThread={onSelectThread}
          locatingInputId={locatingInputId}
          onLocateInputSource={onLocateInputSource}
        />
      </MarkdownPullRequestContext.Provider>
      <ThreadComposer
        service={service}
        ignoreInitialFocusRevision={embedded}
        settings={settings}
        dockLeading={state.thread.readOnlyReason === "guest_conversation" ? null : handoffButton}
        toolbar={null}
        controlsPlacement="prompt-input"
        onJumpToQuote={handleComposerJumpToQuote}
        voiceInput
      />
    </>
  );
});
