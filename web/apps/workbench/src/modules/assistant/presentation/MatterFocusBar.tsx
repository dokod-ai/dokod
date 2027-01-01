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
import { Dialog, DialogContent, useDialogStep } from "@dokod/ui-system/components/dialog";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { AgentTranscriptSkeleton } from "../../../shared/chat/ConversationMessages";
import { syncChatComposerDockHeight } from "../../../shared/chat/ChatLayout";
import { RIGHT_PANEL_MAIN_HARD_MIN_WIDTH, RIGHT_PANEL_TIERS } from "../../../shared/companionLayoutGeometry";
import { ResizableDrawerHandle } from "../../../shared/ResizableDrawerHandle";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { subscribeStoreFields } from "../../../shared/valtioFieldSubscribe";
import { useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { ThreadConversation } from "../../agent/presentation";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { IAssistantMatters, IPullRequestViewerService } from "../contract";
import { MatterDialogHeader } from "./MatterDialogHeader";
import { readMatterComposerHeight, rememberMatterComposerHeight } from "./useMatterDialogStage";
import {
  buildLocalMatterSlice,
  resolveSliceMessageId,
  type LocalMatterAttribution,
} from "../domain/matterLocalFastPath";
import "./assistantMatters.css";

const matterTaskDetail = preloadableLazy(() => import("./MatterTaskDetail"));
const MATTER_PROGRESS_WIDTH_STORAGE_KEY = "dokod.matterDialog.progressWidth.v2";

function readStoredProgressWidth(): number | undefined {
  try {
    const raw = localStorage.getItem(MATTER_PROGRESS_WIDTH_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 240) return Math.round(parsed);
  } catch {
    // Ignore storage failures and fall back to default width.
  }
  return undefined;
}

function writeStoredProgressWidth(width: number | undefined): void {
  try {
    if (width === undefined) localStorage.removeItem(MATTER_PROGRESS_WIDTH_STORAGE_KEY);
    else localStorage.setItem(MATTER_PROGRESS_WIDTH_STORAGE_KEY, String(Math.round(width)));
  } catch {
    // Ignore storage failures.
  }
}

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
  opensWithContent,
  shownMatterId,
  displayMatterId,
  dialogRef,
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
  /** The last messages are drawn together with the dialog. */
  readonly opensWithContent: boolean;
  /** The Matter whose content may mount; it follows `focusedMatterId` once the frame was painted. */
  readonly shownMatterId: string;
  readonly displayMatterId: string;
  readonly dialogRef: Ref<HTMLDivElement>;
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
      fewRowsFirst: opensWithContent,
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
    opensWithContent,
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

  const [progressCollapsed, setProgressCollapsed] = useState(false);
  // Every opened Matter starts with its progress, and a task always opens in view.
  useLayoutEffect(() => setProgressCollapsed(false), [overlayVisible, focusedMatterId, detailTaskId]);

  const shown = overlayVisible && shownMatterId === focusedMatterId;
  useEffect(() => {
    const pane = paneRef.current;
    if (!shown || !pane) return;
    // The next opening has the progress beside it again; a draft wrapped at another width says nothing about it.
    const openedWidth = matters.store.detailTaskThreadId ? 0 : pane.offsetWidth;
    return () => {
      const viewport = pane.querySelector<HTMLElement>(":scope > .chat-viewport");
      const height = viewport?.style.getPropertyValue("--chat-dock-height");
      rememberMatterComposerHeight(focusedMatterId, pane.offsetWidth === openedWidth ? height : undefined);
    };
  }, [focusedMatterId, matters, shown]);
  // While it closes, or until another Matter can replace it, the dialog keeps its last content as it was.
  const lastBodyRef = useRef<ReactNode>(null);
  const filledRef = useRef(false);
  if (overlayVisible && (shown || !shownMatterId)) {
    filledRef.current = shown;
    lastBodyRef.current = (
      <MatterDialogBody
        taskOpen={shown && Boolean(detailTaskId)}
        collapsed={progressCollapsed}
        onCollapsedChange={setProgressCollapsed}
        progressId={progressId}
        onBack={backToProgress}
      >
        <div className="dokod-workbench dokod-surface-home dokod-assistant-conversation dokod-matter-dialog__conversation">
          <div ref={paneRef} className="dokod-matter-focus-pane chat-pane">
            {active ? (
              <ThreadConversation
                key={active.slice.matterId}
                {...active.props}
                runAttachmentLocatorRef={conversationProps.runAttachmentLocatorRef}
                quoteJumpRef={conversationProps.quoteJumpRef}
                empty={emptyNode}
                topBanner={null}
                trailingFooter={null}
                scrollVisible
                pinHubSlot={null}
                focusedMatterSlice={active.slice}
                unreadRecap={undefined}
              />
            ) : (
              <div className="chat-viewport">
                <div className="chat-column">
                  {!shown && storedMatterSlice ? null : (
                    <AgentTranscriptSkeleton label={t("agent.conversation.loadingLabel")} />
                  )}
                </div>
              </div>
            )}
            {shown ? composer : <MatterComposerFrame height={readMatterComposerHeight(displayMatterId)} />}
          </div>
        </div>
        <div id={progressId} className="dokod-matter-dialog__progress">
          {shown ? (
            <>
              <div className="contents" ref={progressHostRef} />
              <MatterTaskPanel key={displayMatterId} threadId={detailTaskId} onBack={backToProgress} />
            </>
          ) : null}
        </div>
      </MatterDialogBody>
    );
  }

  return (
    <Dialog
      open={overlayVisible}
      onOpenChange={(open) => {
        if (!open) matters.exitMatter();
      }}
    >
      <DialogContent
        ref={dialogRef}
        // The page unmounts the dialog when its closing motion is over.
        forceMount
        className="dokod-matter-dialog"
        overlayClassName="dokod-matter-dialog__overlay"
        closeLabel={t("common.actions.close")}
        closeButtonClassName="top-3"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
      >
        <MatterDialogHeader
          selectedMatterId={displayMatterId}
          actionsHostRef={filledRef.current ? actionsHostRef : undefined}
        />
        {/* Content kept from before takes no input while the dialog closes or another Matter is on its way. */}
        <div className="contents" inert={!shown}>
          {lastBodyRef.current}
        </div>
      </DialogContent>
    </Dialog>
  );
});

/** The empty input box, in its usual place until the real one mounts. */
function MatterComposerFrame({ height }: { height?: string }) {
  return (
    <div className="chat-dock" aria-hidden="true">
      <div className="chat-editor chat-editor-dock">
        {/* The real one has its toolbar here; it is empty, but the gap after it counts. */}
        <div className="chat-toolbar" />
        <div
          className="chat-input-shell"
          data-controls="prompt-input"
          data-composer-layout="two-row"
          style={height ? { minHeight: `calc(${height} - 6px - var(--chat-dock-pad-bottom))` } : undefined}
        />
      </div>
    </div>
  );
}

function MatterDialogBody({
  taskOpen,
  collapsed,
  onCollapsedChange,
  progressId,
  onBack,
  children,
}: {
  taskOpen: boolean;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  progressId: string;
  onBack: () => void;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [bodyWidth, setBodyWidth] = useState(0);
  const [taskWidth, setTaskWidth] = useState<number>();
  const [progressWidth, setProgressWidth] = useState<number | undefined>(readStoredProgressWidth);
  const widthBeforeDragRef = useRef(progressWidth);

  useEffect(() => {
    if (!taskOpen) setTaskWidth(undefined);
  }, [taskOpen]);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (collapsed || !body) return;
    setBodyWidth(body.clientWidth);
    const observer = new ResizeObserver(() => setBodyWidth(body.clientWidth));
    observer.observe(body);
    return () => observer.disconnect();
  }, [collapsed]);

  // Keep both columns usable when the dialog is narrower than the workbench split.
  const minWidth = taskOpen
    ? Math.min(RIGHT_PANEL_TIERS.conversation.minWidth, bodyWidth * 0.4)
    : Math.min(260, bodyWidth * 0.4);
  const maxWidth = Math.max(minWidth, bodyWidth - Math.min(RIGHT_PANEL_MAIN_HARD_MIN_WIDTH, bodyWidth * 0.4));
  const defaultWidth = taskOpen
    ? bodyWidth / 2
    : Math.max(260, Math.min(520, Math.round(bodyWidth * 0.42)));
  const activeCustomWidth = taskOpen ? taskWidth : progressWidth;
  const width = Math.max(minWidth, Math.min(maxWidth, activeCustomWidth ?? defaultWidth));
  const column = collapsed
    ? "28px"
    : taskOpen
      ? (taskWidth === undefined ? "50%" : `${width}px`)
      : (progressWidth === undefined ? undefined : `${width}px`);
  const railLabel = t("assistant.matters.milestones");
  // The divider closes the task first, so only the progress itself can be folded away.
  const collapse = taskOpen ? onBack : () => onCollapsedChange(true);

  return (
    <div
      ref={bodyRef}
      className="dokod-matter-dialog__body"
      data-collapsed={collapsed ? "true" : undefined}
      style={column !== undefined ? { gridTemplateColumns: `minmax(0, 1fr) ${column}` } : undefined}
    >
      {children}
      {collapsed ? (
        <QuickTooltip label={t("assistant.layout.expandRail", { label: railLabel })}>
          <button
            type="button"
            className="dokod-matter-dialog__expand-handle"
            aria-expanded={false}
            aria-controls={progressId}
            aria-label={t("assistant.layout.expandRail", { label: railLabel })}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              if (event.detail > 0) event.currentTarget.blur();
              playUiSound("detent", { volume: 0.7 });
              onCollapsedChange(false);
            }}
          >
            <ArrowLeftIcon size={16} aria-hidden />
          </button>
        </QuickTooltip>
      ) : (
        <ResizableDrawerHandle
          label={railLabel}
          ariaLabel={taskOpen ? t("assistant.matters.backToList") : undefined}
          controls={progressId}
          width={width}
          minWidth={minWidth}
          maxWidth={maxWidth}
          onToggle={collapse}
          onResizeStart={() => {
            widthBeforeDragRef.current = progressWidth;
          }}
          onDragCollapse={() => {
            if (!taskOpen) setProgressWidth(widthBeforeDragRef.current);
            collapse();
          }}
          onResize={taskOpen ? setTaskWidth : setProgressWidth}
          onResizeEnd={(next) => {
            if (next === undefined) return;
            if (taskOpen) {
              setTaskWidth(next);
            } else {
              setProgressWidth(next);
              writeStoredProgressWidth(next);
            }
          }}
          onResetWidth={() => {
            if (taskOpen) {
              setTaskWidth(undefined);
            } else {
              setProgressWidth(undefined);
              writeStoredProgressWidth(undefined);
            }
          }}
        />
      )}
    </div>
  );
}

function MatterTaskPanel({ threadId, onBack }: { threadId?: string; onBack: () => void }) {
  const { t } = useDokodI18n();
  const backRef = useDialogStep({ active: Boolean(threadId), onBack });
  const backLabel = t("assistant.matters.backToList");
  const backButton = (
    <QuickTooltip label={backLabel}>
      <BareIconButton
        ref={backRef}
        type="button"
        aria-label={backLabel}
        onClick={onBack}
      >
        <ArrowLeftIcon size={16} aria-hidden />
      </BareIconButton>
    </QuickTooltip>
  );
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
