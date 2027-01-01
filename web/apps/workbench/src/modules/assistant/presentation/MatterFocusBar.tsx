import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";
import { useService } from "@dokod/infra/di";
import type { Snapshot } from "valtio/vanilla";
import type { RouterConversationContext } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { toast } from "@dokod/ui-system/components/sonner";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { syncChatComposerDockHeight } from "../../../shared/chat/ChatLayout";
import { PaneVisibilityProvider, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { ThreadConversation } from "../../agent/presentation";
import { IAssistantMatters } from "../contract";
import {
  buildLocalMatterSlice,
  resolveSliceMessageId,
  type LocalMatterAttribution,
} from "../domain/matterLocalFastPath";
import "./assistantMatters.css";

const MATTER_FOCUS_EXIT_MS = 180;

function hasHigherOverlayOpen(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [data-vaul-drawer][data-state="open"]',
    ),
  );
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

/**
 * Codex App Dot-style translucent frosted-glass focus layer for a Matter.
 * Loaded lazily only when Matters are enabled and opened, keeping L1 static JS zero-cost.
 * The full main conversation remains mounted underneath and recedes (`scale(0.96)`),
 * while this layer floats above with a single static `backdrop-filter` pass and
 * pure `opacity` / `transform` transitions for 60fps performance.
 */
export const MatterFocusOverlay = memo(function MatterFocusOverlay({
  focusedMatterId,
  paneRef,
  visible,
  onExited,
  conversationProps,
  routerConversationId,
  mainContext,
  matterAttribution,
}: {
  readonly focusedMatterId: string;
  readonly paneRef?: RefObject<HTMLDivElement | null>;
  readonly visible: boolean;
  readonly onExited: () => void;
  readonly conversationProps: FocusThreadConversationProps;
  readonly routerConversationId?: string;
  readonly mainContext?: Partial<Snapshot<RouterConversationContext>>;
  readonly matterAttribution?: LocalMatterAttribution | null;
}) {
  const { t } = useDokodI18n();
  const matters = useService(IAssistantMatters);
  const mattersState = useVisibleSnapshot(matters.store, visible);
  const mainThreadState = useVisibleSnapshot(conversationProps.service.store, visible && Boolean(focusedMatterId));

  const focusedMatterTitle = focusedMatterId
    ? (matters.controller?.findSummary(focusedMatterId)?.title || t("assistant.matters.untitled"))
    : "";
  const storedMatterSlice = focusedMatterId ? (mattersState.sliceById[focusedMatterId] ?? null) : null;
  const optimisticMatterSlice = useMemo(() => {
    if (!focusedMatterId || storedMatterSlice || !routerConversationId || !mainContext) {
      return null;
    }
    return buildLocalMatterSlice({
      matterId: focusedMatterId,
      routerConversationId,
      messages: mainThreadState.messages,
      runs: mainThreadState.runs,
      interactions: mainThreadState.interactions,
      context: mainContext,
      attribution: matterAttribution,
    });
  }, [
    focusedMatterId,
    mainContext,
    mainThreadState.interactions,
    mainThreadState.messages,
    mainThreadState.runs,
    matterAttribution,
    routerConversationId,
    storedMatterSlice,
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

  const [presented, setPresented] = useState<{
    readonly id: string;
    readonly title: string;
    readonly exiting: boolean;
  } | null>(() =>
    focusedMatterId
      ? { id: focusedMatterId, title: focusedMatterTitle, exiting: false }
      : null,
  );
  const retainedSliceRef = useRef<typeof focusedMatterSliceProp>(null);
  if (focusedMatterSliceProp) {
    retainedSliceRef.current = focusedMatterSliceProp;
  }

  useEffect(() => {
    if (focusedMatterId) {
      setPresented((prev) =>
        prev && prev.id === focusedMatterId && prev.title === focusedMatterTitle && !prev.exiting
          ? prev
          : { id: focusedMatterId, title: focusedMatterTitle, exiting: false },
      );
      return;
    }
    if (prefersReducedMotion()) {
      retainedSliceRef.current = null;
      setPresented(null);
      onExited();
      return;
    }
    setPresented((prev) => (prev ? { ...prev, exiting: true } : null));
    const timer = window.setTimeout(() => {
      retainedSliceRef.current = null;
      setPresented(null);
      onExited();
    }, MATTER_FOCUS_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [focusedMatterId, focusedMatterTitle, onExited]);

  const syncDockHeight = useCallback(() => {
    const pane = paneRef?.current;
    if (!pane) return;
    syncChatComposerDockHeight(pane.querySelector<HTMLElement>(":scope > .chat-dock"));
  }, [paneRef]);

  const focusPhase = presented ? (presented.exiting ? "exiting" : "open") : "";
  useLayoutEffect(() => {
    const pane = paneRef?.current;
    if (!pane) return;
    if (focusPhase) {
      pane.dataset.matterFocus = focusPhase;
    } else {
      delete pane.dataset.matterFocus;
    }
    if (focusPhase === "open") {
      syncDockHeight();
    }
    return () => {
      delete pane.dataset.matterFocus;
    };
  }, [focusPhase, paneRef, syncDockHeight]);

  const handleExit = useCallback(() => {
    matters.exitMatter();
  }, [matters]);

  const exiting = Boolean(presented?.exiting);
  useEffect(() => {
    if (!presented || exiting || typeof document === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isImeKeyboardEvent(event)) {
        return;
      }
      if (hasHigherOverlayOpen()) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest(".chat-input-shell")) {
        return;
      }
      event.preventDefault();
      handleExit();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [exiting, handleExit, presented]);

  const displayMatterId = focusedMatterId || presented?.id || "";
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

  const activeSlice = focusedMatterSliceProp ?? (presented ? retainedSliceRef.current : null);
  if (!presented || !activeSlice) return null;

  const displayTitle = presented.title || t("assistant.matters.untitled");
  const overlayVisible = visible && !presented.exiting;

  return (
    <PaneVisibilityProvider visible={overlayVisible}>
      <div
        className="dokod-matter-focus-layer"
        data-exiting={presented.exiting ? "true" : undefined}
        role="region"
        aria-label={displayTitle}
      >
        <div
          className="dokod-matter-focus-backdrop"
          aria-hidden="true"
        />
        <div
          className="dokod-matter-focus-pane chat-pane"
        >
          <ThreadConversation
            key={presented.id}
            {...conversationProps}
            empty={emptyNode}
            topBanner={null}
            trailingFooter={null}
            scrollVisible={overlayVisible}
            pinHubSlot={null}
            focusedMatterSlice={activeSlice}
            unreadRecap={undefined}
          />
        </div>
      </div>
    </PaneVisibilityProvider>
  );
});
