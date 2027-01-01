import {
  memo,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import { useService } from "@dokod/infra/di";
import type { Snapshot } from "valtio/vanilla";
import type { RouterConversationContext } from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { ArrowLeftIcon } from "@dokod/ui-system/icons/system-icons";
import { Button } from "@dokod/ui-system/components/button";
import { toast } from "@dokod/ui-system/components/sonner";
import { Dialog, DialogContent } from "@dokod/ui-system/components/dialog";
import { useDokodI18n } from "../../../i18n";
import { AgentTranscriptSkeleton } from "../../../shared/chat/ConversationMessages";
import { syncChatComposerDockHeight } from "../../../shared/chat/ChatLayout";
import { RIGHT_PANEL_MAIN_HARD_MIN_WIDTH, RIGHT_PANEL_TIERS } from "../../../shared/companionLayoutGeometry";
import { ResizableDrawerHandle } from "../../../shared/ResizableDrawerHandle";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { subscribeStoreFields } from "../../../shared/valtioFieldSubscribe";
import { PaneVisibilityProvider, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { ThreadConversation } from "../../agent/presentation";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { IAssistantMatters, IPullRequestViewerService } from "../contract";
import { MatterDialogHeader } from "./MatterDialogHeader";
import {
  buildLocalMatterSlice,
  resolveSliceMessageId,
  type LocalMatterAttribution,
} from "../domain/matterLocalFastPath";
import "./assistantMatters.css";

const matterTaskDetail = preloadableLazy(() => import("./MatterTaskDetail"));

type FocusThreadConversationProps = Omit<
  ComponentProps<typeof ThreadConversation>,
  | "empty"
  | "topBanner"
  | "trailingFooter"
  | "scrollVisible"
  | "pinHubSlot"
  | "focusedMatterSlice"
  | "unreadRecap"
>;

/** The main transcript stays mounted behind the dialog, with its own scroll position. */
export const MatterFocusOverlay = memo(function MatterFocusOverlay({
  focusedMatterId,
  contentReady,
  displayMatterId,
  entranceRef,
  progressHostRef,
  actionsHostRef,
  composer,
  visible,
  conversationProps,
  routerConversationId,
  mainContext,
  matterAttribution,
}: {
  readonly focusedMatterId: string;
  readonly contentReady: boolean;
  readonly displayMatterId: string;
  readonly entranceRef: Ref<HTMLDivElement>;
  readonly progressHostRef?: Ref<HTMLDivElement>;
  readonly actionsHostRef?: Ref<HTMLDivElement>;
  readonly composer: ReactNode;
  readonly visible: boolean;
  readonly conversationProps: FocusThreadConversationProps;
  readonly routerConversationId?: string;
  readonly mainContext?: Partial<Snapshot<RouterConversationContext>>;
  readonly matterAttribution?: LocalMatterAttribution | null;
}) {
  const { t } = useDokodI18n();
  const matters = useService(IAssistantMatters);
  const mattersState = useVisibleSnapshot(matters.store, visible);

  const storedMatterSlice = focusedMatterId ? (mattersState.sliceById[focusedMatterId] ?? null) : null;
  const needsOptimisticSlice = Boolean(
    contentReady && focusedMatterId && !storedMatterSlice && routerConversationId && mainContext,
  );
  const mainThreadState = useVisibleSnapshot(
    conversationProps.service.store,
    visible && needsOptimisticSlice,
  );
  const optimisticMessages = needsOptimisticSlice ? mainThreadState.messages : null;
  const optimisticRuns = needsOptimisticSlice ? mainThreadState.runs : null;
  const optimisticInteractions = needsOptimisticSlice ? mainThreadState.interactions : null;
  const optimisticMatterSlice = useMemo(() => {
    if (
      !needsOptimisticSlice ||
      !focusedMatterId ||
      !routerConversationId ||
      !mainContext ||
      !optimisticMessages ||
      !optimisticRuns ||
      !optimisticInteractions
    ) {
      return null;
    }
    return buildLocalMatterSlice({
      matterId: focusedMatterId,
      routerConversationId,
      messages: optimisticMessages,
      runs: optimisticRuns,
      interactions: optimisticInteractions,
      context: mainContext,
      attribution: matterAttribution,
    });
  }, [
    focusedMatterId,
    mainContext,
    matterAttribution,
    needsOptimisticSlice,
    optimisticInteractions,
    optimisticMessages,
    optimisticRuns,
    routerConversationId,
  ]);
  const focusedMatterSlice = storedMatterSlice ?? optimisticMatterSlice;
  const locateTarget =
    focusedMatterId && mattersState.sliceLocateTarget?.matterId === focusedMatterId
      ? mattersState.sliceLocateTarget
      : undefined;
  const sliceScrollTarget = useMemo(() => {
    const messageId = locateTarget ? resolveSliceMessageId(locateTarget, focusedMatterSlice) : null;
    return locateTarget && messageId ? { messageId, revision: locateTarget.revision } : undefined;
  }, [focusedMatterSlice, locateTarget]);
  const messageMissing = Boolean(locateTarget?.missing);
  useEffect(() => {
    if (!visible || !messageMissing) return;
    toast(t("assistant.tasksRail.actions.locateUnavailable"));
    matters.controller?.missingMessageReported();
  }, [matters, messageMissing, t, visible]);
  const focusedMatterSliceProp = useMemo(() => {
    if (!focusedMatterId) return null;
    return {
      matterId: focusedMatterId,
      segments: focusedMatterSlice?.segments ?? [],
      loading: !focusedMatterSlice && mattersState.sliceLoading,
      error: focusedMatterSlice ? "" : mattersState.sliceError,
      hasMoreOlder: Boolean(storedMatterSlice?.nextCursor),
      loadingMoreOlder: mattersState.loadingMoreSlice,
      scrollTarget: sliceScrollTarget,
      onLoadMoreOlder: () => void matters.controller?.loadMoreSlice(focusedMatterId),
      onRetry: () => matters.controller?.selectMatter(focusedMatterId),
      onHydrateMessageBody: (sourceThreadId: string, messageId: string, version: string, text: string) =>
        matters.controller?.hydrateSliceMessageBody(focusedMatterId, sourceThreadId, messageId, version, text),
    };
  }, [
    focusedMatterId,
    focusedMatterSlice,
    matters,
    mattersState.loadingMoreSlice,
    mattersState.sliceError,
    mattersState.sliceLoading,
    sliceScrollTarget,
    storedMatterSlice?.nextCursor,
  ]);

  // Keep the slice and its message headers/footers together for the fade.
  // Passing the main conversation's data here would remount the Markdown bodies.
  const retained = useRef<{
    slice: NonNullable<typeof focusedMatterSliceProp>;
    props: FocusThreadConversationProps;
  } | null>(null);
  if (focusedMatterSliceProp) {
    retained.current = contentReady && !focusedMatterSliceProp.loading
      ? { slice: focusedMatterSliceProp, props: conversationProps }
      : null;
  }
  const active = retained.current;

  const emptyNode = useMemo(() => {
    if (!displayMatterId) return null;
    if (mattersState.sliceError) {
      return (
        <div className="dokod-home-tasks__empty">
          <p className="m-0">{mattersState.sliceError}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => matters.controller?.selectMatter(displayMatterId)}
          >
            {t("assistant.conversation.retry")}
          </Button>
        </div>
      );
    }
    return <p className="dokod-matter-slice__empty">{t("assistant.matters.emptySlice")}</p>;
  }, [displayMatterId, matters, mattersState.sliceError, t]);

  const overlayVisible = visible && Boolean(focusedMatterId);
  const detailTaskId = mattersState.detailTaskThreadId;
  const progressId = useId();
  const backToProgress = () => matters.controller?.selectTaskDetail();
  const backLabel = t("assistant.matters.backToList");
  const backButton = (
    <BareIconButton
      type="button"
      aria-label={backLabel}
      title={backLabel}
      onClick={backToProgress}
    >
      <ArrowLeftIcon size={16} aria-hidden />
    </BareIconButton>
  );
  const paneRef = useRef<HTMLDivElement>(null);
  const renderedMatterId = active?.slice.matterId;
  useLayoutEffect(() => {
    // A loaded viewport replaces the skeleton after the dock has already been measured.
    if (!overlayVisible || !renderedMatterId) return;
    syncChatComposerDockHeight(paneRef.current?.querySelector<HTMLElement>(":scope > .chat-dock") ?? null);
  }, [overlayVisible, renderedMatterId]);

  // A sidebar opened from a message or milestone would otherwise be behind the modal.
  const sidebar = useService(ICompanionSidebar);
  const pullRequests = useService(IPullRequestViewerService);
  useEffect(() => {
    if (!overlayVisible) return;
    const stopSidebar = subscribeStoreFields(sidebar.store, ["openRevision"], (_, next) => {
      if (next.open) matters.exitMatter();
    });
    const stopPullRequests = subscribeStoreFields(pullRequests.store, ["active"], (_, next) => {
      if (next.active) matters.exitMatter();
    });
    return () => {
      stopSidebar();
      stopPullRequests();
    };
  }, [matters, overlayVisible, pullRequests, sidebar]);

  return (
    <Dialog
      open={overlayVisible}
      onOpenChange={(open) => {
        if (!open) matters.exitMatter();
      }}
    >
      <DialogContent
        ref={entranceRef}
        className="dokod-matter-dialog"
        closeLabel={t("common.actions.close")}
        closeButtonClassName="top-3"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
      >
        <MatterDialogHeader selectedMatterId={displayMatterId} actionsHostRef={actionsHostRef} />
        <MatterDialogBody
          visible={overlayVisible}
          taskOpen={Boolean(detailTaskId)}
          progressId={progressId}
          onBack={backToProgress}
        >
          <div className="dokod-workbench dokod-surface-home dokod-assistant-conversation dokod-matter-dialog__conversation">
            <div ref={paneRef} className="dokod-matter-focus-pane chat-pane">
              <PaneVisibilityProvider visible={overlayVisible}>
                {active ? (
                  <ThreadConversation
                    key={active.slice.matterId}
                    {...active.props}
                    runAttachmentLocatorRef={conversationProps.runAttachmentLocatorRef}
                    quoteJumpRef={conversationProps.quoteJumpRef}
                    empty={emptyNode}
                    topBanner={null}
                    trailingFooter={null}
                    scrollVisible={overlayVisible}
                    pinHubSlot={null}
                    focusedMatterSlice={active.slice}
                    unreadRecap={undefined}
                  />
                ) : !focusedMatterId ? null : (
                  <div className="chat-viewport">
                    <div className="chat-column">
                      <AgentTranscriptSkeleton label={t("agent.conversation.loadingLabel")} />
                    </div>
                  </div>
                )}
                {composer}
              </PaneVisibilityProvider>
            </div>
          </div>
          <div id={progressId} className="dokod-matter-dialog__progress">
            <div className="contents" ref={progressHostRef} />
            <MatterTaskPanel key={displayMatterId} threadId={detailTaskId} backButton={backButton} />
          </div>
        </MatterDialogBody>
      </DialogContent>
    </Dialog>
  );
});

function MatterDialogBody({
  visible,
  taskOpen,
  progressId,
  onBack,
  children,
}: {
  visible: boolean;
  taskOpen: boolean;
  progressId: string;
  onBack: () => void;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [bodyWidth, setBodyWidth] = useState(0);
  const [taskWidth, setTaskWidth] = useState<number>();

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!taskOpen || !body) {
      setTaskWidth(undefined);
      return;
    }
    setBodyWidth(body.clientWidth);
    const observer = new ResizeObserver(() => setBodyWidth(body.clientWidth));
    observer.observe(body);
    return () => observer.disconnect();
  }, [taskOpen]);

  // Keep both columns usable when the dialog is narrower than the workbench split.
  const minWidth = Math.min(RIGHT_PANEL_TIERS.conversation.minWidth, bodyWidth * 0.4);
  const maxWidth = bodyWidth - Math.min(RIGHT_PANEL_MAIN_HARD_MIN_WIDTH, bodyWidth * 0.4);
  const width = Math.max(minWidth, Math.min(maxWidth, taskWidth ?? bodyWidth / 2));
  const taskColumn = taskWidth === undefined ? "50%" : `${width}px`;
  return (
    <div
      ref={bodyRef}
      className="dokod-matter-dialog__body"
      inert={!visible}
      style={taskOpen ? { gridTemplateColumns: `minmax(0, 1fr) ${taskColumn}` } : undefined}
    >
      {children}
      {taskOpen && (
        <ResizableDrawerHandle
          label={t("assistant.tasksRail.title")}
          controls={progressId}
          width={width}
          minWidth={minWidth}
          maxWidth={maxWidth}
          onToggle={onBack}
          onDragCollapse={onBack}
          onResize={setTaskWidth}
          onResizeEnd={(next) => {
            if (next !== undefined) setTaskWidth(next);
          }}
          onResetWidth={() => setTaskWidth(undefined)}
        />
      )}
    </div>
  );
}

function MatterTaskPanel({ threadId, backButton }: { threadId?: string; backButton: ReactNode }) {
  const { t } = useDokodI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const [renderedId, setRenderedId] = useState(threadId);
  if (threadId && threadId !== renderedId) setRenderedId(threadId);

  // Keep the outgoing task over the restored progress list until the drawer motion ends.
  useLayoutEffect(() => {
    if (threadId || !renderedId) return;
    const animations = panelRef.current?.getAnimations() ?? [];
    if (!animations.length) {
      setRenderedId(undefined);
      return;
    }
    let cancelled = false;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (!cancelled) setRenderedId(undefined);
    });
    return () => { cancelled = true; };
  }, [threadId, renderedId]);

  if (!renderedId) return null;
  return (
    <div
      ref={panelRef}
      className="dokod-workbench dokod-home-task-detail-drawer dokod-matter-dialog__task"
      data-state={threadId ? "open" : "closed"}
      inert={!threadId}
    >
      <SurfaceErrorBoundary
        resetKey={renderedId}
        frameError={(error) => <>{backButton}{error}</>}
      >
        <Suspense fallback={
          <>
            {backButton}
            <AgentTranscriptSkeleton label={t("agent.conversation.loadingLabel")} />
          </>
        }>
          <matterTaskDetail.Component
            key={renderedId}
            threadId={renderedId}
            backButton={backButton}
          />
        </Suspense>
      </SurfaceErrorBoundary>
    </div>
  );
}
