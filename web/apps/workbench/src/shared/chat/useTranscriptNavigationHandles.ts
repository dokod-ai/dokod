import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { flushSync } from "react-dom";
import {
  escapeCssAttrValue,
  isReplyStillCollapsed,
  type ConversationMessagesProps,
} from "./ConversationMessagesContext";
import { isMinimalFoldableWork, isSystemNoticeMessage, isWork } from "./ConversationRunViews";
import type { DokodTranscriptMessage } from "./conversation";
import { yieldProgrammaticLayoutScroll } from "./layoutScrollLock";
import { isProgrammaticRevealActive } from "./revealScrollMotion";
import { useAgentTranscriptNavigation } from "./transcriptNavigation";
import { createTailWindow, resolveWindowBounds } from "./transcriptWindow";
import { shouldCommitRevealedLanding, type RevealAlignmentOptions } from "./unreadAssistantReplyState";
import { writeClampedScrollTop, type useTranscriptRevealMotion } from "./useTranscriptRevealMotion";
import type { useTranscriptRows } from "./useTranscriptRows";
import type { useTranscriptSlidingWindow } from "./useTranscriptSlidingWindow";

type TranscriptNavigationHandlesOptions = Pick<
  ConversationMessagesProps,
  "scrollRestoreRef" | "attachmentNavigationRef"
> & Pick<
  ReturnType<typeof useTranscriptRows>,
  "findRowIndex" | "layout" | "committedRowsRef" | "work"
> & {
  threadId: string;
  list: RefObject<HTMLDivElement | null>;
  host: () => HTMLElement | null;
  messages: readonly DokodTranscriptMessage[];
  activeRunId: string | null;
  expanded: ReadonlySet<string>;
  expandedLiveRuns: ReadonlySet<string>;
  minimal: boolean;
  compactCommandRunIds: ReadonlySet<string>;
  setExpanded: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setExpandedLiveRuns: Dispatch<SetStateAction<ReadonlySet<string>>>;
  revealingScrollRef: RefObject<boolean>;
  revealMotion: ReturnType<typeof useTranscriptRevealMotion>;
  slidingWindow: Pick<
    ReturnType<typeof useTranscriptSlidingWindow>,
    | "acknowledgeLoadedUnreads"
    | "anchorHandleRef"
    | "ensureRowMounted"
    | "markAllRepliesRead"
    | "onUserDownwardScroll"
    | "recheckUnreadVisibilityRef"
    | "setWindowState"
    | "windowBoundsRef"
    | "windowStateRef"
  >;
};

export function useTranscriptNavigationHandles({
  threadId,
  list,
  host,
  messages,
  activeRunId,
  expanded,
  expandedLiveRuns,
  minimal,
  work,
  compactCommandRunIds,
  findRowIndex,
  layout,
  committedRowsRef,
  setExpanded,
  setExpandedLiveRuns,
  scrollRestoreRef,
  attachmentNavigationRef,
  revealingScrollRef,
  revealMotion: {
    clearRevealPin,
    flashRevealHighlight,
    pinRevealedElement,
    jumpToRowBeforePaint,
    glideToRevealedTarget,
  },
  slidingWindow: {
    acknowledgeLoadedUnreads,
    anchorHandleRef,
    ensureRowMounted,
    markAllRepliesRead,
    onUserDownwardScroll,
    recheckUnreadVisibilityRef,
    setWindowState,
    windowBoundsRef,
    windowStateRef,
  },
}: TranscriptNavigationHandlesOptions) {
  const nav = useAgentTranscriptNavigation();
  const revealPendingTokenRef = useRef(0);
  const acquireRevealPendingMarker = useCallback((row: HTMLElement) => {
    const attribute = "data-chat-reveal-pending";
    const token = String(++revealPendingTokenRef.current);
    row.setAttribute(attribute, token);
    const release = (target: HTMLElement) => {
      if (target.getAttribute(attribute) === token) target.removeAttribute(attribute);
    };
    return (settledRow: HTMLElement) => {
      release(row);
      if (settledRow !== row) release(settledRow);
    };
  }, []);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const activeRunIdRef = useRef<string | null>(null);
  activeRunIdRef.current = activeRunId;
  const programmaticRevealCountsRef = useRef<Map<HTMLElement, number>>(new Map());
  const beginProgrammaticReveal = useCallback((viewport: HTMLElement | null) => {
    if (!viewport) return () => {};
    const counts = programmaticRevealCountsRef.current;
    const nextCount = (counts.get(viewport) ?? 0) + 1;
    counts.set(viewport, nextCount);
    viewport.dataset.chatProgrammaticReveal = "true";
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      const current = counts.get(viewport) ?? 0;
      if (current <= 1) {
        counts.delete(viewport);
        delete viewport.dataset.chatProgrammaticReveal;
      } else {
        counts.set(viewport, current - 1);
      }
    };
  }, []);
  useEffect(
    () => () => {
      for (const viewport of programmaticRevealCountsRef.current.keys()) {
        delete viewport.dataset.chatProgrammaticReveal;
      }
      programmaticRevealCountsRef.current.clear();
    },
    [],
  );
  const navStateRef = useRef({
    expanded,
    expandedLiveRuns,
    minimal,
    work,
    compactCommandRunIds,
    beginProgrammaticReveal,
    findRowIndex,
    glideToRevealedTarget,
    jumpToRowBeforePaint,
    pinRevealedElement,
    flashRevealHighlight,
  });
  navStateRef.current = {
    expanded,
    expandedLiveRuns,
    minimal,
    work,
    compactCommandRunIds,
    beginProgrammaticReveal,
    findRowIndex,
    glideToRevealedTarget,
    jumpToRowBeforePaint,
    pinRevealedElement,
    flashRevealHighlight,
  };
  useLayoutEffect(
    () =>
      nav?.register(threadId, async (id, signal, locate, options) => {
        const currentMessages = messagesRef.current;
        const index = currentMessages.findIndex((m) => m.id === id);
        if (index < 0) return null;
        const {
          expanded: currentExpanded,
          expandedLiveRuns: currentExpandedLiveRuns,
          minimal: currentMinimal,
          work: currentWork,
          compactCommandRunIds: currentCompactCommandRunIds,
          beginProgrammaticReveal: currentBeginProgrammaticReveal,
          findRowIndex: currentFindRowIndex,
          glideToRevealedTarget: currentGlideToRevealedTarget,
          jumpToRowBeforePaint: currentJumpToRowBeforePaint,
          pinRevealedElement: currentPinRevealedElement,
          flashRevealHighlight: currentFlashRevealHighlight,
        } = navStateRef.current;
        const endProgrammaticReveal = currentBeginProgrammaticReveal(host());
        try {
          const message = currentMessages[index]!;
          if (
            (currentMinimal
              ? isMinimalFoldableWork(message, currentCompactCommandRunIds)
              : isWork(message)) &&
            currentWork.collapsible.has(message.runId) &&
            !currentExpanded.has(message.runId)
          ) {
            setExpanded((old) => new Set(old).add(message.runId));
          }
          if (
            currentMinimal &&
            activeRunIdRef.current === message.runId &&
            isMinimalFoldableWork(message, currentCompactCommandRunIds) &&
            !currentExpandedLiveRuns.has(message.runId)
          ) {
            setExpandedLiveRuns((old) => new Set(old).add(message.runId));
          }
          const selector = `[data-chat-message="${escapeCssAttrValue(id)}"]`;
          const waitForExpanded = Boolean(options?.waitForExpanded);
          const waitForBodyHydrated = Boolean(options?.waitForBodyHydrated);
          const animate = options?.behavior !== "instant";
          const alignment: RevealAlignmentOptions | undefined =
            options?.align || options?.topOffset !== undefined || options?.bottomClearance !== undefined
              ? { align: options?.align, topOffset: options?.topOffset, bottomClearance: options?.bottomClearance }
              : undefined;
          let expandWaited = 0;
          let attemptedJump = false;
          let scrolled = false;
          let windowChanged = false;
          const resolveTarget = (fallbackRow?: HTMLElement): HTMLElement | Range | null => {
            const currentRow =
              list.current?.querySelector<HTMLElement>(selector) ?? fallbackRow ?? null;
            if (!currentRow) return null;
            return locate?.(currentRow) ?? currentRow;
          };
          const finalizeReveal = async (
            row: HTMLElement,
            jumpedFromOffscreen: boolean,
            switchedWindow: boolean,
          ) => {
            if ((locate || waitForExpanded) && isWork(message)) {
              row.querySelector("details")?.setAttribute("open", "");
            }
            const viewport = host();
            let scrollMode: "none" | "smooth" | "instant" = jumpedFromOffscreen
              ? "instant"
              : "none";
            const releaseRevealPendingMarker = acquireRevealPendingMarker(row);
            let settledRow: HTMLElement = row;
            let installedPin = false;
            try {
              if (viewport) {
                const aligned = await currentGlideToRevealedTarget(
                  viewport,
                  () => resolveTarget(row),
                  signal,
                  {
                    alreadyMounted: !jumpedFromOffscreen,
                    windowChanged: switchedWindow,
                    animate,
                    align: options?.align,
                    topOffset: options?.topOffset,
                    bottomClearance: options?.bottomClearance,
                  },
                );
                signal.throwIfAborted();
                if (
                  aligned === "cancelled" ||
                  !shouldCommitRevealedLanding({
                    aborted: signal.aborted,
                    outcome: aligned,
                  })
                ) {
                  return null;
                }
                if (aligned !== "none") {
                  scrollMode = aligned;
                }
                const landedTarget = resolveTarget(row);
                if (landedTarget && (jumpedFromOffscreen || scrollMode !== "none")) {
                  installedPin = currentPinRevealedElement(viewport, landedTarget);
                }
              }
              signal.throwIfAborted();
              settledRow = list.current?.querySelector<HTMLElement>(selector) ?? row;
              if (!options?.skipHighlight) {
                currentFlashRevealHighlight(settledRow, {
                  viewport,
                  waitForPaint: scrollMode === "instant",
                });
              }
              if (!installedPin) {
                recheckUnreadVisibilityRef.current();
              }
              return settledRow;
            } finally {
              if (
                signal.aborted &&
                !installedPin &&
                viewport &&
                !isProgrammaticRevealActive(viewport)
              ) {
                recheckUnreadVisibilityRef.current();
              }
              releaseRevealPendingMarker(settledRow);
            }
          };
          for (let i = 0; i < 20; i += 1) {
            signal.throwIfAborted();
            const viewport = host();
            let row = list.current?.querySelector<HTMLElement>(selector);
            if (row && (!viewport || viewport.clientHeight > 0)) {
              const awaitingBodyHydration =
                waitForBodyHydrated && row.getAttribute("data-body-truncated") === "true";
              const awaitingReplyExpand = waitForExpanded && isReplyStillCollapsed(row);
              if ((awaitingBodyHydration || awaitingReplyExpand) && expandWaited < 8) {
                expandWaited += 1;
                await new Promise<void>((res) => requestAnimationFrame(() => res()));
                continue;
              }
              return await finalizeReveal(row, scrolled, windowChanged);
            }
            const visibleIndex = currentFindRowIndex(index, committedRowsRef.current);
            if (visibleIndex >= 0 && (!attemptedJump || i % 3 === 0)) {
              attemptedJump = true;
              if (viewport) {
                const switched = currentJumpToRowBeforePaint(
                  viewport,
                  visibleIndex,
                  selector,
                  alignment,
                  locate,
                  { alignImmediately: !animate },
                );
                if (switched) {
                  windowChanged = true;
                  scrolled = true;
                } else if (!animate) {
                  scrolled = true;
                }
                row = list.current?.querySelector<HTMLElement>(selector);
                if (row) {
                  const awaitingBodyHydration =
                    waitForBodyHydrated && row.getAttribute("data-body-truncated") === "true";
                  const awaitingReplyExpand = waitForExpanded && isReplyStillCollapsed(row);
                  if (!awaitingBodyHydration && !awaitingReplyExpand) {
                    return await finalizeReveal(row, scrolled, windowChanged);
                  }
                }
              }
            }
            await new Promise<void>((res) => requestAnimationFrame(() => res()));
          }
          return null;
        } finally {
          endProgrammaticReveal();
        }
      }),
    [acquireRevealPendingMarker, nav, threadId],
  );
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const snapWindowToLiveTail = useCallback((): boolean => {
    clearRevealPin();
    yieldProgrammaticLayoutScroll(host());
    const total = committedRowsRef.current.length;
    const cur = windowStateRef.current;
    const bounds = resolveWindowBounds(cur.window, total);
    if (bounds.laterCount <= 0) {
      if (cur.window.end !== null) {
        flushSync(() => {
          setWindowState((prev) => {
            if (prev.threadId !== cur.threadId || prev.window.end === null) {
              return prev;
            }
            const prevBounds = resolveWindowBounds(
              prev.window,
              committedRowsRef.current.length,
            );
            if (prevBounds.laterCount > 0) return prev;
            return {
              ...prev,
              window: { start: prevBounds.start, end: null },
              hydrated: true,
            };
          });
        });
      }
      return false;
    }
    const tail = createTailWindow(total);
    flushSync(() => {
      setWindowState((prev) => ({
        ...prev,
        window: tail,
        jumpRevision: prev.jumpRevision + 1,
        hydrated: true,
      }));
    });
    return true;
  }, [clearRevealPin]);
  useImperativeHandle(
    scrollRestoreRef,
    () => {
      const findAnchorElement = (anchorMessageId: string): HTMLElement | null => {
        const selector = `[data-chat-message="${escapeCssAttrValue(anchorMessageId)}"]`;
        return (
          list.current?.querySelector<HTMLElement>(selector) ??
          list.current?.parentElement?.querySelector<HTMLElement>(selector) ??
          null
        );
      };

      return {
        restorePosition(target) {
          const viewport = host();
          if (!viewport || viewport.clientHeight <= 0) {
            return {
              anchorAligned: false,
              hasAnchorInRows: false,
              needsRenderPass: false,
            };
          }
          clearRevealPin();
          revealingScrollRef.current = true;
          try {
            const anchorId = target.anchorMessageId;
            const anchorOffset = target.anchorOffset ?? 0;
            let visibleIndex = -1;
            if (anchorId) {
              const msgIdx = messagesRef.current.findIndex((m) => m.id === anchorId);
              if (msgIdx >= 0) {
                visibleIndex = findRowIndex(msgIdx, committedRowsRef.current);
              } else {
                const attachmentIdx = layoutRef.current.indices.get(anchorId);
                if (attachmentIdx !== undefined) {
                  visibleIndex = findRowIndex(attachmentIdx, committedRowsRef.current);
                }
              }
              let mounted = findAnchorElement(anchorId);
              let mountedWindowChanged = false;
              if (!mounted && visibleIndex >= 0) {
                mountedWindowChanged = ensureRowMounted(visibleIndex);
                mounted = findAnchorElement(anchorId);
              }
              if (mounted) {
                const drift =
                  mounted.getBoundingClientRect().top -
                  viewport.getBoundingClientRect().top -
                  anchorOffset;
                if (Math.abs(drift) > 0.5) {
                  writeClampedScrollTop(viewport, viewport.scrollTop + drift);
                }
                return {
                  anchorAligned: true,
                  hasAnchorInRows: true,
                  needsRenderPass: mountedWindowChanged,
                };
              }
              if (visibleIndex >= 0) {
                return {
                  anchorAligned: false,
                  hasAnchorInRows: true,
                  needsRenderPass: true,
                };
              }
            }
            writeClampedScrollTop(viewport, target.scrollTop);
            return {
              anchorAligned: false,
              hasAnchorInRows: false,
              needsRenderPass: false,
            };
          } finally {
            revealingScrollRef.current = false;
            anchorHandleRef.current?.refreshAnchor();
          }
        },
        alignMountedAnchor(anchorMessageId, anchorOffset) {
          const viewport = host();
          if (!viewport || viewport.clientHeight <= 0) return false;
          const mounted = findAnchorElement(anchorMessageId);
          if (!mounted) return false;
          const drift =
            mounted.getBoundingClientRect().top -
            viewport.getBoundingClientRect().top -
            anchorOffset;
          if (Math.abs(drift) > 0.5) {
            revealingScrollRef.current = true;
            try {
              writeClampedScrollTop(viewport, viewport.scrollTop + drift);
            } finally {
              revealingScrollRef.current = false;
              anchorHandleRef.current?.refreshAnchor();
            }
          }
          return true;
        },
        hasEarlierRows() {
          return windowBoundsRef.current.earlierCount > 0;
        },
        hasLaterRows() {
          return windowBoundsRef.current.laterCount > 0;
        },
        clearRevealPin() {
          clearRevealPin("release");
        },
        snapToLiveTail() {
          return snapWindowToLiveTail();
        },
        getLatestUserMessageElement() {
          const currentRows = committedRowsRef.current;
          const currentMessages = messagesRef.current;
          const container = list.current;
          if (!container || currentRows.length === 0) return null;
          for (let i = currentRows.length - 1; i >= 0; i -= 1) {
            const row = currentRows[i]!;
            if (row.kind !== "message") continue;
            const msg = currentMessages[row.index];
            if (!msg || msg.role !== "user" || isSystemNoticeMessage(msg)) continue;
            return (
              container.querySelector<HTMLElement>(
                `:scope > [data-row-key="${escapeCssAttrValue(row.key)}"]`,
              ) ?? null
            );
          }
          return null;
        },
        refreshScrollAnchor() {
          anchorHandleRef.current?.refreshAnchor();
        },
        onUserDownwardScroll,
        acknowledgeLoadedUnreads,
        markAllRepliesRead,
      };
    },
    [
      acknowledgeLoadedUnreads, clearRevealPin, ensureRowMounted,
      findRowIndex, markAllRepliesRead, onUserDownwardScroll, snapWindowToLiveTail,
    ],
  );
  useImperativeHandle(
    attachmentNavigationRef,
    () => {
      const find = (id: string) => {
        const value = escapeCssAttrValue(id);
        return (
          list.current?.parentElement?.querySelector<HTMLElement>(
            `[data-chat-attachment="${value}"], [data-agent-interaction-id="${value}"]`,
          ) ?? null
        );
      };
      const isTailAttachment = (index: number) => index >= messagesRef.current.length;
      return {
        has(id) {
          if (find(id)) return true;
          const index = layoutRef.current.indices.get(id);
          return (
            index !== undefined &&
            (isTailAttachment(index) || findRowIndex(index, committedRowsRef.current) >= 0)
          );
        },
        async reveal(id, signal, locate, options) {
          const waitForExpanded = id.startsWith("channel-reply:");
          const animate = options?.behavior !== "instant";
          const alignment: RevealAlignmentOptions | undefined =
            options?.align || options?.topOffset !== undefined || options?.bottomClearance !== undefined
              ? { align: options?.align, topOffset: options?.topOffset, bottomClearance: options?.bottomClearance }
              : undefined;
          const isReady = (el: HTMLElement) => !waitForExpanded || !isReplyStillCollapsed(el);
          const nextFrame = () => new Promise<void>((res) => requestAnimationFrame(() => res()));
          const resolveTarget = (): HTMLElement | Range | null => {
            const el = find(id);
            if (!el || !locate) return el;
            return locate(el.querySelector<HTMLElement>(".chat-row") ?? el) ?? el;
          };
          const land = async (jumped: boolean, windowChanged: boolean): Promise<HTMLElement | null> => {
            const viewport = host();
            let scrollMode: "none" | "smooth" | "instant" = jumped ? "instant" : "none";
            let installedPin = false;
            if (viewport) {
              const outcome = await glideToRevealedTarget(viewport, resolveTarget, signal, {
                alreadyMounted: !jumped,
                windowChanged,
                animate,
                align: options?.align,
                topOffset: options?.topOffset,
                bottomClearance: options?.bottomClearance,
              });
              if (outcome === "cancelled" || !shouldCommitRevealedLanding({ aborted: signal.aborted, outcome })) {
                if (signal.aborted && !isProgrammaticRevealActive(viewport)) {
                  recheckUnreadVisibilityRef.current();
                }
                return null;
              }
              if (outcome !== "none") scrollMode = outcome;
              const landedTarget = resolveTarget();
              if (landedTarget && scrollMode !== "none") {
                installedPin = pinRevealedElement(viewport, landedTarget);
              }
            } else {
              find(id)?.scrollIntoView({ block: "center" });
              scrollMode = "instant";
            }
            const el = find(id);
            if (el && !options?.skipHighlight) {
              flashRevealHighlight(el.querySelector<HTMLElement>(".chat-row") ?? el, {
                viewport,
                waitForPaint: scrollMode === "instant",
              });
            }
            if (!installedPin) recheckUnreadVisibilityRef.current();
            return el;
          };
          const endProgrammaticReveal = beginProgrammaticReveal(host());
          try {
            const existing = find(id);
            if (waitForExpanded && (!existing || !isReady(existing))) await nextFrame();
            let expandWaited = 0;
            let attemptedJump = false;
            let jumped = false;
            let windowChanged = false;
            for (let i = 0; i < 20; i += 1) {
              if (signal.aborted) return null;
              const viewport = host();
              let el = find(id);
              if (el && (!viewport || viewport.clientHeight > 0)) {
                if (isReady(el) || expandWaited >= 8) return await land(jumped, windowChanged);
                expandWaited += 1;
                await nextFrame();
                continue;
              }
              const index = layoutRef.current.indices.get(id);
              if (index !== undefined && (!attemptedJump || i % 3 === 0)) {
                if (isTailAttachment(index)) {
                  attemptedJump = true;
                  if (windowBoundsRef.current.laterCount > 0 && snapWindowToLiveTail()) {
                    windowChanged = true;
                    jumped = true;
                  }
                } else {
                  const visibleIndex = findRowIndex(index, committedRowsRef.current);
                  if (visibleIndex >= 0 && viewport) {
                    attemptedJump = true;
                    const selector = `[data-chat-attachment="${escapeCssAttrValue(id)}"]`;
                    if (
                      jumpToRowBeforePaint(viewport, visibleIndex, selector, alignment, locate, {
                        alignImmediately: !animate,
                      })
                    ) {
                      windowChanged = true;
                      jumped = true;
                    }
                  }
                }
                el = find(id);
                if (el && isReady(el)) return await land(jumped, windowChanged);
              }
              await nextFrame();
            }
            return null;
          } finally {
            endProgrammaticReveal();
          }
        },
      };
    },
    [
      beginProgrammaticReveal,
      findRowIndex,
      glideToRevealedTarget,
      jumpToRowBeforePaint,
      pinRevealedElement,
      flashRevealHighlight,
      snapWindowToLiveTail,
    ],
  );
}
