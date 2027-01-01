// Parts of this file are adapted from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.):
// apps/web/src/components/chat/TimelineMinimap.tsx and MessagesTimeline.logic.ts. See NOTICE.

import "./timelineMinimap.css";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Avatar } from "@dokod/ui-system/components/avatar";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { TaskIcon, UserLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { playUiSound } from "@dokod/ui-system/sound";
import { proxy, useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { AgentAvatar } from "../../../shared/chat/ChatLayout";
import {
  isSplitTransitionActive,
  subscribeSplitTransitionEnd,
} from "../../../shared/splitTransition";
import { extractInlineChoices } from "../../../shared/chat/inlineChoices";
import { formatCompactMessageTimestamp } from "../../../shared/chat/messageTimestamp";
import { TRANSCRIPT_TAIL_WINDOW_ROWS } from "../../../shared/chat/transcriptWindow";
import type {
  ConversationMessage,
  HistoricalAttachment,
  HistoricalAttachmentService,
} from "../contract";
import type { PublishedReply } from "../domain/publishedReplies";
import { messageDisplayText, promptDisplayText } from "../domain/replies";
import type { ConversationTaskTrace } from "../domain/taskContext";
import {
  TIMELINE_MINIMAP_CLOSE_DELAY_MS,
  TIMELINE_MINIMAP_HIT_STRIP_LEFT,
  TIMELINE_MINIMAP_HIT_STRIP_MAX_WIDTH,
  TIMELINE_MINIMAP_HOVER_ZONE_MAX_WIDTH,
  TIMELINE_MINIMAP_HOVER_ZONE_MIN_HEIGHT,
  TIMELINE_MINIMAP_HOVER_ZONE_VERTICAL_PADDING,
  TIMELINE_MINIMAP_OPEN_DELAY_MS,
  TIMELINE_MINIMAP_PERSISTENT_GUTTER,
  TIMELINE_MINIMAP_SWITCH_INTENT_DELAY_MS,
  clampTimelinePreviewTop,
  createTimelineMinimapHoverOpenController,
  formatTimelineMinimapPreviewText,
  hasEnoughTimelineTurns,
  hasTimelineOverflow,
  resolveTimelineMinimapHitStrip,
  resolveTimelineMinimapHoverZone,
  resolveTimelineMinimapPreviewFooterState,
  resolveTimelineMinimapPreviewMediaPlan,
  resolveTimelineMinimapRowAvatars,
  resolveTimelinePreviewBridge,
  shouldDeferTimelineMinimapTickSwitch,
  type TimelineMinimapHoverOpenController,
  type TimelinePointerPoint,
} from "../domain/timelineMinimapHover";
import {
  buildTimelineMinimapCausalIndex,
  classifyMinimapMutationRecords,
  deriveTimelineMinimapStructure,
  extractTimelineMinimapPreviewImages,
  extractTimelineMinimapTickMeta,
  resolveTimelineMinimapRunAssistantText,
  scanVisibleTranscriptRowRange,
  stabilizeMessageIndexMap,
  stabilizeTimelineMinimapStructure,
  type TimelineMinimapCausalContext,
  type TimelineMinimapCausalIndex,
  type TimelineMinimapImageSource,
  type TimelineMinimapStructureItem,
  type TimelineMinimapTickMeta,
  type TimelineMinimapTickSemantic,
} from "../domain/timelineMinimapRange";

export interface TimelineMinimapUserProfile {
  readonly name?: string | null;
  readonly avatarUrl?: string | null;
}

const MINIMAP_AGENT_KEY_ALIASES: Readonly<Record<string, string>> = {
  claude: "claude-code",
  agy: "antigravity",
};

function canonicalMinimapAgentKey(agentKey: string): string {
  const normalized = agentKey.trim().toLowerCase().replace(/[_\s]+/g, "-");
  return MINIMAP_AGENT_KEY_ALIASES[normalized] ?? normalized;
}

const EMPTY_TICK_META_MAP: ReadonlyMap<number, TimelineMinimapTickMeta> = new Map();
const EMPTY_ATTACHMENT_STORE = proxy<{
  items: Record<string, HistoricalAttachment>;
  localPreviews: Record<string, string>;
}>({
  items: {},
  localPreviews: {},
});

export const TIMELINE_MINIMAP_MAX_VISIBLE_TICKS = 25;
export const TIMELINE_MINIMAP_TARGET_OFFSET = 24;

const TIMELINE_MINIMAP_ITEM_SPACING = 8;
const TIMELINE_MINIMAP_MIN_MARK_SPACING = 5;
const TIMELINE_MINIMAP_MAX_HEIGHT_CSS = "max(3.5rem, calc(100% - 7.5rem))";
const TIMELINE_MINIMAP_HOVER_ZONE_MAX_HEIGHT_CSS = "max(3.5rem, calc(100% - 4rem))";
const TIMELINE_MINIMAP_NAVIGATION_REACH = 14;
const PREVIEW_CHAR_LIMIT = 1_500;

interface TimelineMinimapPreview {
  readonly id: string;
  readonly msgIndex: number;
  readonly userText: string | null;
  readonly assistantText: string | null;
  readonly meta: TimelineMinimapTickMeta;
  readonly imageSources: readonly TimelineMinimapImageSource[];
}

const SEMANTIC_PRIORITY: Record<TimelineMinimapTickSemantic, number> = {
  normal: 0,
  media: 1,
};

interface TimelineMinimapWindowEntry {
  readonly item: TimelineMinimapStructureItem;
  readonly itemIndex: number;
}

type TimelineMinimapActiveTarget =
  | { readonly source: "pointer"; readonly windowIndex: number }
  | { readonly source: "keyboard"; readonly itemIndex: number; readonly windowStart: number };

function sliceWithoutSplittingSurrogate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const code = text.charCodeAt(limit - 1);
  const safeLimit = code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit;
  return text.slice(0, safeLimit);
}

function markdownPlainPreview(raw: string | null, isAssistant = false): string | null {
  if (!raw) return null;
  let text = sliceWithoutSplittingSurrogate(raw, PREVIEW_CHAR_LIMIT);
  if (isAssistant) {
    text = extractInlineChoices(text).body;
  }
  text = promptDisplayText(text);
  if (!text) return null;
  return formatTimelineMinimapPreviewText(text, { isAssistant });
}

function resolveTimelineMinimapPreview(
  messages: readonly ConversationMessage[],
  item: TimelineMinimapStructureItem | null,
  threadId: string,
  causal?: TimelineMinimapCausalContext,
  causalIndex?: TimelineMinimapCausalIndex,
): TimelineMinimapPreview | null {
  if (!item) return null;
  const userMessage = messages[item.msgIndex];
  const userRaw = userMessage && userMessage.id === item.id ? messageDisplayText(userMessage) : "";
  const assistantRaw = resolveTimelineMinimapRunAssistantText(
    messages,
    item.msgIndex,
    threadId,
    causal,
    causalIndex,
  );
  const meta = extractTimelineMinimapTickMeta(
    messages,
    item.msgIndex,
    threadId,
    causal,
    causalIndex,
  );
  const imageSources = extractTimelineMinimapPreviewImages(
    messages,
    item.msgIndex,
    threadId,
    causal,
    causalIndex,
  );
  return {
    id: item.id,
    msgIndex: item.msgIndex,
    userText: markdownPlainPreview(userRaw, false),
    assistantText: markdownPlainPreview(assistantRaw, true),
    meta,
    imageSources,
  };
}

function resolveTimelineMinimapHeightStyle(itemCount: number): string {
  const naturalHeight = Math.max(1, (itemCount - 1) * TIMELINE_MINIMAP_ITEM_SPACING);
  return `min(${naturalHeight}px, ${TIMELINE_MINIMAP_MAX_HEIGHT_CSS})`;
}

function resolveTimelineMinimapHoverZoneHeightStyle(itemCount: number): string {
  const naturalRailHeight = Math.max(1, (itemCount - 1) * TIMELINE_MINIMAP_ITEM_SPACING);
  const paddedHeight = Math.max(
    TIMELINE_MINIMAP_HOVER_ZONE_MIN_HEIGHT,
    naturalRailHeight + TIMELINE_MINIMAP_HOVER_ZONE_VERTICAL_PADDING * 2,
  );
  return `min(${paddedHeight}px, ${TIMELINE_MINIMAP_HOVER_ZONE_MAX_HEIGHT_CSS})`;
}

function resolveTimelineMinimapTopPercent(index: number, itemCount: number): number {
  if (itemCount <= 1) return 0;
  return (Math.max(0, Math.min(index, itemCount - 1)) / (itemCount - 1)) * 100;
}

function resolveTimelineMinimapMarkCount(itemCount: number, railHeight: number): number {
  if (railHeight <= 0) return itemCount;
  const capacity = Math.floor(railHeight / TIMELINE_MINIMAP_MIN_MARK_SPACING) + 1;
  return Math.min(itemCount, Math.max(2, capacity));
}

function resolveTimelineMinimapMarkIndex(
  itemIndex: number,
  itemCount: number,
  markCount: number,
): number {
  if (markCount >= itemCount || itemCount <= 1) return itemIndex;
  return Math.round((itemIndex / (itemCount - 1)) * (markCount - 1));
}

function resolveTimelineMinimapIndexFromPointer(input: {
  readonly itemCount: number;
  readonly railTop: number;
  readonly railHeight: number;
  readonly pointerY: number;
}): number | null {
  if (input.itemCount <= 0 || input.railHeight <= 0) return null;
  if (input.itemCount === 1) return 0;
  const progress = Math.max(0, Math.min(1, (input.pointerY - input.railTop) / input.railHeight));
  return Math.max(0, Math.min(input.itemCount - 1, Math.round(progress * (input.itemCount - 1))));
}

function isTimelineMinimapRunVisible(
  runStartIndex: number,
  nextRunStartIndex: number | undefined,
  visibleStart: number | null,
  visibleEnd: number | null,
): boolean {
  return (
    visibleStart !== null &&
    visibleEnd !== null &&
    runStartIndex <= visibleEnd &&
    (nextRunStartIndex === undefined || nextRunStartIndex > visibleStart)
  );
}

function resolveTimelineMinimapCurrentIndex(input: {
  readonly visibleStart: number | null;
  readonly visibleEnd: number | null;
  readonly msgIndices: readonly number[];
}): number | null {
  if (input.visibleStart === null || input.visibleEnd === null) return null;
  let precedingIndex: number | null = null;
  for (let index = 0; index < input.msgIndices.length; index += 1) {
    const msgIndex = input.msgIndices[index]!;
    if (msgIndex >= input.visibleStart) {
      return msgIndex <= input.visibleEnd ? index : precedingIndex;
    }
    precedingIndex = index;
  }
  return precedingIndex;
}

export function resolveTimelineMinimapWindowStart(input: {
  readonly itemCount: number;
  readonly maxVisibleItems?: number;
  readonly visibleFirstIndex: number | null;
  readonly visibleLastIndex: number | null;
  readonly currentIndex: number | null;
  readonly atStart?: boolean;
  readonly atEnd?: boolean;
}): number {
  const maxVisible = Math.max(1, input.maxVisibleItems ?? TIMELINE_MINIMAP_MAX_VISIBLE_TICKS);
  if (input.itemCount <= maxVisible) return 0;
  const maxStart = input.itemCount - maxVisible;
  if (input.atStart && !input.atEnd) return 0;
  if (input.atEnd) return maxStart;

  const clampedFirst =
    input.visibleFirstIndex !== null
      ? Math.max(0, Math.min(input.itemCount - 1, input.visibleFirstIndex))
      : null;
  const clampedLast =
    input.visibleLastIndex !== null
      ? Math.max(0, Math.min(input.itemCount - 1, input.visibleLastIndex))
      : null;

  let anchor: number | null = null;
  if (clampedFirst !== null && clampedLast !== null) {
    anchor = (clampedFirst + clampedLast) / 2;
  } else if (input.currentIndex !== null) {
    anchor = Math.max(0, Math.min(input.itemCount - 1, input.currentIndex));
  }
  if (anchor === null) return maxStart;

  const progress = input.itemCount <= 1 ? 0 : anchor / (input.itemCount - 1);
  const proportionalStart = Math.round(progress * maxStart);

  if (clampedFirst !== null && clampedLast !== null) {
    const minStartForLast = Math.max(0, clampedLast - maxVisible + 1);
    const maxStartForFirst = Math.min(maxStart, clampedFirst);
    if (minStartForLast <= maxStartForFirst) {
      return Math.max(minStartForLast, Math.min(maxStartForFirst, proportionalStart));
    }
  }

  const minAllowed = Math.max(0, Math.floor(anchor) - maxVisible + 1);
  const maxAllowed = Math.min(maxStart, Math.ceil(anchor));
  return Math.max(minAllowed, Math.min(maxAllowed, proportionalStart));
}

export function clampTimelineMinimapWindowStartToItem(input: {
  readonly windowStart: number;
  readonly windowSize: number;
  readonly itemCount: number;
  readonly itemIndex: number;
}): number {
  if (input.itemCount <= input.windowSize) return 0;
  const maxStart = input.itemCount - input.windowSize;
  const clampedItem = Math.max(0, Math.min(input.itemCount - 1, input.itemIndex));
  const base = Math.max(0, Math.min(maxStart, input.windowStart));
  if (clampedItem < base) return clampedItem;
  if (clampedItem >= base + input.windowSize) {
    return Math.min(maxStart, clampedItem - input.windowSize + 1);
  }
  return base;
}

// A release outside the window can skip `mouseup`, so the next button-free
// `mousemove` also counts.
function onMouseButtonsReleased(onRelease: () => void): () => void {
  const check = (event: globalThis.MouseEvent) => {
    if (event.buttons !== 0) return;
    stop();
    onRelease();
  };
  const stop = () => {
    window.removeEventListener("mouseup", check);
    window.removeEventListener("mousemove", check);
  };
  window.addEventListener("mouseup", check);
  window.addEventListener("mousemove", check);
  return stop;
}

function normalizeWheelDelta(event: WheelEvent, viewport: HTMLElement): { dx: number; dy: number } {
  const scale =
    event.deltaMode === 1
      ? 16
      : event.deltaMode === 2
        ? Math.max(1, viewport.clientHeight)
        : 1;
  return { dx: event.deltaX * scale, dy: event.deltaY * scale };
}

/** A transcript opens with its last rows only; the ones about to fill in above count at the average height. */
function readTimelineOverflow(viewport: HTMLElement): boolean {
  if (hasTimelineOverflow(viewport)) return true;
  const firstRow = viewport.querySelector<HTMLElement>("[data-row-key]");
  const list = firstRow?.parentElement;
  const column = viewport.querySelector<HTMLElement>(":scope > .chat-column");
  if (!firstRow || !list || !column) return false;
  const mounted = list.childElementCount;
  const pending = Math.min(Number(firstRow.dataset.index) || 0, TRANSCRIPT_TAIL_WINDOW_ROWS - mounted);
  if (pending <= 0) return false;
  return hasTimelineOverflow({
    clientHeight: viewport.clientHeight,
    scrollHeight: column.offsetHeight + (list.offsetHeight / mounted) * pending,
  });
}

export const ThreadTimelineMinimap = memo(function ThreadTimelineMinimap({
  threadId,
  messages,
  viewportRef,
  onSelectMessage,
  onWheelAway,
  unreadMessageIds,
  taskTrace,
  taskAgentKeysById,
  onOpenTask,
  channelReplies,
  historicalAttachments,
  userProfile,
  assistantLabel,
  assistantAvatar,
  assistantAvatarUrl,
  agentKey,
}: {
  readonly threadId: string;
  readonly messages: readonly ConversationMessage[];
  readonly viewportRef: RefObject<HTMLElement | null>;
  readonly onSelectMessage: (messageId: string) => void;
  readonly onWheelAway?: () => void;
  readonly unreadMessageIds?: ReadonlySet<string>;
  readonly taskTrace?: Pick<ConversationTaskTrace, "byMessageId" | "taskIdsByMessageId">;
  readonly taskAgentKeysById?: ReadonlyMap<string, string>;
  readonly onOpenTask?: (threadId: string) => void;
  readonly channelReplies?: readonly PublishedReply[];
  readonly historicalAttachments?: HistoricalAttachmentService;
  readonly userProfile?: TimelineMinimapUserProfile | null;
  readonly assistantLabel?: string;
  readonly assistantAvatar?: ReactNode;
  readonly assistantAvatarUrl?: string | null;
  readonly agentKey?: string | null;
}) {
  const { t } = useDokodI18n();
  const causalContext = useMemo<TimelineMinimapCausalContext>(
    () => ({
      taskTrace,
      channelReplies,
      unreadMessageIds,
    }),
    [channelReplies, taskTrace, unreadMessageIds],
  );
  const prevStructureRef = useRef<readonly TimelineMinimapStructureItem[]>([]);
  const items = useMemo(() => {
    const next = stabilizeTimelineMinimapStructure(
      prevStructureRef.current,
      deriveTimelineMinimapStructure(messages, threadId),
    );
    prevStructureRef.current = next;
    return next;
  }, [messages, threadId]);
  const prevMessageIndexByIdRef = useRef<ReadonlyMap<string, number>>(new Map());
  const messageIndexById = useMemo(() => {
    const next = stabilizeMessageIndexMap(prevMessageIndexByIdRef.current, messages);
    prevMessageIndexByIdRef.current = next;
    return next;
  }, [messages]);
  const msgIndices = useMemo(() => items.map((item) => item.msgIndex), [items]);

  const [hasPersistentGutter, setHasPersistentGutter] = useState(true);
  const [hitStrip, setHitStrip] = useState<{ readonly left: number; readonly width: number }>({
    left: TIMELINE_MINIMAP_HIT_STRIP_LEFT,
    width: TIMELINE_MINIMAP_HIT_STRIP_MAX_WIDTH,
  });
  const [hoverZone, setHoverZone] = useState<{ readonly left: number; readonly width: number }>(() =>
    resolveTimelineMinimapHoverZone(TIMELINE_MINIMAP_HOVER_ZONE_MAX_WIDTH),
  );
  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  const [atEnd, setAtEnd] = useState(false);
  const [scrollWindowStart, setScrollWindowStart] = useState<number | null>(null);
  const [activeTarget, setActiveTarget] = useState<TimelineMinimapActiveTarget | null>(null);
  const [railHeight, setRailHeight] = useState(0);
  const [passThrough, setPassThrough] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [clampedPreviewTop, setClampedPreviewTop] = useState<number | null>(null);

  const outerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const hitRef = useRef<HTMLButtonElement | null>(null);
  const previewAnchorRef = useRef<HTMLDivElement | null>(null);
  const previewCardRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const switchTimerRef = useRef<number | null>(null);
  const isPreviewOpenRef = useRef(false);
  isPreviewOpenRef.current = activeTarget !== null;
  const hoverOpenControllerRef = useRef<TimelineMinimapHoverOpenController | null>(null);
  if (hoverOpenControllerRef.current === null) {
    hoverOpenControllerRef.current = createTimelineMinimapHoverOpenController({
      openDelayMs: TIMELINE_MINIMAP_OPEN_DELAY_MS,
      onOpen: (windowIndex) => {
        isPreviewOpenRef.current = true;
        setActiveTarget((prev) =>
          prev?.source === "pointer" && prev.windowIndex === windowIndex
            ? prev
            : { source: "pointer", windowIndex },
        );
      },
    });
  }
  const lastRailPointerRef = useRef<TimelinePointerPoint | null>(null);
  const isHoveringPreviewRef = useRef(false);
  const pressedOnStripRef = useRef(false);
  const dragReleaseStopRef = useRef<(() => void) | null>(null);
  const passThroughReleaseStopRef = useRef<(() => void) | null>(null);
  const stripNodesRef = useRef<Array<HTMLSpanElement | null>>([]);
  const marksRef = useRef<readonly (readonly TimelineMinimapWindowEntry[])[]>([]);
  const syncRef = useRef<() => void>(() => {});
  const onWheelAwayRef = useRef(onWheelAway);
  onWheelAwayRef.current = onWheelAway;

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const msgIndicesRef = useRef(msgIndices);
  msgIndicesRef.current = msgIndices;
  const messageIndexByIdRef = useRef(messageIndexById);
  messageIndexByIdRef.current = messageIndexById;

  const cancelOpenTimer = useCallback(() => {
    hoverOpenControllerRef.current?.cancel();
  }, []);

  const cancelCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const cancelSwitchTimer = useCallback(() => {
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
  }, []);

  const dismissPreview = useCallback(() => {
    cancelOpenTimer();
    cancelCloseTimer();
    cancelSwitchTimer();
    lastRailPointerRef.current = null;
    isHoveringPreviewRef.current = false;
    isPreviewOpenRef.current = false;
    setActiveTarget(null);
  }, [cancelCloseTimer, cancelOpenTimer, cancelSwitchTimer]);

  const scheduleClosePreview = useCallback(() => {
    cancelOpenTimer();
    cancelCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (!isHoveringPreviewRef.current) {
        cancelSwitchTimer();
        lastRailPointerRef.current = null;
        isPreviewOpenRef.current = false;
        setActiveTarget(null);
      }
    }, TIMELINE_MINIMAP_CLOSE_DELAY_MS);
  }, [cancelCloseTimer, cancelOpenTimer, cancelSwitchTimer]);

  useEffect(() => {
    dismissPreview();
    setScrollWindowStart(null);
    dragReleaseStopRef.current?.();
    dragReleaseStopRef.current = null;
    passThroughReleaseStopRef.current?.();
    passThroughReleaseStopRef.current = null;
    pressedOnStripRef.current = false;
    setIsDragging(false);
    setPassThrough(false);
  }, [dismissPreview, threadId]);

  useEffect(() => {
    if (passThrough) {
      dismissPreview();
    }
  }, [dismissPreview, passThrough]);

  useEffect(() => {
    return () => {
      cancelOpenTimer();
      cancelCloseTimer();
      cancelSwitchTimer();
      dragReleaseStopRef.current?.();
      dragReleaseStopRef.current = null;
      passThroughReleaseStopRef.current?.();
      passThroughReleaseStopRef.current = null;
    };
  }, [cancelCloseTimer, cancelOpenTimer, cancelSwitchTimer]);

  const enoughTurns = hasEnoughTimelineTurns(items.length);
  const [overflowing, setOverflowing] = useState(false);
  const [viewportMounted, setViewportMounted] = useState(false);
  // The rail narrows the column beside it, so whether it shows is settled before the first paint.
  useLayoutEffect(() => {
    if (!enoughTurns) return;
    const viewport = viewportRef.current;
    if (viewport) setOverflowing(readTimelineOverflow(viewport));
    // A viewport mounted in the same commit comes after the rail, so its ref is set one pass later.
    else setViewportMounted(true);
  }, [enoughTurns, threadId, viewportMounted, viewportRef]);
  const enabled = enoughTurns && overflowing;
  const windowSize = Math.min(items.length, TIMELINE_MINIMAP_MAX_VISIBLE_TICKS);

  useEffect(() => {
    if (!enabled) {
      dismissPreview();
    }
  }, [dismissPreview, enabled]);

  useLayoutEffect(() => {
    if (!enabled) return;
    const node = railRef.current;
    if (!node) return;
    if (typeof ResizeObserver !== "function") {
      setRailHeight(Math.round(node.getBoundingClientRect().height));
      return;
    }
    // The initial observation also reports the rail size without a synchronous layout.
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry.contentRect.height);
      setRailHeight((prev) => (prev === next ? prev : next));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, windowSize]);

  useEffect(() => {
    if (!enabled) return;
    const node = outerRef.current;
    if (!node) return;
    const handleWheel = (event: WheelEvent) => {
      const viewport = viewportRef.current;
      if (!viewport || event.ctrlKey) return;
      const { dx, dy } = normalizeWheelDelta(event, viewport);
      if (dx === 0 && dy === 0) return;
      event.preventDefault();
      if (dy < 0) onWheelAwayRef.current?.();
      viewport.scrollTop += dy;
      if (dx !== 0) viewport.scrollLeft += dx;
    };
    node.addEventListener("wheel", handleWheel, { passive: false });
    return () => node.removeEventListener("wheel", handleWheel);
  }, [enabled, viewportRef]);

  useEffect(() => {
    if (!enoughTurns) {
      setOverflowing(false);
      syncRef.current = () => {};
      return;
    }
    const viewport = viewportRef.current;
    if (!viewport) {
      syncRef.current = () => {};
      return;
    }

    let columnEl = viewport.querySelector<HTMLElement>(":scope > .chat-column");
    let dockEl = viewport.parentElement?.querySelector<HTMLElement>(":scope > .chat-dock") ?? null;
    let threadRootEl = viewport.querySelector<HTMLElement>("[data-aui-thread-root]");
    let cachedRows: NodeListOf<HTMLElement> | null = null;
    let rowsDirty = true;

    const getTranscriptRows = (): NodeListOf<HTMLElement> => {
      if (rowsDirty || !cachedRows) {
        cachedRows = viewport.querySelectorAll<HTMLElement>("[data-agent-transcript-row]");
        rowsDirty = false;
      }
      return cachedRows;
    };

    const sync = () => {
      // Phase 1: Batch ALL layout reads before any DOM writes to avoid forced synchronous reflow.
      const overflow = readTimelineOverflow(viewport);
      setOverflowing(overflow);
      if (!overflow) return;
      const viewportRect = viewport.getBoundingClientRect();
      if (viewportRect.width <= 0 || viewportRect.height <= 0) return;
      if (!columnEl?.isConnected) {
        columnEl = viewport.querySelector<HTMLElement>(":scope > .chat-column");
      }
      const sideGutter = columnEl
        ? Math.max(0, Math.floor(columnEl.getBoundingClientRect().left - viewportRect.left))
        : 0;
      if (!dockEl?.isConnected) {
        dockEl = viewport.parentElement?.querySelector<HTMLElement>(":scope > .chat-dock") ?? null;
      }
      const visibleTop = viewportRect.top;
      const visibleBottom = Math.max(
        visibleTop,
        Math.min(viewportRect.bottom, dockEl ? dockEl.getBoundingClientRect().top : viewportRect.bottom),
      );
      const currentTop = visibleTop + TIMELINE_MINIMAP_TARGET_OFFSET + 1;
      if (!threadRootEl?.isConnected) {
        threadRootEl = viewport.querySelector<HTMLElement>("[data-aui-messages-root]");
      }
      const hasEarlierWindow = threadRootEl?.dataset.windowHasEarlier === "true";
      const hasLaterWindow = threadRootEl?.dataset.windowHasLater === "true";
      const insertMotionActive = threadRootEl?.dataset.chatInsertMotionActive === "true";
      const nextAtStart = !hasEarlierWindow && viewport.scrollTop <= 2;
      const nextAtEnd =
        !hasLaterWindow &&
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 2;

      const indexById = messageIndexByIdRef.current;
      const rows = getTranscriptRows();
      const { visibleStart, visibleEnd, currentStart, currentEnd } =
        scanVisibleTranscriptRowRange({
          rowCount: rows.length,
          getMsgIndex: (rowIndex) => {
            const id = rows[rowIndex]?.getAttribute("data-agent-transcript-row");
            return id ? indexById.get(id) : undefined;
          },
          getRect: (rowIndex) => rows[rowIndex]!.getBoundingClientRect(),
          visibleTop,
          visibleBottom,
          currentTop,
          preferStart: nextAtStart,
          preferTail: nextAtEnd,
          forceFullScan: insertMotionActive,
        });

      // Phase 2: Apply DOM attribute writes and React state updates after all reads finish.
      const nextPersistent = sideGutter >= TIMELINE_MINIMAP_PERSISTENT_GUTTER;
      setHasPersistentGutter((prev) => (prev === nextPersistent ? prev : nextPersistent));
      const nextHit = resolveTimelineMinimapHitStrip(sideGutter);
      setHitStrip((prev) =>
        prev.left === nextHit.left && prev.width === nextHit.width ? prev : nextHit,
      );
      const nextHoverZone = resolveTimelineMinimapHoverZone(sideGutter);
      setHoverZone((prev) =>
        prev.left === nextHoverZone.left && prev.width === nextHoverZone.width
          ? prev
          : nextHoverZone,
      );

      const ordered = itemsRef.current;
      let visibleFirstItemIndex: number | null = null;
      let visibleLastItemIndex: number | null = null;
      for (let index = 0; index < ordered.length; index += 1) {
        const item = ordered[index]!;
        const inView = isTimelineMinimapRunVisible(
          item.msgIndex,
          ordered[index + 1]?.msgIndex,
          visibleStart,
          visibleEnd,
        );
        if (inView) {
          if (visibleFirstItemIndex === null) visibleFirstItemIndex = index;
          visibleLastItemIndex = index;
        }
      }

      const currentMarks = marksRef.current;
      const stripNodes = stripNodesRef.current;
      for (let markIndex = 0; markIndex < currentMarks.length; markIndex += 1) {
        const strip = stripNodes[markIndex];
        if (!strip) continue;
        let inView = false;
        const markEntries = currentMarks[markIndex]!;
        for (let entryIdx = 0; entryIdx < markEntries.length; entryIdx += 1) {
          const entry = markEntries[entryIdx]!;
          if (
            isTimelineMinimapRunVisible(
              entry.item.msgIndex,
              ordered[entry.itemIndex + 1]?.msgIndex,
              visibleStart,
              visibleEnd,
            )
          ) {
            inView = true;
            break;
          }
        }
        const nextValue = inView ? "true" : "false";
        if (strip.dataset.inView !== nextValue) {
          strip.dataset.inView = nextValue;
        }
      }

      const nextCurrent = resolveTimelineMinimapCurrentIndex({
        visibleStart: currentStart ?? visibleStart,
        visibleEnd: currentEnd ?? visibleEnd,
        msgIndices: msgIndicesRef.current,
      });
      const nextWindowStart = resolveTimelineMinimapWindowStart({
        itemCount: ordered.length,
        maxVisibleItems: TIMELINE_MINIMAP_MAX_VISIBLE_TICKS,
        visibleFirstIndex: visibleFirstItemIndex,
        visibleLastIndex: visibleLastItemIndex,
        currentIndex: nextCurrent,
        atStart: nextAtStart,
        atEnd: nextAtEnd,
      });
      setCurrentIndex((prev) => (prev === nextCurrent ? prev : nextCurrent));
      setAtEnd((prev) => (prev === nextAtEnd ? prev : nextAtEnd));
      setScrollWindowStart((prev) => (prev === nextWindowStart ? prev : nextWindowStart));
    };

    syncRef.current = sync;
    const MUTATION_THROTTLE_MS = 160;
    let frame: number | null = null;
    let throttleTimer: number | null = null;
    let lastSyncAt = 0;

    const runSync = () => {
      frame = null;
      lastSyncAt = performance.now();
      sync();
    };

    // Scroll and window resize stay responsive at 60fps via rAF, except during
    // programmatic locate glides where syncing once on landing avoids 60fps
    // full-transcript getBoundingClientRect sweeps.
    const scheduleImmediateSync = () => {
      if (viewport.dataset.chatProgrammaticGlide === "true") {
        return;
      }
      if (throttleTimer !== null) {
        window.clearTimeout(throttleTimer);
        throttleTimer = null;
      }
      if (frame !== null) return;
      frame = window.requestAnimationFrame(runSync);
    };

    // High-frequency streaming DOM/column height mutations coalesce instead of firing at 60Hz.
    const scheduleThrottledSync = () => {
      if (frame !== null || throttleTimer !== null) return;
      const throttleMs =
        viewport.dataset.followMode === "following" ? MUTATION_THROTTLE_MS * 2 : MUTATION_THROTTLE_MS;
      const elapsed = performance.now() - lastSyncAt;
      if (elapsed >= throttleMs) {
        frame = window.requestAnimationFrame(runSync);
        return;
      }
      throttleTimer = window.setTimeout(() => {
        throttleTimer = null;
        if (frame === null) {
          frame = window.requestAnimationFrame(runSync);
        }
      }, throttleMs - elapsed);
    };

    lastSyncAt = performance.now();
    let lastResizeAt = -Infinity;
    let pendingAfterSplit = false;
    if (isSplitTransitionActive()) {
      pendingAfterSplit = true;
    } else {
      scheduleImmediateSync();
    }

    const resizeObserver =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => {
            // Throttle resize syncs so 240ms sidebar width transitions never trigger
            // per-frame forced reflows and React state updates in the minimap.
            lastResizeAt = performance.now();
            if (isSplitTransitionActive()) {
              pendingAfterSplit = true;
              return;
            }
            scheduleThrottledSync();
          })
        : null;
    resizeObserver?.observe(viewport);
    if (columnEl) resizeObserver?.observe(columnEl);
    if (dockEl) resizeObserver?.observe(dockEl);
    const unsubscribeSplit = subscribeSplitTransitionEnd(() => {
      if (!pendingAfterSplit) return;
      pendingAfterSplit = false;
      scheduleThrottledSync();
    });

    const mutationObserver = new MutationObserver((records) => {
      const { insertMotionChanged, transcriptRowsChanged } =
        classifyMinimapMutationRecords(records);
      if (!insertMotionChanged && !transcriptRowsChanged) {
        return;
      }
      if (transcriptRowsChanged) {
        rowsDirty = true;
      }
      if (isSplitTransitionActive()) {
        pendingAfterSplit = true;
        return;
      }
      if (insertMotionChanged) {
        scheduleImmediateSync();
      } else {
        scheduleThrottledSync();
      }
    });
    mutationObserver.observe(viewport, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-chat-insert-motion-active"],
    });

    const handleViewportScroll = () => {
      if (isSplitTransitionActive()) {
        pendingAfterSplit = true;
        return;
      }
      // Programmatic scrollTop adjustments emitted during sidebar/drawer width
      // transitions must respect the resize throttle instead of forcing 60Hz scans.
      if (performance.now() - lastResizeAt < MUTATION_THROTTLE_MS) {
        scheduleThrottledSync();
        return;
      }
      scheduleImmediateSync();
    };
    viewport.addEventListener("scroll", handleViewportScroll, { passive: true });
    window.addEventListener("resize", scheduleThrottledSync, { passive: true });

    return () => {
      unsubscribeSplit();
      if (frame !== null) window.cancelAnimationFrame(frame);
      if (throttleTimer !== null) window.clearTimeout(throttleTimer);
      syncRef.current = () => {};
      viewport.removeEventListener("scroll", handleViewportScroll);
      window.removeEventListener("resize", scheduleThrottledSync);
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
    };
  }, [enoughTurns, threadId, viewportRef]);

  const maxWindowStart = Math.max(0, items.length - windowSize);
  const baseWindowStart =
    scrollWindowStart === null
      ? maxWindowStart
      : Math.max(0, Math.min(maxWindowStart, scrollWindowStart));
  const effectiveWindowStart =
    activeTarget?.source === "keyboard"
      ? clampTimelineMinimapWindowStartToItem({
          windowStart: activeTarget.windowStart,
          windowSize,
          itemCount: items.length,
          itemIndex: activeTarget.itemIndex,
        })
      : baseWindowStart;

  const visibleEntries = useMemo<readonly TimelineMinimapWindowEntry[]>(() => {
    const sliceEnd = Math.min(items.length, effectiveWindowStart + windowSize);
    const entries: TimelineMinimapWindowEntry[] = [];
    for (let itemIndex = effectiveWindowStart; itemIndex < sliceEnd; itemIndex += 1) {
      const item = items[itemIndex];
      if (item) entries.push({ item, itemIndex });
    }
    return entries;
  }, [effectiveWindowStart, items, windowSize]);

  const markCount = resolveTimelineMinimapMarkCount(visibleEntries.length, railHeight);
  const marks = useMemo(() => {
    const grouped: TimelineMinimapWindowEntry[][] = Array.from({ length: markCount }, () => []);
    for (let index = 0; index < visibleEntries.length; index += 1) {
      const entry = visibleEntries[index]!;
      grouped[resolveTimelineMinimapMarkIndex(index, visibleEntries.length, markCount)]?.push(entry);
    }
    return grouped;
  }, [visibleEntries, markCount]);
  marksRef.current = marks;

  useLayoutEffect(() => {
    if (enabled) syncRef.current();
  }, [enabled, marks]);

  const causalIndex = useMemo(
    () =>
      enabled
        ? buildTimelineMinimapCausalIndex(messages, threadId, { taskTrace, channelReplies })
        : undefined,
    [channelReplies, enabled, messages, taskTrace, threadId],
  );

  const visibleTickMetaByItemIndex = useMemo(() => {
    if (!enabled || visibleEntries.length === 0) return EMPTY_TICK_META_MAP;
    const map = new Map<number, TimelineMinimapTickMeta>();
    for (const entry of visibleEntries) {
      map.set(
        entry.itemIndex,
        extractTimelineMinimapTickMeta(
          messages,
          entry.item.msgIndex,
          threadId,
          causalContext,
          causalIndex,
        ),
      );
    }
    return map;
  }, [causalContext, causalIndex, enabled, messages, threadId, visibleEntries]);

  const resolvedActiveWindowIndex =
    !enabled || activeTarget === null || visibleEntries.length === 0
      ? null
      : activeTarget.source === "pointer"
        ? Math.max(0, Math.min(visibleEntries.length - 1, activeTarget.windowIndex))
        : Math.max(
            0,
            Math.min(visibleEntries.length - 1, activeTarget.itemIndex - effectiveWindowStart),
          );
  const resolvedActiveEntry =
    resolvedActiveWindowIndex === null ? null : (visibleEntries[resolvedActiveWindowIndex] ?? null);
  const resolvedActiveItemIndex = resolvedActiveEntry?.itemIndex ?? null;
  const activePreview = enabled
    ? resolveTimelineMinimapPreview(
        messages,
        resolvedActiveEntry?.item ?? null,
        threadId,
        causalContext,
        causalIndex,
      )
    : null;
  const activeTopPercent =
    resolvedActiveWindowIndex === null
      ? 0
      : resolveTimelineMinimapTopPercent(resolvedActiveWindowIndex, visibleEntries.length);

  useLayoutEffect(() => {
    if (!enabled || !activePreview) {
      setClampedPreviewTop((prev) => (prev === null ? prev : null));
      return;
    }
    const updatePosition = () => {
      const stage = stageRef.current;
      const rail = railRef.current;
      const card = previewCardRef.current;
      if (!stage || !rail || !card) return;
      const stageRect = stage.getBoundingClientRect();
      const railRect = rail.getBoundingClientRect();
      const cardHeight = card.getBoundingClientRect().height;
      if (stageRect.height <= 0 || railRect.height <= 0 || cardHeight <= 0) return;
      const nextTop = clampTimelinePreviewTop({
        railTop: railRect.top,
        railHeight: railRect.height,
        activeTopPercent,
        cardHeight,
        stageTop: stageRect.top,
        stageBottom: stageRect.bottom,
      });
      setClampedPreviewTop((prev) => (prev === nextTop ? prev : nextTop));
    };
    updatePosition();
    const cardNode = previewCardRef.current;
    if (!cardNode || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(updatePosition);
    observer.observe(cardNode);
    return () => observer.disconnect();
  }, [activePreview, activeTopPercent, enabled, railHeight]);

  if (!enabled) return null;

  const navigationInteractive =
    hitStrip.width >= TIMELINE_MINIMAP_NAVIGATION_REACH && !passThrough;
  const previewInteractive = hitStrip.width > 0 && !passThrough;
  const hoverZoneInteractive = hoverZone.width > 0 && !passThrough;
  const previewBridge = resolveTimelinePreviewBridge(hitStrip.width);

  const beginExternalDragPassThrough = (event: MouseEvent<HTMLElement>) => {
    if (event.buttons === 0 || pressedOnStripRef.current || passThrough) return;
    setPassThrough(true);
    passThroughReleaseStopRef.current?.();
    passThroughReleaseStopRef.current = onMouseButtonsReleased(() => {
      passThroughReleaseStopRef.current = null;
      setPassThrough(false);
    });
  };
  const resolvedCurrentIndex =
    currentIndex !== null && currentIndex >= 0 && currentIndex < items.length ? currentIndex : null;
  const previousItem =
    resolvedCurrentIndex === null ? null : (items[resolvedCurrentIndex - 1] ?? null);
  const nextItem =
    resolvedCurrentIndex === null || atEnd ? null : (items[resolvedCurrentIndex + 1] ?? null);
  const activeMarkIndex =
    resolvedActiveWindowIndex === null
      ? null
      : resolveTimelineMinimapMarkIndex(resolvedActiveWindowIndex, visibleEntries.length, markCount);
  const hasMoreAbove = effectiveWindowStart > 0;
  const hasMoreBelow = effectiveWindowStart + visibleEntries.length < items.length;

  const resolveWindowIndexFromPointer = (event: MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return resolveTimelineMinimapIndexFromPointer({
      itemCount: visibleEntries.length,
      railTop: rect.top,
      railHeight: rect.height,
      pointerY: event.clientY,
    });
  };

  const moveKeyboardActiveIndex = (delta: number) => {
    cancelOpenTimer();
    cancelCloseTimer();
    cancelSwitchTimer();
    isPreviewOpenRef.current = true;
    setActiveTarget((current) => {
      const rawBase =
        current === null
          ? (resolvedCurrentIndex ?? baseWindowStart)
          : current.source === "keyboard"
            ? current.itemIndex
            : effectiveWindowStart +
              Math.max(0, Math.min(visibleEntries.length - 1, current.windowIndex));
      const base = Math.max(0, Math.min(items.length - 1, rawBase));
      const nextItemIndex = Math.max(0, Math.min(items.length - 1, base + delta));
      const prevWindowStart = current?.source === "keyboard" ? current.windowStart : baseWindowStart;
      const nextWindowStart = clampTimelineMinimapWindowStartToItem({
        windowStart: prevWindowStart,
        windowSize,
        itemCount: items.length,
        itemIndex: nextItemIndex,
      });
      return {
        source: "keyboard",
        itemIndex: nextItemIndex,
        windowStart: nextWindowStart,
      };
    });
  };

  const fallbackUserLabel = t("agent.conversation.minimap.userMessage");
  const jumpAriaLabel = t("agent.conversation.minimap.jumpAria", {
    text: activePreview?.userText ?? fallbackUserLabel,
  });
  const resolvedUserLabel = userProfile?.name?.trim() || t("common.account.defaultName");
  const resolvedAssistantLabel = assistantLabel?.trim() || t("agent.conversation.assistantRole");
  const activeTaskThreadId = activePreview?.meta.taskThreadId;
  const activeTaskAgentKey = activeTaskThreadId
    ? taskAgentKeysById?.get(activeTaskThreadId)?.trim() || ""
    : "";
  const canOpenActiveTask = Boolean(activeTaskThreadId && onOpenTask);
  const hasHeaderMeta = Boolean(
    activePreview &&
      (activePreview.meta.createdAtMs > 0 ||
        activePreview.meta.taskTitle ||
        activePreview.meta.hasUnread),
  );
  const userAvatarNode =
    userProfile?.avatarUrl || userProfile?.name?.trim() ? (
      <Avatar
        label={resolvedUserLabel}
        src={userProfile?.avatarUrl || undefined}
        size={18}
        surfaceClassName="text-[9.5px]"
      />
    ) : (
      <UserLinedIcon size={17} className="text-[var(--text-secondary)]" aria-hidden />
    );
  const assistantIdentityAvatarNode = assistantAvatar ? (
    assistantAvatar
  ) : assistantAvatarUrl ? (
    <Avatar
      label={resolvedAssistantLabel}
      src={assistantAvatarUrl}
      size={18}
      surfaceClassName="text-[9.5px]"
    />
  ) : null;
  const rowAvatarPlan = resolveTimelineMinimapRowAvatars({
    taskAgentKey: activeTaskAgentKey,
    threadAgentKey: agentKey,
    hasAssistantAvatar: Boolean(assistantIdentityAvatarNode),
  });
  const taskRowAvatarNode =
    rowAvatarPlan.taskRowKind === "assistant" && assistantIdentityAvatarNode ? (
      assistantIdentityAvatarNode
    ) : (
      <span className="dokod-timeline-minimap-preview-task-fallback">
        <TaskIcon size={12} aria-hidden />
      </span>
    );
  const replyRowAvatarNode =
    rowAvatarPlan.replyRowKind === "agent" ? (
      <span
        className="dokod-timeline-minimap-preview-agent-avatar"
        data-agent={canonicalMinimapAgentKey(rowAvatarPlan.replyAgentKey)}
      >
        <AgentAvatar agentKey={rowAvatarPlan.replyAgentKey} label="" size={18} />
      </span>
    ) : rowAvatarPlan.replyRowKind === "assistant" && assistantIdentityAvatarNode ? (
      assistantIdentityAvatarNode
    ) : (
      <Avatar
        label={resolvedAssistantLabel}
        size={18}
        surfaceClassName="text-[9.5px]"
      />
    );

  return (
    <div
      ref={outerRef}
      className="dokod-timeline-minimap"
      data-persistent-gutter={hasPersistentGutter ? "true" : "false"}
      data-preview-open={activePreview ? "true" : "false"}
      data-dragging={isDragging ? "true" : "false"}
    >
      <div ref={stageRef} className="dokod-timeline-minimap-stage">
        <div
          aria-hidden="true"
          className="dokod-timeline-minimap-hotzone"
          data-interactive={hoverZoneInteractive ? "true" : "false"}
          onMouseMove={beginExternalDragPassThrough}
          style={{
            height: resolveTimelineMinimapHoverZoneHeightStyle(visibleEntries.length),
            left: hoverZone.left,
            width: hoverZone.width,
          }}
        />
        <div
          ref={railRef}
          className="dokod-timeline-minimap-rail"
          data-interactive={previewInteractive ? "true" : "false"}
          data-window-start={effectiveWindowStart}
          data-window-count={visibleEntries.length}
          data-total-items={items.length}
          onBlur={(event) => {
            const nextTarget = event.relatedTarget as Node | null;
            if (nextTarget && railRef.current?.contains(nextTarget)) return;
            if (!isHoveringPreviewRef.current) {
              dismissPreview();
            }
          }}
          onMouseDown={() => {
            if (pressedOnStripRef.current) return;
            pressedOnStripRef.current = true;
            setIsDragging(true);
            dragReleaseStopRef.current?.();
            dragReleaseStopRef.current = onMouseButtonsReleased(() => {
              dragReleaseStopRef.current = null;
              pressedOnStripRef.current = false;
              setIsDragging(false);
            });
          }}
          onMouseMove={beginExternalDragPassThrough}
          style={{
            height: resolveTimelineMinimapHeightStyle(visibleEntries.length),
            left: hitStrip.left,
            width: hitStrip.width,
          }}
        >
          <TimelineMinimapNavigationButton
            direction="previous"
            label={t("agent.conversation.minimap.previousRun")}
            disabled={previousItem === null}
            interactive={navigationInteractive}
            onClick={() => {
              if (previousItem) onSelectMessage(previousItem.id);
            }}
          />

          <button
            ref={hitRef}
            type="button"
            aria-label={jumpAriaLabel}
            className="dokod-timeline-minimap-hit"
            onFocus={() => {
              cancelOpenTimer();
              cancelCloseTimer();
              isPreviewOpenRef.current = true;
              setActiveTarget((current) => {
                if (current) return current;
                const itemIndex = Math.max(
                  0,
                  Math.min(items.length - 1, resolvedCurrentIndex ?? baseWindowStart),
                );
                return {
                  source: "keyboard",
                  itemIndex,
                  windowStart: clampTimelineMinimapWindowStartToItem({
                    windowStart: baseWindowStart,
                    windowSize,
                    itemCount: items.length,
                    itemIndex,
                  }),
                };
              });
            }}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={(event) => {
              if (event.buttons !== 0 && !pressedOnStripRef.current) return;
              cancelCloseTimer();
              const windowIdx = resolveWindowIndexFromPointer(event);
              if (windowIdx === null) return;
              lastRailPointerRef.current = { x: event.clientX, y: event.clientY };
              if (isPreviewOpenRef.current) {
                cancelSwitchTimer();
                hoverOpenControllerRef.current?.hover(windowIdx, true);
              } else {
                hoverOpenControllerRef.current?.hover(windowIdx, false);
              }
            }}
            onMouseLeave={(event) => {
              cancelOpenTimer();
              lastRailPointerRef.current = null;
              const nextTarget = event.relatedTarget as Node | null;
              if (nextTarget && previewAnchorRef.current?.contains(nextTarget)) {
                cancelSwitchTimer();
                return;
              }
              if (isPreviewOpenRef.current) {
                scheduleClosePreview();
              }
            }}
            onMouseMove={(event) => {
              if (event.buttons !== 0 && !pressedOnStripRef.current) return;
              cancelCloseTimer();
              const windowIdx = resolveWindowIndexFromPointer(event);
              const nextPoint: TimelinePointerPoint = { x: event.clientX, y: event.clientY };
              const prevPoint = lastRailPointerRef.current;
              lastRailPointerRef.current = nextPoint;
              if (windowIdx === null) {
                cancelOpenTimer();
                cancelSwitchTimer();
                isPreviewOpenRef.current = false;
                setActiveTarget(null);
                return;
              }
              if (!isPreviewOpenRef.current) {
                hoverOpenControllerRef.current?.hover(windowIdx, false);
                return;
              }
              const cardRect = previewCardRef.current?.getBoundingClientRect() ?? null;
              const shouldDefer = shouldDeferTimelineMinimapTickSwitch({
                prevPoint,
                nextPoint,
                previewRect: cardRect,
                activeWindowIndex: resolvedActiveWindowIndex,
                nextWindowIndex: windowIdx,
              });
              if (shouldDefer) {
                cancelSwitchTimer();
                switchTimerRef.current = window.setTimeout(() => {
                  switchTimerRef.current = null;
                  if (!isHoveringPreviewRef.current) {
                    isPreviewOpenRef.current = true;
                    setActiveTarget({ source: "pointer", windowIndex: windowIdx });
                  }
                }, TIMELINE_MINIMAP_SWITCH_INTENT_DELAY_MS);
                return;
              }
              cancelSwitchTimer();
              hoverOpenControllerRef.current?.hover(windowIdx, true);
            }}
            onClick={(event) => {
              cancelOpenTimer();
              cancelCloseTimer();
              cancelSwitchTimer();
              let selected: TimelineMinimapStructureItem | null = null;
              if (event.detail === 0) {
                const idx = resolvedActiveItemIndex ?? resolvedCurrentIndex;
                selected = idx === null ? null : (items[idx] ?? null);
              } else {
                const windowIdx = resolveWindowIndexFromPointer(event);
                selected = windowIdx === null ? null : (visibleEntries[windowIdx]?.item ?? null);
              }
              if (selected) {
                onSelectMessage(selected.id);
              }
              if (event.detail > 0) {
                event.currentTarget.blur();
              }
            }}
            onKeyDownCapture={(event) => {
              if (
                event.key !== "Escape" ||
                activePreview === null ||
                event.defaultPrevented ||
                isImeKeyboardEvent(event)
              ) {
                return;
              }
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
              event.preventDefault();
              event.stopPropagation();
              dismissPreview();
            }}
            onKeyDown={(event) => {
              if (isImeKeyboardEvent(event)) return;
              if (event.key === "ArrowDown") {
                event.preventDefault();
                moveKeyboardActiveIndex(1);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                moveKeyboardActiveIndex(-1);
              } else if (event.key === "Home") {
                event.preventDefault();
                cancelOpenTimer();
                cancelCloseTimer();
                cancelSwitchTimer();
                isPreviewOpenRef.current = true;
                setActiveTarget({ source: "keyboard", itemIndex: 0, windowStart: 0 });
              } else if (event.key === "End") {
                event.preventDefault();
                cancelOpenTimer();
                cancelCloseTimer();
                cancelSwitchTimer();
                isPreviewOpenRef.current = true;
                setActiveTarget({
                  source: "keyboard",
                  itemIndex: items.length - 1,
                  windowStart: maxWindowStart,
                });
              } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (activePreview) {
                  onSelectMessage(activePreview.id);
                }
              }
            }}
          >
            {marks.map((markEntries, index) => {
              const top = `${resolveTimelineMinimapTopPercent(index, markCount)}%`;
              const activeDistance =
                activeMarkIndex === null ? null : Math.abs(index - activeMarkIndex);
              const distanceAttr =
                activeDistance === 0
                  ? "0"
                  : activeDistance === 1
                    ? "1"
                    : activeDistance === 2
                      ? "2"
                      : "far";
              const isEdgeFade =
                (index === 0 && hasMoreAbove) || (index === markCount - 1 && hasMoreBelow);
              const firstEntry = markEntries[0];
              let semantic: TimelineMinimapTickSemantic = "normal";
              for (const entry of markEntries) {
                const entryMeta = visibleTickMetaByItemIndex.get(entry.itemIndex);
                if (
                  entryMeta &&
                  SEMANTIC_PRIORITY[entryMeta.semanticKind] > SEMANTIC_PRIORITY[semantic]
                ) {
                  semantic = entryMeta.semanticKind;
                }
              }
              return (
                <span
                  key={index}
                  aria-hidden="true"
                  className="dokod-timeline-minimap-strip"
                  data-distance={distanceAttr}
                  data-edge-fade={isEdgeFade ? "true" : "false"}
                  data-semantic={semantic !== "normal" ? semantic : undefined}
                  data-in-view="false"
                  data-item-index={firstEntry ? firstEntry.itemIndex : undefined}
                  ref={(node) => {
                    stripNodesRef.current[index] = node;
                  }}
                  style={{ top }}
                />
              );
            })}
          </button>

          {activePreview ? (
            <div
              ref={previewAnchorRef}
              className="dokod-timeline-minimap-preview-anchor"
              data-interactive={previewInteractive ? "true" : "false"}
              data-clamped={clampedPreviewTop !== null ? "true" : "false"}
              style={{
                left: previewBridge.anchorLeft,
                paddingLeft: previewBridge.bridgePaddingLeft,
                top: clampedPreviewTop !== null ? `${clampedPreviewTop}px` : `${activeTopPercent}%`,
              }}
              onMouseEnter={() => {
                isHoveringPreviewRef.current = true;
                cancelOpenTimer();
                cancelCloseTimer();
                cancelSwitchTimer();
              }}
              onMouseLeave={(event) => {
                isHoveringPreviewRef.current = false;
                lastRailPointerRef.current = null;
                const nextTarget = event.relatedTarget as Node | null;
                if (nextTarget && hitRef.current?.contains(nextTarget)) {
                  return;
                }
                scheduleClosePreview();
              }}
              onKeyDownCapture={(event) => {
                if (
                  event.key !== "Escape" ||
                  event.defaultPrevented ||
                  isImeKeyboardEvent(event)
                ) {
                  return;
                }
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                event.stopPropagation();
                dismissPreview();
                hitRef.current?.focus();
              }}
            >
              <TimelineMinimapPreviewCard
                cardRef={previewCardRef}
                activePreview={activePreview}
                historicalAttachments={historicalAttachments}
                hasHeaderMeta={hasHeaderMeta}
                canOpenActiveTask={canOpenActiveTask}
                activeTaskThreadId={activeTaskThreadId}
                onOpenTask={onOpenTask}
                taskRowAvatarNode={taskRowAvatarNode}
                userAvatarNode={userAvatarNode}
                replyRowAvatarNode={replyRowAvatarNode}
                fallbackUserLabel={fallbackUserLabel}
                jumpAriaLabel={jumpAriaLabel}
                onDismiss={dismissPreview}
                onSelectMessage={onSelectMessage}
              />
            </div>
          ) : null}

          <TimelineMinimapNavigationButton
            direction="next"
            label={t("agent.conversation.minimap.nextRun")}
            disabled={nextItem === null}
            interactive={navigationInteractive}
            onClick={() => {
              if (nextItem) onSelectMessage(nextItem.id);
            }}
          />
        </div>
      </div>
    </div>
  );
});

function TimelineMinimapPreviewCard({
  cardRef,
  activePreview,
  historicalAttachments,
  hasHeaderMeta,
  canOpenActiveTask,
  activeTaskThreadId,
  onOpenTask,
  taskRowAvatarNode,
  userAvatarNode,
  replyRowAvatarNode,
  fallbackUserLabel,
  jumpAriaLabel,
  onDismiss,
  onSelectMessage,
}: {
  readonly cardRef: RefObject<HTMLDivElement | null>;
  readonly activePreview: TimelineMinimapPreview;
  readonly historicalAttachments?: HistoricalAttachmentService;
  readonly hasHeaderMeta: boolean;
  readonly canOpenActiveTask: boolean;
  readonly activeTaskThreadId?: string;
  readonly onOpenTask?: (threadId: string) => void;
  readonly taskRowAvatarNode: ReactNode;
  readonly userAvatarNode: ReactNode;
  readonly replyRowAvatarNode: ReactNode;
  readonly fallbackUserLabel: string;
  readonly jumpAriaLabel: string;
  readonly onDismiss: () => void;
  readonly onSelectMessage: (messageId: string) => void;
}) {
  const { locale, t } = useDokodI18n();
  const attachmentSnapshot = useSnapshot(historicalAttachments?.store ?? EMPTY_ATTACHMENT_STORE);
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set());

  const markUrlFailed = useCallback((url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  const mediaPlan = resolveTimelineMinimapPreviewMediaPlan({
    sources: activePreview.imageSources,
    resolveAttachmentUrls: (attachmentId) => {
      const localPreview = attachmentSnapshot.localPreviews[attachmentId]?.trim() || "";
      // Touch items[attachmentId] so Valtio subscribes to cached attachment updates while hovered.
      const storeItem = attachmentSnapshot.items[attachmentId];
      const peeked = historicalAttachments?.peekContent(attachmentId) ?? null;
      const candidates: string[] = [];
      if (localPreview) candidates.push(localPreview);
      if (peeked?.previewUrl) candidates.push(peeked.previewUrl);
      if (peeked?.url) candidates.push(peeked.url);
      if (!peeked && storeItem?.status === "ready") {
        if (!storeItem.previewFailed && storeItem.previewUrl) candidates.push(storeItem.previewUrl);
        if (storeItem.url) candidates.push(storeItem.url);
      }
      return candidates;
    },
    failedUrls,
  });

  const footerState = resolveTimelineMinimapPreviewFooterState({
    imageCount: activePreview.meta.imageCount,
    fileCount: activePreview.meta.fileCount,
    taskCount: activePreview.meta.taskCount,
    renderedImageCount: mediaPlan.visibleImages.length,
  });

  const handleJump = () => {
    const targetId = activePreview.id;
    onDismiss();
    onSelectMessage(targetId);
  };

  return (
    <div ref={cardRef} className="dokod-timeline-minimap-preview">
      {mediaPlan.layout !== "none" ? (
        <button
          type="button"
          aria-label={jumpAriaLabel}
          className="dokod-timeline-minimap-preview-media-btn"
          onClick={handleJump}
        >
          <span
            className="dokod-timeline-minimap-preview-media"
            data-layout={mediaPlan.layout}
            data-columns={mediaPlan.columns}
          >
            {mediaPlan.visibleImages.map((image, index) => {
              const showOverflow =
                mediaPlan.overflowCount > 0 && index === mediaPlan.visibleImages.length - 1;
              return (
                <span key={image.key} className="dokod-timeline-minimap-preview-thumb">
                  <img
                    src={image.src}
                    alt={image.alt}
                    decoding="async"
                    loading="eager"
                    draggable={false}
                    onError={() => markUrlFailed(image.src)}
                  />
                  {showOverflow ? (
                    <span
                      className="dokod-timeline-minimap-preview-thumb-more tabular-nums"
                      aria-hidden="true"
                    >
                      +{mediaPlan.overflowCount}
                    </span>
                  ) : null}
                </span>
              );
            })}
          </span>
        </button>
      ) : null}

      {hasHeaderMeta ? (
        <div
          className={
            activePreview.meta.taskTitle
              ? "dokod-timeline-minimap-preview-header"
              : "dokod-timeline-minimap-preview-header dokod-timeline-minimap-preview-header--meta-only"
          }
        >
          {activePreview.meta.taskTitle ? (
            canOpenActiveTask ? (
              <button
                type="button"
                className="dokod-timeline-minimap-preview-task-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  if (!activeTaskThreadId || !onOpenTask) return;
                  playUiSound("tick", { event });
                  onDismiss();
                  onOpenTask(activeTaskThreadId);
                }}
              >
                <span
                  className="dokod-timeline-minimap-preview-avatar-slot dokod-timeline-minimap-preview-avatar-slot--task"
                  aria-hidden="true"
                >
                  {taskRowAvatarNode}
                </span>
                <span className="dokod-timeline-minimap-preview-tag">
                  {activePreview.meta.taskTitle}
                </span>
              </button>
            ) : (
              <span className="dokod-timeline-minimap-preview-task-static">
                <span
                  className="dokod-timeline-minimap-preview-avatar-slot dokod-timeline-minimap-preview-avatar-slot--task"
                  aria-hidden="true"
                >
                  {taskRowAvatarNode}
                </span>
                <span className="dokod-timeline-minimap-preview-tag">
                  {activePreview.meta.taskTitle}
                </span>
              </span>
            )
          ) : null}

          {(activePreview.meta.createdAtMs > 0 ||
            activePreview.meta.hasUnread) ? (
            <span className="dokod-timeline-minimap-preview-meta-side">
              {activePreview.meta.createdAtMs > 0 ? (
                <time className="dokod-timeline-minimap-preview-time tabular-nums">
                  {formatCompactMessageTimestamp(activePreview.meta.createdAtMs, locale)}
                </time>
              ) : null}
              {activePreview.meta.hasUnread ? (
                <span className="dokod-timeline-minimap-preview-badge" data-kind="unread">
                  {t("agent.conversation.minimap.unreadBadge")}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}

      <button
        type="button"
        aria-label={jumpAriaLabel}
        className="dokod-timeline-minimap-preview-body"
        onClick={handleJump}
      >
        <span className="dokod-timeline-minimap-preview-row">
          <span
            className="dokod-timeline-minimap-preview-avatar-slot"
            aria-hidden="true"
          >
            {userAvatarNode}
          </span>
          <span className="dokod-timeline-minimap-preview-user dokod-clamp-text">
            <SoftWrapText
              text={activePreview.userText ?? fallbackUserLabel}
              preserveNewlines
            />
          </span>
        </span>

        {activePreview.assistantText ? (
          <span className="dokod-timeline-minimap-preview-row dokod-timeline-minimap-preview-row--assistant">
            <span
              className="dokod-timeline-minimap-preview-avatar-slot"
              aria-hidden="true"
            >
              {replyRowAvatarNode}
            </span>
            <span className="dokod-timeline-minimap-preview-assistant dokod-clamp-text">
              <SoftWrapText text={activePreview.assistantText} preserveNewlines />
            </span>
          </span>
        ) : null}

        {footerState.visible ? (
          <span className="dokod-timeline-minimap-preview-counts tabular-nums">
            {footerState.showImageCount ? (
              <span>
                {t("agent.conversation.minimap.imageCount", {
                  count: activePreview.meta.imageCount,
                })}
              </span>
            ) : null}
            {footerState.showFileCount ? (
              <span>
                {t("agent.conversation.minimap.fileCount", {
                  count: activePreview.meta.fileCount,
                })}
              </span>
            ) : null}
            {footerState.showTaskCount ? (
              <span>
                {t("agent.conversation.minimap.taskCount", {
                  count: activePreview.meta.taskCount,
                })}
              </span>
            ) : null}
          </span>
        ) : null}
      </button>
    </div>
  );
}

function TimelineMinimapNavigationButton({
  direction,
  label,
  disabled,
  interactive,
  onClick,
}: {
  readonly direction: "previous" | "next";
  readonly label: string;
  readonly disabled: boolean;
  readonly interactive: boolean;
  readonly onClick: () => void;
}) {
  const previous = direction === "previous";
  return (
    <QuickTooltip label={label} side={previous ? "top" : "bottom"}>
      <span
        className="dokod-timeline-minimap-step-slot"
        data-direction={direction}
        data-interactive={interactive ? "true" : "false"}
      >
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          className="dokod-timeline-minimap-step"
          onClick={onClick}
        >
          <svg
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {previous ? <path d="m18 15-6-6-6 6" /> : <path d="m6 9 6 6 6-6" />}
          </svg>
        </button>
      </span>
    </QuickTooltip>
  );
}
