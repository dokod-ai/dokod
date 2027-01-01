/**
 * Pure sliding-window model for normal-document-flow transcript rendering.
 *
 * Keeps DOM size bounded on long threads without absolute-positioned virtual
 * row offsets or height estimation drift, while preserving active text
 * selections and live-tail attachment.
 */

export const TRANSCRIPT_FIRST_FRAME_ROWS = 12;
/** Rows drawn first where they have to appear together with their dialog. */
export const TRANSCRIPT_FEW_FIRST_FRAME_ROWS = 4;
export const TRANSCRIPT_TAIL_WINDOW_ROWS = 36;
/** Rows added at a time where the tail window is filled gradually. */
export const TRANSCRIPT_FILL_STEP_ROWS = 4;
export const TRANSCRIPT_MAX_WINDOW_ROWS = 72;
export const TRANSCRIPT_WINDOW_STEP_ROWS = 24;
export const TRANSCRIPT_WINDOW_EDGE_PX = 900;

export interface TranscriptWindow {
  /** Inclusive start index into rows[]. */
  readonly start: number;
  /** Exclusive end index into rows[], or null when pinned to the live tail. */
  readonly end: number | null;
}

export interface TranscriptWindowBounds {
  readonly start: number;
  readonly end: number;
  readonly earlierCount: number;
  readonly laterCount: number;
}

export interface TranscriptRowRange {
  readonly min: number;
  readonly max: number;
}

export function createTailWindow(
  totalRows: number,
  windowSize = TRANSCRIPT_TAIL_WINDOW_ROWS,
): TranscriptWindow {
  return {
    start: Math.max(0, totalRows - Math.max(1, windowSize)),
    end: null,
  };
}

export function createInitialWindow(
  totalRows: number,
  firstFrameRows = TRANSCRIPT_FIRST_FRAME_ROWS,
): TranscriptWindow {
  return {
    start: Math.max(0, totalRows - firstFrameRows),
    end: null,
  };
}

export function resolveWindowBounds(
  win: TranscriptWindow,
  totalRows: number,
): TranscriptWindowBounds {
  if (totalRows <= 0) {
    return { start: 0, end: 0, earlierCount: 0, laterCount: 0 };
  }
  const rawEnd = win.end === null ? totalRows : Math.min(totalRows, Math.max(0, win.end));
  const clampedStart = Math.max(0, Math.min(rawEnd, win.start));
  const clampedEnd = Math.max(clampedStart, rawEnd);
  if (clampedStart >= clampedEnd) {
    const fallbackStart = Math.max(0, totalRows - TRANSCRIPT_TAIL_WINDOW_ROWS);
    return {
      start: fallbackStart,
      end: totalRows,
      earlierCount: fallbackStart,
      laterCount: 0,
    };
  }
  return {
    start: clampedStart,
    end: clampedEnd,
    earlierCount: clampedStart,
    laterCount: Math.max(0, totalRows - clampedEnd),
  };
}

export function windowsEqual(a: TranscriptWindow, b: TranscriptWindow): boolean {
  return a.start === b.start && a.end === b.end;
}

export function expandWindowEarlier(
  win: TranscriptWindow,
  totalRows: number,
  options?: {
    readonly step?: number;
    readonly maxRows?: number;
    readonly holdRange?: TranscriptRowRange | null;
    /**
     * When true (e.g. session is actively in `following` mode), expanding
     * earlier rows must never freeze a live-tail window (`end === null`) into
     * a finite numeric `end`.
     */
    readonly preserveLiveTail?: boolean;
  },
): TranscriptWindow {
  const bounds = resolveWindowBounds(win, totalRows);
  if (bounds.start <= 0) return win;
  const step = options?.step ?? TRANSCRIPT_WINDOW_STEP_ROWS;
  const maxRows = options?.maxRows ?? TRANSCRIPT_MAX_WINDOW_ROWS;
  const hold = options?.holdRange ?? null;

  const nextStart = Math.max(0, bounds.start - step);
  let nextEnd: number | null = win.end;
  const effectiveEnd = nextEnd === null ? totalRows : Math.min(totalRows, nextEnd);
  if (effectiveEnd - nextStart > maxRows && !(options?.preserveLiveTail && win.end === null)) {
    const trimmedEnd = nextStart + maxRows;
    const preservedEnd = hold ? Math.max(trimmedEnd, hold.max + 1) : trimmedEnd;
    nextEnd = preservedEnd >= totalRows ? null : preservedEnd;
  }
  return { start: nextStart, end: nextEnd };
}

export function expandWindowLater(
  win: TranscriptWindow,
  totalRows: number,
  options?: {
    readonly step?: number;
    readonly maxRows?: number;
    readonly holdRange?: TranscriptRowRange | null;
  },
): TranscriptWindow {
  const bounds = resolveWindowBounds(win, totalRows);
  if (bounds.laterCount <= 0) {
    return win.end === null ? win : { start: bounds.start, end: null };
  }
  const step = options?.step ?? TRANSCRIPT_WINDOW_STEP_ROWS;
  const maxRows = options?.maxRows ?? TRANSCRIPT_MAX_WINDOW_ROWS;
  const hold = options?.holdRange ?? null;

  const targetEnd = Math.min(totalRows, bounds.end + step);
  const pinnedToTail = targetEnd >= totalRows;
  let nextStart = bounds.start;
  if (targetEnd - nextStart > maxRows) {
    const trimmedStart = Math.max(0, targetEnd - maxRows);
    nextStart = hold ? Math.min(trimmedStart, hold.min) : trimmedStart;
  }
  return {
    start: nextStart,
    end: pinnedToTail ? null : targetEnd,
  };
}

export function trimTailWindowIfOversized(
  win: TranscriptWindow,
  totalRows: number,
  options?: {
    readonly tailSize?: number;
    readonly maxRows?: number;
    readonly holdRange?: TranscriptRowRange | null;
  },
): TranscriptWindow {
  if (win.end !== null) return win;
  const tailSize = options?.tailSize ?? TRANSCRIPT_TAIL_WINDOW_ROWS;
  const maxRows = options?.maxRows ?? TRANSCRIPT_MAX_WINDOW_ROWS;
  const hold = options?.holdRange ?? null;
  const mountedCount = totalRows - win.start;
  if (mountedCount <= maxRows) return win;

  const desiredStart = Math.max(0, totalRows - tailSize);
  const nextStart = hold ? Math.min(desiredStart, hold.min) : desiredStart;
  if (nextStart <= win.start) return win;
  return { start: nextStart, end: null };
}

/**
 * Freezes/tightens an oversized window (`end === null` or finite `end`) when
 * reading history away from the live tail or after a temporary hold range
 * (such as a long text selection) is released. Preserves both the currently
 * visible viewport rows and any active text selection via `holdRange` without
 * letting mounted rows grow unbounded as new messages arrive.
 */
export function freezeOversizedWindowTail(
  win: TranscriptWindow,
  totalRows: number,
  options?: {
    readonly maxRows?: number;
    readonly holdRange?: TranscriptRowRange | null;
  },
): TranscriptWindow {
  const bounds = resolveWindowBounds(win, totalRows);
  if (win.end !== null && bounds.laterCount === 0) {
    return { start: bounds.start, end: null };
  }
  const normalizedEnd: number | null = win.end === null ? null : bounds.end;
  const start = bounds.start;
  const effectiveEnd = normalizedEnd === null ? totalRows : normalizedEnd;
  const maxRows = Math.max(1, options?.maxRows ?? TRANSCRIPT_MAX_WINDOW_ROWS);
  const mountedCount = effectiveEnd - start;
  if (mountedCount <= maxRows) {
    if (start === win.start && normalizedEnd === win.end) return win;
    return { start, end: normalizedEnd };
  }

  const hold = options?.holdRange ?? null;
  const clampedHold =
    hold && totalRows > 0 && hold.max >= start && hold.min < effectiveEnd
      ? {
          min: Math.max(start, Math.min(effectiveEnd - 1, hold.min)),
          max: Math.max(start, Math.min(effectiveEnd - 1, hold.max)),
        }
      : null;

  let nextStart = start;
  let desiredEnd = Math.min(effectiveEnd, nextStart + maxRows);

  if (clampedHold) {
    if (clampedHold.max + 1 > desiredEnd) {
      desiredEnd = Math.min(effectiveEnd, clampedHold.max + 1);
    }
    if (desiredEnd - nextStart > maxRows) {
      nextStart = Math.max(start, Math.min(clampedHold.min, desiredEnd - maxRows));
    }
    desiredEnd = Math.min(effectiveEnd, Math.max(desiredEnd, nextStart + maxRows));
  }

  const nextEnd: number | null = desiredEnd >= totalRows ? null : desiredEnd;
  if (nextStart === win.start && nextEnd === win.end) return win;
  return { start: nextStart, end: nextEnd };
}

/**
 * Pure O(1) fast-path check indicating whether `win` needs any normalization,
 * clamping, trimming, or freezing for `totalRows`. Lets hot-path streaming
 * frames with `<= maxRows` skip synchronous DOM geometry and selection reads.
 */
export function needsTranscriptWindowReconciliation(
  win: TranscriptWindow,
  totalRows: number,
  maxRows = TRANSCRIPT_MAX_WINDOW_ROWS,
): boolean {
  const bounds = resolveWindowBounds(win, totalRows);
  if (win.end !== null && bounds.laterCount === 0) return true;
  if (bounds.start !== win.start || (win.end !== null && bounds.end !== win.end)) {
    return true;
  }
  return bounds.end - bounds.start > Math.max(1, maxRows);
}

/**
 * Reconciles the transcript window against row count changes, follow mode, and
 * active hold ranges (visible viewport rows + text selection):
 * 1. Normalizes any finite window that has reached the true tail (`end >= totalRows`)
 *    back to live tail (`end: null`) without immediately re-freezing it back
 *    into a truncated numeric `end` on the same pass.
 * 2. When following live tail (`end === null && !detached`), never freezes `end`
 *    to a finite bound (preventing Home `newest-run` mode from clipping live
 *    streaming rows); only trims older rows above `holdRange`.
 * 3. When detached or already finite and oversized (`> maxRows`), freezes or
 *    re-tightens the finite window around `holdRange` back to `maxRows`.
 */
export function reconcileTranscriptWindow(
  win: TranscriptWindow,
  totalRows: number,
  options: {
    readonly detached: boolean;
    readonly tailSize?: number;
    readonly maxRows?: number;
    readonly holdRange?: TranscriptRowRange | null;
  },
): TranscriptWindow {
  if (totalRows > 0) {
    const rawEnd = win.end === null ? totalRows : Math.min(totalRows, Math.max(0, win.end));
    if (win.start >= rawEnd) {
      const tail = createTailWindow(totalRows, options.tailSize);
      return windowsEqual(tail, win) ? win : tail;
    }
  }
  const bounds = resolveWindowBounds(win, totalRows);
  const reachedTrueTail = win.end !== null && bounds.laterCount === 0;
  const normalizedEnd: number | null =
    win.end === null || reachedTrueTail ? null : bounds.end;
  const normalized: TranscriptWindow =
    bounds.start === win.start && normalizedEnd === win.end
      ? win
      : { start: bounds.start, end: normalizedEnd };

  const maxRows = Math.max(1, options.maxRows ?? TRANSCRIPT_MAX_WINDOW_ROWS);
  if (reachedTrueTail) {
    if (!options.detached && totalRows - normalized.start > maxRows) {
      const trimmed = trimTailWindowIfOversized(normalized, totalRows, {
        tailSize: options.tailSize,
        maxRows,
        holdRange: options.holdRange,
      });
      return windowsEqual(trimmed, win) ? win : trimmed;
    }
    return windowsEqual(normalized, win) ? win : normalized;
  }

  const effectiveEnd = normalized.end === null ? totalRows : normalized.end;
  if (effectiveEnd - normalized.start <= maxRows) {
    return windowsEqual(normalized, win) ? win : normalized;
  }

  if (normalized.end === null && options.detached) {
    const hold = options.holdRange ?? null;
    const clampedHold =
      hold && totalRows > 0 && hold.max >= normalized.start && hold.min < totalRows
        ? {
            min: Math.max(normalized.start, Math.min(totalRows - 1, hold.min)),
            max: Math.max(normalized.start, Math.min(totalRows - 1, hold.max)),
          }
        : null;
    if (clampedHold) {
      const headGap = clampedHold.min - normalized.start;
      const tailGap = totalRows - 1 - clampedHold.max;
      // Trim from the end farther from the current viewport/selection: when
      // viewing near the tail, advance `start` and preserve `end: null` instead
      // of freezing a finite tail that would clip currently visible tail rows.
      if (headGap >= tailGap && totalRows - clampedHold.min <= maxRows) {
        const nextStart = Math.max(
          normalized.start,
          Math.min(clampedHold.min, totalRows - maxRows),
        );
        const trimmedHead: TranscriptWindow = { start: nextStart, end: null };
        return windowsEqual(trimmedHead, win) ? win : trimmedHead;
      }
    }
    const frozen = freezeOversizedWindowTail(normalized, totalRows, {
      maxRows,
      holdRange: options.holdRange,
    });
    return windowsEqual(frozen, win) ? win : frozen;
  }

  if (normalized.end !== null) {
    const frozen = freezeOversizedWindowTail(normalized, totalRows, {
      maxRows,
      holdRange: options.holdRange,
    });
    return windowsEqual(frozen, win) ? win : frozen;
  }

  const trimmed = trimTailWindowIfOversized(normalized, totalRows, {
    tailSize: options.tailSize,
    maxRows,
    holdRange: options.holdRange,
  });
  return windowsEqual(trimmed, win) ? win : trimmed;
}

export function mergeRowRanges(
  a: TranscriptRowRange | null,
  b: TranscriptRowRange | null,
): TranscriptRowRange | null {
  if (!a) return b;
  if (!b) return a;
  return {
    min: Math.min(a.min, b.min),
    max: Math.max(a.max, b.max),
  };
}

/**
 * Returns the inclusive [min, max] row indices intersecting `viewport`, or null
 * when no mounted rows intersect or the viewport is collapsed.
 */
export function readVisibleRowRange(
  listEl: HTMLElement | null,
  viewport: HTMLElement | null,
): TranscriptRowRange | null {
  if (!listEl || !viewport) return null;
  const vpRect = viewport.getBoundingClientRect();
  if (vpRect.height <= 0) return null;
  let min: number | null = null;
  let max: number | null = null;
  for (let i = 0; i < listEl.children.length; i += 1) {
    const child = listEl.children[i] as HTMLElement | undefined;
    if (!child) continue;
    const raw = child.dataset?.index;
    if (raw === undefined) continue;
    const index = Number.parseInt(raw, 10);
    if (!Number.isFinite(index)) continue;
    const rect = child.getBoundingClientRect();
    if (rect.bottom <= vpRect.top) continue;
    if (rect.top >= vpRect.bottom) break;
    if (min === null || index < min) min = index;
    if (max === null || index > max) max = index;
  }
  return min !== null && max !== null ? { min, max } : null;
}

export function focusWindowOnIndex(
  win: TranscriptWindow,
  targetIndex: number,
  totalRows: number,
  windowSize = TRANSCRIPT_TAIL_WINDOW_ROWS,
): TranscriptWindow {
  if (totalRows <= 0) return { start: 0, end: null };
  const clampedTarget = Math.max(0, Math.min(totalRows - 1, targetIndex));
  const rawEnd = win.end === null ? totalRows : Math.min(totalRows, Math.max(0, win.end));
  const bounds = resolveWindowBounds(win, totalRows);
  // Already mounted inside the current window: preserve exact DOM without churn.
  if (win.start < rawEnd && clampedTarget >= bounds.start && clampedTarget < bounds.end) {
    return win;
  }
  if (totalRows <= windowSize) {
    return { start: 0, end: null };
  }
  const before = Math.floor(windowSize / 3);
  let start = Math.max(0, clampedTarget - before);
  let end: number | null = start + windowSize;
  if (end >= totalRows) {
    end = null;
    start = Math.max(0, totalRows - windowSize);
  }
  return { start, end };
}

export function shiftWindowAfterPrepend(
  win: TranscriptWindow,
  prependedCount: number,
  newTotalRows: number,
  options?: {
    readonly revealStep?: number;
    readonly maxRows?: number;
    readonly holdRange?: TranscriptRowRange | null;
  },
): TranscriptWindow {
  if (prependedCount <= 0) return win;
  const revealStep = options?.revealStep ?? TRANSCRIPT_WINDOW_STEP_ROWS;
  const maxRows = options?.maxRows ?? TRANSCRIPT_MAX_WINDOW_ROWS;
  const hold = options?.holdRange
    ? { min: options.holdRange.min + prependedCount, max: options.holdRange.max + prependedCount }
    : null;

  const shiftedStart = win.start + prependedCount;
  const shiftedEnd = win.end === null ? null : Math.min(newTotalRows, win.end + prependedCount);
  // If the user was already at the start of loaded rows (win.start === 0),
  // reveal a step of the newly prepended rows immediately so scrolling up feels seamless.
  const revealedStart =
    win.start === 0 ? Math.max(0, shiftedStart - Math.min(prependedCount, revealStep)) : shiftedStart;

  const effectiveEnd = shiftedEnd === null ? newTotalRows : shiftedEnd;
  let nextEnd = shiftedEnd;
  if (effectiveEnd - revealedStart > maxRows) {
    const trimmedEnd = revealedStart + maxRows;
    const preservedEnd = hold ? Math.max(trimmedEnd, hold.max + 1) : trimmedEnd;
    nextEnd = preservedEnd >= newTotalRows ? null : preservedEnd;
  }
  return {
    start: revealedStart,
    end: nextEnd,
  };
}

/**
 * Keeps the drawn rows drawn after rows before them left the head of the list. `nextStart` is where the first drawn
 * row is now, or -1 when it left too.
 */
export function shiftWindowAfterHeadRemoval(
  win: TranscriptWindow,
  nextStart: number,
  totalRows: number,
): TranscriptWindow {
  if (nextStart < 0) return createTailWindow(totalRows);
  return {
    start: nextStart,
    end: win.end === null ? null : Math.min(totalRows, win.end - (win.start - nextStart)),
  };
}

/**
 * Returns the inclusive [min, max] row indices overlapping the active text
 * selection inside `listEl`, or null if no non-collapsed selection intersects it.
 */
export function readSelectionRowRange(listEl: HTMLElement | null): TranscriptRowRange | null {
  if (!listEl || typeof window === "undefined") return null;
  const sel = window.getSelection?.();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const resolveIndex = (node: Node | null): number | null => {
    const el =
      node instanceof HTMLElement
        ? node
        : node instanceof Node
          ? node.parentElement
          : null;
    if (!el || !listEl.contains(el)) return null;
    const row = el.closest<HTMLElement>("[data-index]");
    if (!row || !listEl.contains(row)) return null;
    const raw = Number.parseInt(row.dataset.index ?? "", 10);
    return Number.isFinite(raw) ? raw : null;
  };
  const a = resolveIndex(sel.anchorNode);
  const b = resolveIndex(sel.focusNode);
  if (a === null && b === null) return null;
  const lo = a !== null && b !== null ? Math.min(a, b) : (a ?? b)!;
  const hi = a !== null && b !== null ? Math.max(a, b) : (a ?? b)!;
  return { min: lo, max: hi };
}

export type LocalWindowEdgeExpandDirection = "earlier" | "later" | null;

/**
 * Maximum distance from the mounted top/bottom edge where an explicit wheel or
 * keyboard scroll intent directly expands the local sliding window (because the
 * viewport is clamped and the browser emits no `scroll` event). Away from this
 * boundary, normal `scroll` events handle edge expansion in one pass without
 * double-queueing.
 */
export const STALLED_LOCAL_WINDOW_EDGE_PX = 4;

/**
 * Determines whether an explicit user wheel or keyboard scroll intent should
 * directly trigger local sliding-window expansion when the viewport is parked
 * at a mounted edge (e.g. `scrollTop === 0` after an instant or
 * `prefers-reduced-motion` locate, where upward input emits no `scroll` event).
 */
export function resolveLocalWindowEdgeExpandDirection(input: {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly earlierCount: number;
  readonly laterCount: number;
  readonly edgeThresholdPx: number;
  readonly intent: "up" | "down";
}): LocalWindowEdgeExpandDirection {
  if (input.clientHeight <= 0) return null;
  if (input.intent === "up") {
    if (input.earlierCount > 0 && input.scrollTop <= input.edgeThresholdPx) {
      return "earlier";
    }
    return null;
  }
  const distanceFromBottom =
    input.scrollHeight - input.scrollTop - input.clientHeight;
  if (input.laterCount > 0 && distanceFromBottom <= input.edgeThresholdPx) {
    return "later";
  }
  return null;
}

export interface ScrollableElementLike {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly parentElement: ScrollableElementLike | null;
}

/**
 * Returns true if `target` sits inside a scrollable descendant of `viewport`
 * (such as a tool-output code block) that still has room to scroll in `intent`.
 * In that case, wheel events belong to the inner container and must not expand
 * the outer conversation window.
 */
export function hasScrollableDescendantInDirection(
  target: unknown,
  viewport: ScrollableElementLike | null | undefined,
  intent: "up" | "down",
  getOverflowY?: (el: ScrollableElementLike) => string,
): boolean {
  if (!target || !viewport) return false;
  const startNode = target as {
    readonly nodeType?: number;
    readonly parentElement?: ScrollableElementLike | null;
  };
  let current: ScrollableElementLike | null =
    typeof startNode.nodeType === "number" && startNode.nodeType !== 1
      ? (startNode.parentElement ?? null)
      : (target as ScrollableElementLike);
  const readOverflowY =
    getOverflowY ??
    ((el: ScrollableElementLike) => {
      if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
        return "";
      }
      return window.getComputedStyle(el as unknown as Element).overflowY;
    });

  while (current && current !== viewport) {
    if (current.scrollHeight > current.clientHeight + 1) {
      const overflowY = readOverflowY(current);
      if (
        overflowY === "auto" ||
        overflowY === "scroll" ||
        overflowY === "overlay"
      ) {
        if (intent === "up" && current.scrollTop > 0.5) {
          return true;
        }
        if (
          intent === "down" &&
          current.scrollTop + current.clientHeight < current.scrollHeight - 1
        ) {
          return true;
        }
      }
    }
    current = current.parentElement ?? null;
  }
  return false;
}

export interface InteractiveKeyTargetLike {
  readonly isContentEditable?: boolean;
  readonly tagName?: string;
  closest?(selector: string): unknown;
}

const INTERACTIVE_KEY_CONTROL_SELECTOR =
  'button, a, input, textarea, select, summary, [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="listbox"], [role="slider"], [role="textbox"], [contenteditable="true"], [contenteditable=""]';

const INTERACTIVE_KEY_TAG_NAMES = new Set([
  "BUTTON",
  "A",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "SUMMARY",
]);

/**
 * Returns true when keyboard focus is inside an editable field or interactive
 * control where Space / Arrow / Home / End / Page keys operate the control
 * rather than scrolling the outer transcript viewport.
 */
export function isInteractiveKeyTargetForEdgeExpand(
  target: unknown,
): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as InteractiveKeyTargetLike;
  if (el.isContentEditable) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (INTERACTIVE_KEY_TAG_NAMES.has(tag)) return true;
  if (typeof el.closest === "function") {
    return Boolean(el.closest(INTERACTIVE_KEY_CONTROL_SELECTOR));
  }
  return false;
}
