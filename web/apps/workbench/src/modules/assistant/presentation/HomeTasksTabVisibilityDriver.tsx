import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { useService } from "@dokod/infra/di";
import type { usePromptThreadPeek } from "../../../shared/chat/promptThreadPeekContext";
import { shouldSkipBackgroundPreload } from "../../../shared/fileContentPreloadCache";
import { useVisibleInterval } from "../../../shared/useVisibleInterval";
import { useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench } from "../../agent/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { IDriveItemSummaryCatalog, IDriveItemViewer, isPreviewImageResource } from "../../drive/contract";
import { IAssistantInbox, IAssistantService, ILocalGitDiffDrawer, IPullRequestViewerService } from "../contract";
import type { HomeTaskHoverCoordinator, HomeTaskPeekController } from "../domain/homeTaskHoverPolicy";
import type { HomeTaskPeekData } from "../domain/homeTaskPeek";
import { isTemporaryRightPaneOpen } from "../domain/homeTasksProjection";
import { clearHomeTasksTabUnread } from "../domain/homeTasksUnread";
import type { NeedsYouItem } from "../domain/needsYouItems";
import {
  useAssistantPanelActiveTab,
  useAssistantPanelHeaderContext,
  useAssistantPanelVisible,
} from "./AssistantHomeLayout";
import { preloadDeliverableImage } from "./deliverableImagePreload";
import { handleSharedTaskPromptDocVisibility, type HomeTaskEntry } from "./homeTaskRailShared";
import { RUNNING_ONE_MINUTE_MS, type createHomeTasksElapsedClock } from "./TaskPeekCard";

export const TASK_LOCATE_HIGHLIGHT_DURATION_MS = 1850;
const TASK_LOCATE_REVEAL_FALLBACK_MS = 420;
export const TASK_LOCATE_RAIL_SETTLE_DELAY_MS = 180;
const TASK_LOCATE_STALE_MS = 2500;

export interface PendingHomeTaskLocate {
  readonly threadId: string;
  readonly nonce: number;
  readonly settleDelayMs: number;
  readonly requestedAt: number;
}

function scrollTaskCardIntoRailView(
  scrollEl: HTMLElement,
  card: HTMLElement,
  prefersReduced: boolean,
): void {
  const scrollRect = scrollEl.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  if (scrollRect.height <= 0 || cardRect.height <= 0) return;
  const comfortTop = scrollRect.top + 32;
  const comfortBottom = scrollRect.bottom - Math.min(84, scrollRect.height * 0.25);
  if (cardRect.top >= comfortTop && cardRect.bottom <= comfortBottom) return;
  const cardCenterOffset =
    cardRect.top - scrollRect.top + scrollEl.scrollTop + cardRect.height / 2;
  const maxScrollTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
  const targetTop = Math.max(
    0,
    Math.min(maxScrollTop, Math.round(cardCenterOffset - scrollEl.clientHeight * 0.4)),
  );
  scrollEl.scrollTo({
    top: targetTop,
    behavior: prefersReduced ? "auto" : "smooth",
  });
}

export interface SuspendedHomeTaskPeek {
  readonly threadId: string;
  readonly taskDrawerOpenSeq: number;
  readonly composerFocusRevision: number;
  openedDrawer: boolean;
}

export const HomeTasksTabVisibilityDriver = memo(function HomeTasksTabVisibilityDriver({
  homeVisible,
  workbenchSurface,
  liveOverviewOpen,
  entries,
  peekByThreadId,
  topWarmupKey,
  locateRequest,
  newestRunningStartedAtMs,
  rootRef,
  scrollElRef,
  lastPointerRef,
  menuThreadIdRef,
  entryByIdRef,
  needsYouByKeyRef,
  exitingIdsRef,
  suspendedPeekRef,
  handledLocateNonceRef,
  peekController,
  hoverCoordinator,
  elapsedClock,
  sharedThreadPeek,
  clearPeekTimers,
  clearRowTooltip,
  clearLocatedHighlight,
  clearSuspendedPeek,
  clearSuspendVerifyRaf,
  setMenuThreadId,
  syncScrollFade,
  triggerCardHighlight,
  flushExitingHeightMotionRef,
}: {
  readonly homeVisible: boolean;
  readonly workbenchSurface: string;
  readonly liveOverviewOpen: boolean;
  readonly entries: readonly HomeTaskEntry[];
  readonly peekByThreadId: ReadonlyMap<string, HomeTaskPeekData>;
  readonly topWarmupKey: string;
  readonly locateRequest: PendingHomeTaskLocate | null;
  readonly newestRunningStartedAtMs: number | null;
  readonly rootRef: { readonly current: HTMLDivElement | null };
  readonly scrollElRef: { readonly current: HTMLDivElement | null };
  readonly lastPointerRef: { readonly current: { readonly x: number; readonly y: number } | null };
  readonly menuThreadIdRef: { readonly current: string | null };
  readonly entryByIdRef: { readonly current: ReadonlyMap<string, HomeTaskEntry> };
  readonly needsYouByKeyRef: { readonly current: ReadonlyMap<string, NeedsYouItem> };
  readonly exitingIdsRef: { readonly current: ReadonlySet<string> };
  readonly suspendedPeekRef: { readonly current: SuspendedHomeTaskPeek | null };
  readonly handledLocateNonceRef: { current: number };
  readonly peekController: HomeTaskPeekController;
  readonly hoverCoordinator: HomeTaskHoverCoordinator;
  readonly elapsedClock: ReturnType<typeof createHomeTasksElapsedClock>;
  readonly sharedThreadPeek: ReturnType<typeof usePromptThreadPeek>;
  readonly clearPeekTimers: () => void;
  readonly clearRowTooltip: () => void;
  readonly clearLocatedHighlight: () => void;
  readonly clearSuspendedPeek: () => void;
  readonly clearSuspendVerifyRaf: () => void;
  readonly setMenuThreadId: (next: string | null) => void;
  readonly syncScrollFade: (el?: HTMLDivElement | null) => void;
  readonly triggerCardHighlight: (card: HTMLElement) => void;
  readonly flushExitingHeightMotionRef: { readonly current: () => void };
}) {
  const assistant = useService(IAssistantService);
  const { phase: assistantPhase, composerFocusRevision } = useVisibleSnapshot(
    assistant.store,
    homeVisible,
  );
  const assistantHomeSettled = assistantPhase !== "loading";
  const workbench = useService(IAgentWorkbench);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const sidebar = useService(ICompanionSidebar);
  const { taskDrawerThreadId: rawTaskDrawerThreadId, taskDrawerOpenSeq } = useVisibleSnapshot(
    workbench.store,
    homeVisible,
  );
  const inboxDrawerSnap = useVisibleSnapshot(inbox.store, homeVisible);
  const prDrawerOpen = Boolean(useVisibleSnapshot(pullRequestViewer.store, homeVisible).active);
  const localDiffOpen = useVisibleSnapshot(localGitDiff.store, homeVisible).open;
  const sidebarState = useVisibleSnapshot(sidebar.store, homeVisible);
  const taskDrawerThreadId = rawTaskDrawerThreadId || null;
  const selectedThreadId = taskDrawerThreadId;
  const temporaryRightPaneOpen = isTemporaryRightPaneOpen({
    inboxSelectedId: inboxDrawerSnap.selectedId,
    prDrawerOpen,
    inboxPreview: inboxDrawerSnap.preview,
    localDiffOpen,
    sidebarScopeKey: sidebarState.scopeKey,
    sidebarOpen: sidebarState.open,
  });
  const anyRightDrawerOpen = Boolean(
    temporaryRightPaneOpen || taskDrawerThreadId || liveOverviewOpen,
  );
  const driveCatalog = useService(IDriveItemSummaryCatalog);
  const driveViewer = useService(IDriveItemViewer);
  const panelHeader = useAssistantPanelHeaderContext();
  const panelVisible = useAssistantPanelVisible();
  const activePanelTab = useAssistantPanelActiveTab();
  const isTasksTabVisible = Boolean(
    homeVisible && panelHeader && activePanelTab === "tasks" && panelVisible,
  );
  const activeTabIsTasks = !panelHeader || activePanelTab === "tasks";
  const listOrDrawerVisible =
    isTasksTabVisible || (homeVisible && (Boolean(selectedThreadId) || liveOverviewOpen));

  useLayoutEffect(() => {
    if (!isTasksTabVisible) {
      flushExitingHeightMotionRef.current();
    }
  }, [flushExitingHeightMotionRef, isTasksTabVisible]);

  useEffect(() => {
    if (!isTasksTabVisible) {
      clearPeekTimers();
      clearRowTooltip();
      hoverCoordinator.cancelScrollRecovery();
      hoverCoordinator.suppressUntilMove(lastPointerRef.current);
      hoverCoordinator.closePeek();
      setMenuThreadId(null);
      clearLocatedHighlight();
      if (!homeVisible || workbenchSurface !== "home" || !activeTabIsTasks) {
        clearSuspendedPeek();
      }
    }
  }, [
    activeTabIsTasks,
    clearLocatedHighlight,
    clearPeekTimers,
    clearRowTooltip,
    clearSuspendedPeek,
    homeVisible,
    hoverCoordinator,
    isTasksTabVisible,
    lastPointerRef,
    setMenuThreadId,
    workbenchSurface,
  ]);

  useEffect(() => {
    const suspended = suspendedPeekRef.current;
    if (!suspended) return;

    const contextChanged =
      !homeVisible ||
      workbenchSurface !== "home" ||
      !activeTabIsTasks ||
      taskDrawerOpenSeq !== suspended.taskDrawerOpenSeq ||
      assistant.store.composerFocusRevision !== suspended.composerFocusRevision ||
      liveOverviewOpen ||
      (!temporaryRightPaneOpen && Boolean(taskDrawerThreadId));

    if (contextChanged) {
      clearSuspendedPeek();
      return;
    }

    if (anyRightDrawerOpen) {
      suspended.openedDrawer = true;
      clearSuspendVerifyRaf();
      return;
    }

    if (!suspended.openedDrawer || !isTasksTabVisible) return;

    clearSuspendedPeek();
    if (menuThreadIdRef.current !== null || peekController.getThreadId() !== null) return;
    const threadId = suspended.threadId;
    const isListed =
      entryByIdRef.current.has(threadId) || needsYouByKeyRef.current.has(threadId);
    if (!isListed || exitingIdsRef.current.has(threadId)) return;
    const scrollEl = scrollElRef.current;
    if (!scrollEl) return;
    const card = scrollEl.querySelector<HTMLElement>(
      `:scope > :not([data-hidden="true"]) [data-home-task-id="${CSS.escape(threadId)}"]`,
    );
    if (!card || !card.isConnected) return;
    const cardRect = card.getBoundingClientRect();
    const scrollRect = scrollEl.getBoundingClientRect();
    if (
      (cardRect.width <= 0 && cardRect.height <= 0) ||
      cardRect.bottom <= scrollRect.top ||
      cardRect.top >= scrollRect.bottom
    ) {
      return;
    }
    hoverCoordinator.clearSuppression();
    sharedThreadPeek?.onDismiss();
    hoverCoordinator.restoreSuspendedPeek(threadId);
  }, [
    activeTabIsTasks,
    anyRightDrawerOpen,
    assistant,
    clearSuspendVerifyRaf,
    clearSuspendedPeek,
    composerFocusRevision,
    entryByIdRef,
    exitingIdsRef,
    homeVisible,
    hoverCoordinator,
    isTasksTabVisible,
    liveOverviewOpen,
    menuThreadIdRef,
    needsYouByKeyRef,
    peekController,
    scrollElRef,
    sharedThreadPeek,
    suspendedPeekRef,
    taskDrawerOpenSeq,
    taskDrawerThreadId,
    temporaryRightPaneOpen,
    workbenchSurface,
  ]);

  useEffect(() => {
    if (!isTasksTabVisible || shouldSkipBackgroundPreload()) return;
    const attachmentIds: string[] = [];
    const seenAttachmentIds = new Set<string>();
    const screenshotIds = new Set<string>();
    const driveIds: string[] = [];
    const seenDriveIds = new Set<string>();

    let scannedTasks = 0;
    for (const entry of entries) {
      if (entry.archived) continue;
      if (scannedTasks >= 12) break;
      const items = peekByThreadId.get(entry.thread.id)?.deliverables;
      if (!items || items.length === 0) continue;
      scannedTasks += 1;
      for (const item of items.slice(0, 4)) {
        if (item.kind === "image") {
          if (attachmentIds.length < 16 && !seenAttachmentIds.has(item.attachmentId)) {
            seenAttachmentIds.add(item.attachmentId);
            attachmentIds.push(item.attachmentId);
          }
        } else if (item.kind === "web-preview") {
          if (item.screenshotId && attachmentIds.length < 16 && !seenAttachmentIds.has(item.screenshotId)) {
            seenAttachmentIds.add(item.screenshotId);
            screenshotIds.add(item.screenshotId);
            attachmentIds.push(item.screenshotId);
          }
        } else if (item.kind === "video") {
          if (attachmentIds.length < 16 && !seenAttachmentIds.has(item.attachmentId)) {
            seenAttachmentIds.add(item.attachmentId);
            attachmentIds.push(item.attachmentId);
          }
        } else if (item.kind === "attachment") {
          if (attachmentIds.length < 16 && !seenAttachmentIds.has(item.attachmentId)) {
            seenAttachmentIds.add(item.attachmentId);
            attachmentIds.push(item.attachmentId);
          }
          if (item.screenshotId && attachmentIds.length < 16 && !seenAttachmentIds.has(item.screenshotId)) {
            seenAttachmentIds.add(item.screenshotId);
            screenshotIds.add(item.screenshotId);
            attachmentIds.push(item.screenshotId);
          }
        } else if (item.kind === "drive-item") {
          if (driveIds.length < 8 && !seenDriveIds.has(item.itemId)) {
            seenDriveIds.add(item.itemId);
            driveIds.push(item.itemId);
          }
        }
      }
    }

    if (attachmentIds.length === 0 && driveIds.length === 0) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      for (const itemId of driveIds) {
        driveCatalog.ensure(itemId);
        const peeked = driveViewer.peekItemPreview?.(itemId);
        if (peeked?.url && isPreviewImageResource(peeked.name, peeked.mimeType)) {
          preloadDeliverableImage(
            { ...peeked, fileName: peeked.name },
            { shownAs: "thumbnail", priority: "idle", signal: controller.signal },
          );
        }
      }
      const unresolvedIds = attachmentIds.filter(
        (id) => !workbench.previewAttachments.peekContent(id),
      );
      const warmResolvedAttachments = () => {
        if (controller.signal.aborted) return;
        for (const id of attachmentIds) {
          const resolved = workbench.previewAttachments.peekContent(id);
          if (!resolved) continue;
          if (isPreviewImageResource(resolved.fileName, resolved.mimeType)) {
            preloadDeliverableImage(resolved, {
              shownAs: screenshotIds.has(id) ? "screenshot" : "thumbnail",
              attachmentId: id,
              priority: "idle",
              signal: controller.signal,
            });
          }
        }
      };
      if (unresolvedIds.length > 0) {
        void workbench.previewAttachments
          .resolveMany(unresolvedIds, controller.signal)
          .then(warmResolvedAttachments)
          .catch(() => {});
      } else {
        warmResolvedAttachments();
      }
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    driveCatalog,
    driveViewer,
    entries,
    isTasksTabVisible,
    peekByThreadId,
    workbench.previewAttachments,
  ]);

  useEffect(() => {
    if (isTasksTabVisible) {
      clearHomeTasksTabUnread();
    }
  }, [isTasksTabVisible]);

  useEffect(() => {
    if (assistantHomeSettled) {
      handleSharedTaskPromptDocVisibility();
    }
  }, [assistantHomeSettled]);

  useEffect(() => {
    if (!assistantHomeSettled || !listOrDrawerVisible || !topWarmupKey) return;
    const ids = topWarmupKey.split(",").filter(Boolean);
    const timer = window.setTimeout(() => {
      for (const id of ids.slice(0, 2)) {
        workbench.prefetchThread(id);
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [assistantHomeSettled, listOrDrawerVisible, topWarmupKey, workbench]);

  useEffect(() => {
    if (!locateRequest || !isTasksTabVisible) return;
    if (handledLocateNonceRef.current === locateRequest.nonce) return;
    if (Date.now() - locateRequest.requestedAt > TASK_LOCATE_STALE_MS) {
      handledLocateNonceRef.current = locateRequest.nonce;
      return;
    }

    let cancelled = false;
    let rafId: number | null = null;
    let waitTimer: number | null = null;
    let highlightDelayTimer: number | null = null;
    let detachTransition: (() => void) | null = null;

    const prefersReduced = prefersReducedMotion();

    const findCard = (): { scrollEl: HTMLDivElement; card: HTMLElement } | null => {
      const scrollEl = scrollElRef.current;
      if (!scrollEl) return null;
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(locateRequest.threadId)
          : locateRequest.threadId.replace(/["\\]/g, "\\$&");
      const card = scrollEl.querySelector<HTMLElement>(
        `:scope > :not([data-hidden="true"]) [data-home-task-id="${escaped}"]`,
      );
      if (!card) return null;
      return { scrollEl, card };
    };

    const runLocate = (delayHighlightMs: number) => {
      if (cancelled) return;
      const found = findCard();
      if (!found) return;
      syncScrollFade(found.scrollEl);
      scrollTaskCardIntoRailView(found.scrollEl, found.card, prefersReduced);
      if (delayHighlightMs > 0 && !prefersReduced) {
        highlightDelayTimer = window.setTimeout(() => {
          highlightDelayTimer = null;
          if (cancelled) return;
          const latest = findCard();
          if (latest) {
            handledLocateNonceRef.current = locateRequest.nonce;
            triggerCardHighlight(latest.card);
          }
        }, delayHighlightMs);
      } else {
        handledLocateNonceRef.current = locateRequest.nonce;
        triggerCardHighlight(found.card);
      }
    };

    let settleCheckRafId: number | null = null;
    const HEIGHT_TRANSITION_SELECTOR =
      ".dokod-reveal-grid, .dokod-home-tasks__row-slot, .dokod-home-tasks__section-slot";
    const ACTIVE_HEIGHT_SLOT_SELECTOR =
      '.dokod-home-tasks__row-slot[data-height-state="entering"], .dokod-home-tasks__row-slot[data-height-state="exiting"], .dokod-home-tasks__section-slot[data-height-state="entering"], .dokod-home-tasks__section-slot[data-height-state="exiting"]';

    const hasPendingOrRunningHeightTransition = (
      scrollEl: HTMLElement,
      card: HTMLElement,
    ): boolean => {
      const candidates = new Set<HTMLElement>();
      let cursor: HTMLElement | null = card;
      while (cursor && cursor !== scrollEl) {
        if (cursor.matches(HEIGHT_TRANSITION_SELECTOR)) {
          candidates.add(cursor);
        }
        cursor = cursor.parentElement;
      }
      for (const slot of scrollEl.querySelectorAll<HTMLElement>(ACTIVE_HEIGHT_SLOT_SELECTOR)) {
        candidates.add(slot);
      }
      for (const el of candidates) {
        const heightState = el.dataset.heightState;
        if (heightState === "entering" || heightState === "exiting") {
          return true;
        }
        void el.offsetHeight;
        if (
          el
            .getAnimations?.()
            .some(
              (anim) =>
                anim.playState === "running" &&
                (!("transitionProperty" in anim) ||
                  (anim as CSSTransition).transitionProperty === "grid-template-rows"),
            )
        ) {
          return true;
        }
      }
      return false;
    };

    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      if (cancelled) return;
      const found = findCard();
      if (!found) return;
      if (!prefersReduced && hasPendingOrRunningHeightTransition(found.scrollEl, found.card)) {
        let settled = false;
        const finish = () => {
          if (settled || cancelled) return;
          settled = true;
          detachTransition?.();
          detachTransition = null;
          if (settleCheckRafId !== null) {
            window.cancelAnimationFrame(settleCheckRafId);
            settleCheckRafId = null;
          }
          if (waitTimer !== null) {
            window.clearTimeout(waitTimer);
            waitTimer = null;
          }
          runLocate(0);
        };
        const onTransitionEnd = (event: TransitionEvent) => {
          if (event.propertyName !== "grid-template-rows") return;
          if (settleCheckRafId !== null) {
            window.cancelAnimationFrame(settleCheckRafId);
          }
          settleCheckRafId = window.requestAnimationFrame(() => {
            settleCheckRafId = null;
            if (cancelled || settled) return;
            const latest = findCard();
            if (!latest || !hasPendingOrRunningHeightTransition(latest.scrollEl, latest.card)) {
              finish();
            }
          });
        };
        found.scrollEl.addEventListener("transitionend", onTransitionEnd);
        detachTransition = () =>
          found.scrollEl.removeEventListener("transitionend", onTransitionEnd);
        waitTimer = window.setTimeout(finish, TASK_LOCATE_REVEAL_FALLBACK_MS);
        return;
      }
      runLocate(locateRequest.settleDelayMs);
    });

    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (settleCheckRafId !== null) window.cancelAnimationFrame(settleCheckRafId);
      if (waitTimer !== null) window.clearTimeout(waitTimer);
      if (highlightDelayTimer !== null) window.clearTimeout(highlightDelayTimer);
      detachTransition?.();
    };
  }, [handledLocateNonceRef, isTasksTabVisible, locateRequest, scrollElRef, syncScrollFade, triggerCardHighlight]);

  const newestRunningStartedAtMsRef = useRef<number | null>(newestRunningStartedAtMs);
  newestRunningStartedAtMsRef.current = newestRunningStartedAtMs;
  const isClockVisible = panelHeader ? isTasksTabVisible : homeVisible;
  const [fastRunningTick, setFastRunningTick] = useState(
    () =>
      newestRunningStartedAtMs !== null &&
      Date.now() - newestRunningStartedAtMs < RUNNING_ONE_MINUTE_MS,
  );
  const tickRunningClock = useCallback(() => {
    const now = elapsedClock.tick();
    const newest = newestRunningStartedAtMsRef.current;
    const nextFast = newest !== null && now - newest < RUNNING_ONE_MINUTE_MS;
    setFastRunningTick((prev) => (prev === nextFast ? prev : nextFast));
  }, [elapsedClock]);

  useLayoutEffect(() => {
    if (newestRunningStartedAtMs === null || !isClockVisible) return;
    tickRunningClock();
  }, [isClockVisible, newestRunningStartedAtMs, tickRunningClock]);

  const runningTickIntervalMs =
    newestRunningStartedAtMs === null
      ? null
      : fastRunningTick
        ? 1000
        : 15_000;

  useVisibleInterval(tickRunningClock, runningTickIntervalMs, {
    elementRef: rootRef,
    enabled: isClockVisible,
  });

  return null;
});
