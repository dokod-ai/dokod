import { HOVER_OPEN_DELAY_MS } from "@dokod/ui-system/hover-timing";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import type { TimelineMinimapImageSource } from "./timelineMinimapRange";

export const TIMELINE_MINIMAP_OPEN_DELAY_MS = HOVER_OPEN_DELAY_MS;
export const TIMELINE_MINIMAP_CLOSE_DELAY_MS = 180;
export const TIMELINE_MINIMAP_SWITCH_INTENT_DELAY_MS = 140;
export const TIMELINE_MINIMAP_PERSISTENT_GUTTER = 48;
export const TIMELINE_MINIMAP_HIT_STRIP_LEFT = 28;
export const TIMELINE_MINIMAP_HIT_STRIP_MAX_WIDTH = 14;
export const TIMELINE_MINIMAP_HOVER_ZONE_MAX_WIDTH = 72;
export const TIMELINE_MINIMAP_HOVER_ZONE_RIGHT_PADDING = 30;
export const TIMELINE_MINIMAP_HOVER_ZONE_MIN_HEIGHT = 280;
export const TIMELINE_MINIMAP_HOVER_ZONE_VERTICAL_PADDING = 64;
export const TIMELINE_MINIMAP_PREVIEW_VISUAL_LEFT = 34;
export const TIMELINE_MINIMAP_PREVIEW_EDGE_MARGIN = 12;
export const TIMELINE_MINIMAP_MAX_PREVIEW_IMAGES = 3;

const AIM_CONE_VERTICAL_PADDING = 12;
const AIM_CONE_MAX_ABS_SLOPE = 2.2;
const BRIDGE_RAIL_OVERLAP = 2;
const MIN_BRIDGE_PADDING = 8;

export interface TimelinePointerPoint {
  readonly x: number;
  readonly y: number;
}

export interface TimelinePreviewRectLike {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
}

export interface TimelineMinimapHoverTimerApi {
  readonly setTimeout: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout: (handle: ReturnType<typeof setTimeout>) => void;
}

export interface TimelineMinimapHoverOpenController {
  /**
   * Coordinates per-session hover-intent open delay:
   * - While the preview card is closed (`isOpen === false`), waits `openDelayMs` before opening
   *   so brief cursor pass-throughs never flash the card; moving across ticks while pending
   *   updates the target tick without restarting the warm-up timer.
   * - Once open (`isOpen === true`), updates the hovered tick immediately (0ms delay).
   */
  hover(windowIndex: number, isOpen: boolean): void;
  /** Cancels any pending initial-open timer (pointer leave, click, keyboard focus, dismiss, unmount). */
  cancel(): void;
  isPending(): boolean;
  getPendingWindowIndex(): number | null;
}

export function createTimelineMinimapHoverOpenController(options: {
  readonly openDelayMs?: number;
  readonly onOpen: (windowIndex: number) => void;
  readonly timers?: TimelineMinimapHoverTimerApi;
}): TimelineMinimapHoverOpenController {
  const openDelayMs = Math.max(0, options.openDelayMs ?? TIMELINE_MINIMAP_OPEN_DELAY_MS);
  const timers: TimelineMinimapHoverTimerApi = options.timers ?? {
    setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
    clearTimeout: (handle) => globalThis.clearTimeout(handle),
  };

  let openTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingWindowIndex: number | null = null;

  const cancel = () => {
    if (openTimer !== null) {
      timers.clearTimeout(openTimer);
      openTimer = null;
    }
    pendingWindowIndex = null;
  };

  const hover = (windowIndex: number, isOpen: boolean) => {
    if (isOpen || openDelayMs === 0) {
      cancel();
      options.onOpen(windowIndex);
      return;
    }
    pendingWindowIndex = windowIndex;
    if (openTimer !== null) {
      return;
    }
    openTimer = timers.setTimeout(() => {
      const targetIndex = pendingWindowIndex;
      openTimer = null;
      pendingWindowIndex = null;
      if (targetIndex !== null) {
        options.onOpen(targetIndex);
      }
    }, openDelayMs);
  };

  return {
    hover,
    cancel,
    isPending: () => openTimer !== null,
    getPendingWindowIndex: () => pendingWindowIndex,
  };
}

/**
 * Computes the left offset and compact hit-strip width for the tick rail.
 * Keeps the visual tick position (`left`) aligned in the gutter while keeping
 * the right edge tightly hugged to the 8px resting tick bars (at most 14px wide,
 * i.e. 6px right overhang) so moving near the conversation content edge does not
 * accidentally trigger the minimap.
 *
 * Adapted from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * apps/web/src/components/chat/MessagesTimeline.logic.ts. See NOTICE.
 */
export function resolveTimelineMinimapHitStrip(measuredSideGutter: number): {
  readonly left: number;
  readonly width: number;
} {
  const sideGutter = Number.isFinite(measuredSideGutter)
    ? Math.max(0, Math.floor(measuredSideGutter))
    : 0;
  if (sideGutter < 16) {
    return { left: 0, width: Math.min(8, sideGutter) };
  }
  if (sideGutter < TIMELINE_MINIMAP_PERSISTENT_GUTTER) {
    const left = Math.max(16, Math.floor((sideGutter - 8) / 2));
    return {
      left,
      width: Math.min(TIMELINE_MINIMAP_HIT_STRIP_MAX_WIDTH, Math.max(0, sideGutter - left)),
    };
  }
  const left = Math.min(TIMELINE_MINIMAP_HIT_STRIP_LEFT, Math.max(20, sideGutter - 20));
  return {
    left,
    width: Math.min(TIMELINE_MINIMAP_HIT_STRIP_MAX_WIDTH, Math.max(0, sideGutter - left)),
  };
}

/**
 * Computes the invisible proximity hover zone that reveals the otherwise-hidden
 * tick rail when the pointer approaches the left gutter.
 * Anchors at the pane's left edge (`left: 0`) and extends slightly past the tick
 * rail (up to `TIMELINE_MINIMAP_HOVER_ZONE_MAX_WIDTH`) while clamping strictly to
 * `sideGutter` so it never overlaps conversation content or floating controls.
 */
export function resolveTimelineMinimapHoverZone(measuredSideGutter: number): {
  readonly left: number;
  readonly width: number;
} {
  const sideGutter = Number.isFinite(measuredSideGutter)
    ? Math.max(0, Math.floor(measuredSideGutter))
    : 0;
  if (sideGutter <= 0) {
    return { left: 0, width: 0 };
  }
  const hitStrip = resolveTimelineMinimapHitStrip(sideGutter);
  const hitRightEdge = hitStrip.left + hitStrip.width;
  const desiredWidth = Math.min(
    TIMELINE_MINIMAP_HOVER_ZONE_MAX_WIDTH,
    hitRightEdge + TIMELINE_MINIMAP_HOVER_ZONE_RIGHT_PADDING,
  );
  return {
    left: 0,
    width: Math.min(sideGutter, Math.max(hitRightEdge, desiredWidth)),
  };
}

/**
 * Computes the horizontal anchor offset and transparent left hover-bridge padding
 * so moving horizontally from the tick hit-strip into the preview card never crosses
 * a dead gap, while leaving the visible tick rail unobstructed for vertical scrubbing.
 */
export function resolveTimelinePreviewBridge(
  hitStripWidth: number,
  visualLeft = TIMELINE_MINIMAP_PREVIEW_VISUAL_LEFT,
): {
  readonly anchorLeft: number;
  readonly bridgePaddingLeft: number;
} {
  const safeStripWidth = Number.isFinite(hitStripWidth) ? Math.max(0, Math.floor(hitStripWidth)) : 0;
  const targetLeft = Math.max(visualLeft, safeStripWidth + 6);
  const bridgeStart = Math.max(0, Math.min(targetLeft - MIN_BRIDGE_PADDING, safeStripWidth - BRIDGE_RAIL_OVERLAP));
  return {
    anchorLeft: bridgeStart,
    bridgePaddingLeft: Math.max(MIN_BRIDGE_PADDING, targetLeft - bridgeStart),
  };
}

/**
 * Determines whether pointer movement across the tick strip is heading toward the
 * currently open preview card (aim-cone / safe-triangle heuristic).
 *
 * Returns `true` only when moving rightward toward the preview card's left edge,
 * allowing diagonal traversal into the card without accidentally switching to an
 * adjacent tick. Vertical scrubbing (`|dy| >> dx`) and leftward return (`dx <= 0`)
 * return `false` so tick selection remains instantaneous.
 */
export function shouldDeferTimelineMinimapTickSwitch(input: {
  readonly prevPoint: TimelinePointerPoint | null;
  readonly nextPoint: TimelinePointerPoint;
  readonly previewRect: TimelinePreviewRectLike | null;
  readonly activeWindowIndex: number | null;
  readonly nextWindowIndex: number;
}): boolean {
  const { prevPoint, nextPoint, previewRect, activeWindowIndex, nextWindowIndex } = input;
  if (
    activeWindowIndex === null ||
    nextWindowIndex === activeWindowIndex ||
    !prevPoint ||
    !previewRect
  ) {
    return false;
  }

  const dx = nextPoint.x - prevPoint.x;
  const dy = nextPoint.y - prevPoint.y;
  if (dx < 1) return false;
  if (nextPoint.x >= previewRect.left) return false;

  const distX = previewRect.left - prevPoint.x;
  if (distX <= 0) return false;

  const moveSlope = dy / dx;
  if (Math.abs(moveSlope) > AIM_CONE_MAX_ABS_SLOPE) return false;

  const minSlope = (previewRect.top - AIM_CONE_VERTICAL_PADDING - prevPoint.y) / distX;
  const maxSlope = (previewRect.bottom + AIM_CONE_VERTICAL_PADDING - prevPoint.y) / distX;
  return moveSlope >= minSlope && moveSlope <= maxSlope;
}

/**
 * Shows the left-edge timeline minimap only in Assistant conversations
 * (main Router thread and side chats). Task detail threads omit the minimap
 * so they remain visually uncluttered and reserve no extra left gutter.
 */
export function shouldShowTimelineMinimap(threadOrigin: string | undefined): boolean {
  return threadOrigin === "router";
}

export function hasEnoughTimelineTurns(promptCount: number): boolean {
  return promptCount >= 4;
}

export function hasTimelineOverflow(viewport: Pick<HTMLElement, "clientHeight" | "scrollHeight">): boolean {
  return viewport.clientHeight > 0 && viewport.scrollHeight > viewport.clientHeight * 1.5;
}

type PreviewBlockKind = "paragraph" | "heading" | "list-item";

interface PreviewBlock {
  readonly kind: PreviewBlockKind;
  readonly text: string;
}

const HORIZONTAL_RULE_RE = /^\s*(?:[-*_]\s*){3,}$/u;
const TABLE_DIVIDER_RE = /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/u;
const MARKDOWN_HEADING_RE = /^\s{0,3}#{1,6}\s+(.+)$/u;
const MARKDOWN_LIST_ITEM_RE = /^\s{0,4}(?:[-*+]|\d+[.)])\s+(.+)$/u;
const MARKDOWN_TABLE_ROW_RE = /^\s*\|(.+)\|\s*$/u;
const LEAD_IN_ENDING_RE = /[：:,，]$/u;
const MIN_COMPLETE_LEAD_SUMMARY_CHARS = 18;
const MAX_PREVIEW_BLOCKS = 4;

function stripFencedCodeBlocks(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/gu, "\n")
    .replace(/~~~[\s\S]*?~~~/gu, "\n");
}

function cleanSinglePreviewLine(raw: string): string {
  return stripMarkdownForPlainText(raw, { stripFencedCode: false }).trim();
}

function parseMarkdownPreviewBlocks(raw: string): PreviewBlock[] {
  const withoutCode = stripFencedCodeBlocks(raw.replace(/\r\n?/gu, "\n"));
  const lines = withoutCode.split("\n");
  const blocks: PreviewBlock[] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const cleaned = cleanSinglePreviewLine(paragraphLines.join(" "));
    paragraphLines = [];
    if (cleaned) {
      blocks.push({ kind: "paragraph", text: cleaned });
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || HORIZONTAL_RULE_RE.test(trimmed) || TABLE_DIVIDER_RE.test(trimmed)) {
      flushParagraph();
      continue;
    }

    const headingMatch = MARKDOWN_HEADING_RE.exec(rawLine);
    if (headingMatch) {
      flushParagraph();
      const cleaned = cleanSinglePreviewLine(headingMatch[1] ?? "");
      if (cleaned) {
        blocks.push({ kind: "heading", text: cleaned });
      }
      continue;
    }

    const listMatch = MARKDOWN_LIST_ITEM_RE.exec(rawLine);
    if (listMatch) {
      flushParagraph();
      const cleaned = cleanSinglePreviewLine(listMatch[1] ?? "");
      if (cleaned) {
        blocks.push({ kind: "list-item", text: cleaned });
      }
      continue;
    }

    const tableMatch = MARKDOWN_TABLE_ROW_RE.exec(rawLine);
    if (tableMatch) {
      flushParagraph();
      const cells = (tableMatch[1] ?? "")
        .split("|")
        .map((cell) => cleanSinglePreviewLine(cell))
        .filter(Boolean);
      if (cells.length > 0) {
        blocks.push({ kind: "list-item", text: cells.join("  ") });
      }
      continue;
    }

    const unquoted = trimmed.replace(/^>\s*/u, "").trim();
    if (!unquoted) {
      flushParagraph();
      continue;
    }
    paragraphLines.push(unquoted);
  }

  flushParagraph();
  return blocks;
}

/**
 * Formats Markdown prompt/reply content into clean, structured preview text
 * for the timeline minimap card:
 * - Strips Markdown syntax, fenced code noise, horizontal rules, and table dividers.
 * - For assistant replies with a complete executive summary paragraph before
 *   structured `##`/`###` report sections, surfaces that crisp lead summary
 *   instead of mashing section headings and long paths together.
 * - Otherwise preserves clean newline boundaries between paragraphs and list
 *   items while dropping redundant mid-body section headings.
 */
export function formatTimelineMinimapPreviewText(
  raw: string | null,
  options?: { readonly isAssistant?: boolean },
): string | null {
  if (!raw || !raw.trim()) return null;
  const isAssistant = options?.isAssistant === true;
  const blocks = parseMarkdownPreviewBlocks(raw);

  if (blocks.length === 0) {
    const fallback = stripMarkdownForPlainText(raw, { stripFencedCode: false }).trim();
    return fallback.length > 0 ? fallback : null;
  }

  if (isAssistant) {
    const firstHeadingIndex = blocks.findIndex((block) => block.kind === "heading");
    if (firstHeadingIndex > 0) {
      const preHeading = blocks.slice(0, firstHeadingIndex);
      const leadText = preHeading.map((block) => block.text).join("\n");
      const lastPreHeading = preHeading[preHeading.length - 1]?.text ?? "";
      if (
        Array.from(leadText).length >= MIN_COMPLETE_LEAD_SUMMARY_CHARS &&
        !LEAD_IN_ENDING_RE.test(lastPreHeading)
      ) {
        return leadText;
      }
    }
  }

  const out: string[] = [];
  for (let i = 0; i < blocks.length && out.length < MAX_PREVIEW_BLOCKS; i += 1) {
    const block = blocks[i]!;
    if (block.kind === "heading") {
      // Drop mid-body headings when prose/items precede and content follows,
      // so the preview jumps cleanly from a lead-in line to the actual items.
      const hasBodyAfter = blocks.slice(i + 1).some((next) => next.kind !== "heading");
      if (out.length > 0 && hasBodyAfter) {
        continue;
      }
    }
    out.push(block.text);
  }

  const joined = out.join("\n").trim();
  return joined.length > 0 ? joined : null;
}

export type TimelineMinimapTaskRowAvatarKind = "assistant" | "task-fallback";
export type TimelineMinimapReplyRowAvatarKind = "agent" | "assistant" | "initials-fallback";

export interface TimelineMinimapRowAvatarPlan {
  readonly taskRowKind: TimelineMinimapTaskRowAvatarKind;
  readonly replyRowKind: TimelineMinimapReplyRowAvatarKind;
  readonly replyAgentKey: string;
}

/**
 * Resolves the avatar source for the task header row (Row 1) and reply summary row (Row 3):
 * - Row 1 (blue task title): Doko / Assistant avatar, falling back to the standard TaskIcon.
 * - Row 3 (gray reply summary): executing task Agent avatar (or current thread Agent),
 *   falling back to the Assistant avatar or standard Avatar initials when no agentKey exists.
 */
export function resolveTimelineMinimapRowAvatars(input: {
  readonly taskAgentKey?: string | null;
  readonly threadAgentKey?: string | null;
  readonly hasAssistantAvatar: boolean;
}): TimelineMinimapRowAvatarPlan {
  const replyAgentKey = input.taskAgentKey?.trim() || input.threadAgentKey?.trim() || "";
  return {
    taskRowKind: input.hasAssistantAvatar ? "assistant" : "task-fallback",
    replyRowKind: replyAgentKey
      ? "agent"
      : input.hasAssistantAvatar
        ? "assistant"
        : "initials-fallback",
    replyAgentKey,
  };
}

/**
 * Clamps the preview card's vertical top offset (in px relative to `railTop`) so it
 * stays vertically centered on the active tick when space permits, and never clips
 * above the stage top or underneath the bottom composer dock on edge ticks.
 */
export function clampTimelinePreviewTop(input: {
  readonly railTop: number;
  readonly railHeight: number;
  readonly activeTopPercent: number;
  readonly cardHeight: number;
  readonly stageTop: number;
  readonly stageBottom: number;
  readonly margin?: number;
}): number {
  const {
    railTop,
    railHeight,
    activeTopPercent,
    cardHeight,
    stageTop,
    stageBottom,
    margin = TIMELINE_MINIMAP_PREVIEW_EDGE_MARGIN,
  } = input;

  const anchorCenterClientY = railTop + (activeTopPercent / 100) * railHeight;
  const idealTopClientY = anchorCenterClientY - cardHeight / 2;
  const minTopClientY = stageTop + margin;
  const maxTopClientY = Math.max(minTopClientY, stageBottom - margin - cardHeight);
  const clampedTopClientY = Math.max(minTopClientY, Math.min(maxTopClientY, idealTopClientY));
  return Math.round(clampedTopClientY - railTop);
}

export interface TimelineMinimapResolvedPreviewImage {
  readonly key: string;
  readonly src: string;
  readonly alt: string;
}

export type TimelineMinimapPreviewMediaLayout = "none" | "single" | "strip";

export interface TimelineMinimapPreviewMediaPlan {
  readonly layout: TimelineMinimapPreviewMediaLayout;
  readonly columns: 0 | 1 | 2 | 3;
  readonly visibleImages: readonly TimelineMinimapResolvedPreviewImage[];
  readonly overflowCount: number;
  readonly totalRenderableCount: number;
}

export interface TimelineMinimapPreviewFooterState {
  readonly showImageCount: boolean;
  readonly showFileCount: boolean;
  readonly showTaskCount: boolean;
  readonly visible: boolean;
}

/**
 * Resolves the top thumbnail strip plan for a hovered timeline preview card using
 * already-cached attachment URLs and direct image URLs. Failed URLs are skipped
 * (falling back to the next candidate URL for the same attachment when available)
 * so broken image icons never appear.
 */
export function resolveTimelineMinimapPreviewMediaPlan(input: {
  readonly sources: readonly TimelineMinimapImageSource[];
  readonly resolveAttachmentUrls?: (attachmentId: string) => readonly string[];
  readonly failedUrls?: ReadonlySet<string>;
  readonly maxVisible?: number;
}): TimelineMinimapPreviewMediaPlan {
  const maxVisible = Math.max(1, input.maxVisible ?? TIMELINE_MINIMAP_MAX_PREVIEW_IMAGES);
  const failedUrls = input.failedUrls;
  const seenSrcs = new Set<string>();
  const renderable: TimelineMinimapResolvedPreviewImage[] = [];

  for (const source of input.sources) {
    const candidates =
      source.kind === "url"
        ? [source.url]
        : (input.resolveAttachmentUrls?.(source.attachmentId) ?? []);
    let chosenSrc = "";
    for (const raw of candidates) {
      const trimmed = raw.trim();
      if (!trimmed || failedUrls?.has(trimmed) || seenSrcs.has(trimmed)) continue;
      chosenSrc = trimmed;
      break;
    }
    if (!chosenSrc) continue;
    seenSrcs.add(chosenSrc);
    renderable.push({
      key: source.key,
      src: chosenSrc,
      alt: source.alt,
    });
  }

  if (renderable.length === 0) {
    return {
      layout: "none",
      columns: 0,
      visibleImages: [],
      overflowCount: 0,
      totalRenderableCount: 0,
    };
  }

  if (renderable.length === 1) {
    return {
      layout: "single",
      columns: 1,
      visibleImages: renderable,
      overflowCount: 0,
      totalRenderableCount: 1,
    };
  }

  const visibleImages = renderable.slice(0, maxVisible);
  const columns: 2 | 3 = visibleImages.length === 2 ? 2 : 3;
  return {
    layout: "strip",
    columns,
    visibleImages,
    overflowCount: Math.max(0, renderable.length - visibleImages.length),
    totalRenderableCount: renderable.length,
  };
}

/**
 * Deduplicates the preview card's bottom counts bar once thumbnails are already
 * rendered at the top of the card: hides the redundant `N images` label while
 * preserving remaining file/task counts, or hides the footer bar entirely when
 * no remaining counts exist.
 */
export function resolveTimelineMinimapPreviewFooterState(input: {
  readonly imageCount: number;
  readonly fileCount: number;
  readonly taskCount: number;
  readonly renderedImageCount: number;
}): TimelineMinimapPreviewFooterState {
  const showImageCount = input.imageCount > 0 && input.renderedImageCount === 0;
  const showFileCount = input.fileCount > 0;
  const showTaskCount = input.taskCount > 0;
  return {
    showImageCount,
    showFileCount,
    showTaskCount,
    visible: showImageCount || showFileCount || showTaskCount,
  };
}
