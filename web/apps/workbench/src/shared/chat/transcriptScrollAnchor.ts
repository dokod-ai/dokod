export interface IntraRowAnchor {
  readonly element: HTMLElement;
  readonly offsetFromViewportTop: number;
}

export interface MessageRowAnchor {
  readonly messageId: string;
  readonly offsetFromViewportTop: number;
}

export interface ScrollAnchorCandidate {
  readonly key: string;
  readonly offsetFromViewportTop: number;
  readonly intraRow?: IntraRowAnchor;
  readonly messageAnchor?: MessageRowAnchor;
}

/** Where the last row was while the transcript rested at its end. */
export interface TranscriptEndAnchor {
  readonly row: Element;
  readonly contentTop: number;
}

export interface ScrollAnchorSnapshot {
  /** Set when older rows are about to fill in above a transcript resting at its end. */
  readonly end?: TranscriptEndAnchor | null;
  readonly candidates: readonly ScrollAnchorCandidate[];
  readonly scrollTop: number;
  readonly maxScrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export interface ScrollAnchorCompensationResult {
  readonly compensated: boolean;
  readonly matched: boolean;
  readonly clampedAtBound: boolean;
  /** The candidate that was found and used. */
  readonly candidate?: ScrollAnchorCandidate;
}

const MAX_ANCHOR_CANDIDATES = 6;
const SLIVER_THRESHOLD_PX = 12;

const INTRA_ROW_BLOCK_SELECTOR = [
  "p",
  "pre",
  "figure",
  "blockquote",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "tr",
  "hr",
  "details",
  ".chat-code",
  ".chat-media-card",
  ".chat-html-card",
  ".chat-web-preview-card",
  ".dokod-inline-card",
  ".dokod-deliverable-card",
  "[data-chat-attachment]",
].join(", ");

function escapeAttrValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

/**
 * Returns the row's untransformed layout top relative to viewport top so active
 * WAAPI `translate` animations from ConversationMessagesInsertFlipBoundary never pollute
 * layout-anchor measurements.
 */
export function resolveRowLayoutOffset(
  rowEl: HTMLElement,
  listEl: HTMLElement,
  listRectTop: number,
  vpRectTop: number,
  rect: DOMRect,
): { readonly top: number; readonly bottom: number } {
  if (rowEl.offsetParent === listEl) {
    const top = listRectTop + rowEl.offsetTop - vpRectTop;
    return { top, bottom: top + rowEl.offsetHeight };
  }
  return { top: rect.top - vpRectTop, bottom: rect.bottom - vpRectTop };
}

function isElementInEnteringSubtree(
  el: HTMLElement,
  boundary: HTMLElement,
): boolean {
  let node: HTMLElement | null = el;
  while (node && node !== boundary) {
    const ds = node.dataset;
    if (
      ds &&
      (ds.chatTailEnter !== undefined ||
        ds.hydratedTailEnter !== undefined ||
        ds.chatInsertMotion !== undefined)
    ) {
      return true;
    }
    node = node.parentElement ?? null;
  }
  return false;
}

/**
 * When the reading row spans across the viewport's top edge (user is reading
 * mid-reply), capture the first visible block-level content descendant inside
 * the row so intra-row reflows above the reading line (image loads, charts,
 * async cards, column-width wrapping) are also compensated even though the
 * outer row's top is above the fold.
 */
function captureIntraRowAnchor(
  rowEl: HTMLElement,
  rowRectTop: number,
  rowLayoutTop: number,
  rowLayoutBottom: number,
  viewportHeight: number,
): IntraRowAnchor | undefined {
  if (rowLayoutTop >= -1) return undefined;
  const visibleBottom = Math.min(viewportHeight, rowLayoutBottom);
  if (visibleBottom <= 1) return undefined;
  const blocks = rowEl.querySelectorAll<HTMLElement>(INTRA_ROW_BLOCK_SELECTOR);
  let intersectingFallback: IntraRowAnchor | undefined;
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    if (isElementInEnteringSubtree(block, rowEl)) continue;
    const blockRect = block.getBoundingClientRect();
    if (blockRect.height <= 0 && blockRect.width <= 0) continue;
    const blockTop = rowLayoutTop + (blockRect.top - rowRectTop);
    const blockBottom = blockTop + blockRect.height;
    if (blockBottom <= 1) continue;
    if (blockTop >= visibleBottom - 1) {
      if (intersectingFallback) break;
      continue;
    }
    if (blockTop >= -1) {
      return { element: block, offsetFromViewportTop: blockTop };
    }
    if (!intersectingFallback) {
      intersectingFallback = { element: block, offsetFromViewportTop: blockTop };
    }
  }
  return intersectingFallback;
}

/**
 * Captures the first visible message inside a row so anchor compensation still
 * finds the reader's place if a settled tool-group row changes its key after
 * newer tools are appended to its tail.
 */
function captureMessageAnchor(
  rowEl: HTMLElement,
  rowRectTop: number,
  rowLayoutTop: number,
  rowLayoutBottom: number,
  viewportHeight: number,
): MessageRowAnchor | undefined {
  const visibleBottom = Math.min(viewportHeight, rowLayoutBottom);
  if (visibleBottom <= 1) return undefined;
  const nodes = rowEl.querySelectorAll<HTMLElement>("[data-chat-message]");
  let intersectingFallback: MessageRowAnchor | undefined;
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    const messageId = node.dataset?.chatMessage;
    if (!messageId || isElementInEnteringSubtree(node, rowEl)) continue;
    const nodeRect = node.getBoundingClientRect();
    if (nodeRect.height <= 0 && nodeRect.width <= 0) continue;
    const nodeTop = rowLayoutTop + (nodeRect.top - rowRectTop);
    const nodeBottom = nodeTop + nodeRect.height;
    if (nodeBottom <= 1) continue;
    if (nodeTop >= visibleBottom - 1) {
      if (intersectingFallback) break;
      continue;
    }
    if (nodeTop >= -1) {
      return { messageId, offsetFromViewportTop: nodeTop };
    }
    if (!intersectingFallback) {
      intersectingFallback = { messageId, offsetFromViewportTop: nodeTop };
    }
  }
  return intersectingFallback;
}

export function captureScrollAnchorSnapshot(
  listEl: HTMLElement,
  viewport: HTMLElement,
): ScrollAnchorSnapshot | null {
  if (viewport.clientHeight <= 0) return null;
  const vpRect = viewport.getBoundingClientRect();
  if (vpRect.height <= 0) return null;
  const listRectTop = listEl.getBoundingClientRect().top;

  const rows = listEl.querySelectorAll<HTMLElement>(":scope > [data-row-key]");
  const rowCount = rows.length;
  if (rowCount === 0) return null;

  // Binary search by untransformed layout offset to jump straight to the first
  // visible row in O(log N) instead of calling getBoundingClientRect() on every
  // offscreen row above the fold.
  let lo = 0;
  let hi = rowCount;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const rowEl = rows[mid]!;
    const bottom =
      rowEl.offsetParent === listEl
        ? listRectTop + rowEl.offsetTop + rowEl.offsetHeight - vpRect.top
        : rowEl.getBoundingClientRect().bottom - vpRect.top;
    if (bottom <= 1) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const primary: ScrollAnchorCandidate[] = [];
  const slivers: ScrollAnchorCandidate[] = [];
  let firstFallback: ScrollAnchorCandidate | null = null;
  let lastAboveFallback: ScrollAnchorCandidate | null = null;

  if (lo > 0) {
    const aboveEl = rows[lo - 1]!;
    const aboveKey = aboveEl.dataset.rowKey;
    if (aboveKey) {
      const aboveTop =
        aboveEl.offsetParent === listEl
          ? listRectTop + aboveEl.offsetTop - vpRect.top
          : aboveEl.getBoundingClientRect().top - vpRect.top;
      lastAboveFallback = { key: aboveKey, offsetFromViewportTop: aboveTop };
      firstFallback = lastAboveFallback;
    }
  }

  const startIdx = Math.max(0, lo - 1);
  for (let i = startIdx; i < rowCount; i += 1) {
    const rowEl = rows[i]!;
    const key = rowEl.dataset.rowKey;
    if (!key) continue;
    const rect = rowEl.getBoundingClientRect();
    if (rect.height <= 0 && rect.width <= 0) continue;

    const layout = resolveRowLayoutOffset(rowEl, listEl, listRectTop, vpRect.top, rect);
    const offsetFromViewportTop = layout.top;
    if (!firstFallback) {
      firstFallback = { key, offsetFromViewportTop };
    }
    if (layout.bottom <= 1) {
      lastAboveFallback = { key, offsetFromViewportTop };
      continue;
    }
    if (layout.top >= vpRect.height - 1) {
      if (primary.length > 0 || slivers.length > 0) break;
      continue;
    }

    const isSliver = layout.top < 0 && layout.bottom <= SLIVER_THRESHOLD_PX;
    const isAnimating =
      rowEl.dataset.chatInsertMotion !== undefined ||
      rowEl.dataset.chatTailEnter !== undefined ||
      rowEl.dataset.hydratedTailEnter !== undefined;
    if (isSliver || isAnimating) {
      if (slivers.length < MAX_ANCHOR_CANDIDATES) {
        slivers.push({ key, offsetFromViewportTop });
      }
    } else {
      const intraRow =
        primary.length === 0 && layout.top < -1
          ? captureIntraRowAnchor(
              rowEl,
              rect.top,
              layout.top,
              layout.bottom,
              vpRect.height,
            )
          : undefined;
      const messageAnchor = captureMessageAnchor(
        rowEl,
        rect.top,
        layout.top,
        layout.bottom,
        vpRect.height,
      );
      primary.push({
        key,
        offsetFromViewportTop,
        ...(intraRow ? { intraRow } : {}),
        ...(messageAnchor ? { messageAnchor } : {}),
      });
      if (primary.length >= MAX_ANCHOR_CANDIDATES) break;
    }
  }

  const candidates: ScrollAnchorCandidate[] = [];
  for (const candidate of primary) {
    if (candidates.length >= MAX_ANCHOR_CANDIDATES) break;
    candidates.push(candidate);
  }
  for (const candidate of slivers) {
    if (candidates.length >= MAX_ANCHOR_CANDIDATES) break;
    candidates.push(candidate);
  }
  if (candidates.length === 0) {
    let fallback = lastAboveFallback ?? firstFallback;
    if (!fallback && startIdx > 0) {
      const firstRow = rows[0];
      const firstKey = firstRow?.dataset.rowKey;
      if (firstRow && firstKey) {
        const rect = firstRow.getBoundingClientRect();
        if (rect.height > 0 || rect.width > 0) {
          const layout = resolveRowLayoutOffset(firstRow, listEl, listRectTop, vpRect.top, rect);
          fallback = { key: firstKey, offsetFromViewportTop: layout.top };
        }
      }
    }
    if (fallback) candidates.push(fallback);
  }
  if (candidates.length === 0) return null;

  const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  return {
    candidates,
    scrollTop: viewport.scrollTop,
    maxScrollTop,
    scrollHeight: viewport.scrollHeight,
    clientHeight: viewport.clientHeight,
  };
}

function readContentTop(row: Element, viewport: HTMLElement): number {
  return row.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
}

export function captureEndAnchor(
  listEl: HTMLElement,
  viewport: HTMLElement,
): TranscriptEndAnchor | null {
  const row = listEl.lastElementChild;
  if (!row || viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > 1) return null;
  // A dialog scaling in or out reports scaled distances.
  if (Math.abs(viewport.getBoundingClientRect().height - viewport.offsetHeight) > 1) return null;
  return { row, contentTop: readContentTop(row, viewport) };
}

/**
 * Keeps the end in place after rows were added above it. Rows have fractional heights but the end
 * is a whole scroll offset, so less than a pixel of padding above the first row makes up the rest.
 */
export function keepEndAfterPrepend(
  listEl: HTMLElement,
  viewport: HTMLElement,
  end: TranscriptEndAnchor,
): boolean {
  if (!end.row.isConnected) return false;
  const added = readContentTop(end.row, viewport) - end.contentTop;
  const padding = Number.parseFloat(listEl.style.paddingTop) || 0;
  // Layout works in 1/64 px. Replacing the padding each time keeps the steps from adding up.
  const sixtyFourths = Math.round((padding - added) * 64) % 64;
  const nextPadding = (sixtyFourths < 0 ? sixtyFourths + 64 : sixtyFourths) / 64;
  if (nextPadding !== padding) listEl.style.paddingTop = `${nextPadding}px`;
  viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight;
  return true;
}

/**
 * Captures after a compensation, keeping the anchor it used in first place. That anchor can
 * leave the viewport when its row gets shorter; picking another one then would keep the next
 * width change from bringing the reader back to the same spot.
 */
export function recaptureScrollAnchorSnapshot(
  listEl: HTMLElement,
  viewport: HTMLElement,
  result: ScrollAnchorCompensationResult,
): ScrollAnchorSnapshot | null {
  const fresh = captureScrollAnchorSnapshot(listEl, viewport);
  const used = result.candidate;
  if (!fresh || !used || result.clampedAtBound) return fresh;
  const same = fresh.candidates.find((candidate) => candidate.key === used.key);
  return {
    ...fresh,
    candidates: [
      same ? { ...same, intraRow: used.intraRow } : used,
      ...fresh.candidates.filter((candidate) => candidate !== same),
    ],
  };
}

export function compensateFromSnapshot(
  listEl: HTMLElement,
  viewport: HTMLElement,
  snapshot: ScrollAnchorSnapshot,
): ScrollAnchorCompensationResult {
  if (viewport.clientHeight <= 0) {
    return { compensated: false, matched: false, clampedAtBound: false };
  }
  const vpRect = viewport.getBoundingClientRect();
  if (vpRect.height <= 0) {
    return { compensated: false, matched: false, clampedAtBound: false };
  }
  const listRectTop = listEl.getBoundingClientRect().top;

  let newOffset: number | null = null;
  let desiredOffset: number | null = null;
  let used: ScrollAnchorCandidate | undefined;
  for (const candidate of snapshot.candidates) {
    const selector = `:scope > [data-row-key="${escapeAttrValue(candidate.key)}"]`;
    const el = listEl.querySelector<HTMLElement>(selector);
    if (el) {
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 || rect.width > 0) {
        const rowLayoutTop = resolveRowLayoutOffset(
          el,
          listEl,
          listRectTop,
          vpRect.top,
          rect,
        ).top;
        newOffset = rowLayoutTop;
        desiredOffset = candidate.offsetFromViewportTop;
        used = candidate;

        const intra = candidate.intraRow;
        if (
          intra &&
          intra.element.isConnected &&
          (typeof el.contains !== "function" || el.contains(intra.element)) &&
          !isElementInEnteringSubtree(intra.element, el)
        ) {
          const blockRect = intra.element.getBoundingClientRect();
          if (blockRect.height > 0 || blockRect.width > 0) {
            newOffset = rowLayoutTop + (blockRect.top - rect.top);
            desiredOffset = intra.offsetFromViewportTop;
          }
        }
        break;
      }
    }

    // If this row's key changed (e.g., a settled tool group grew), try its
    // captured message ID immediately before falling through to lower candidates.
    const anchor = candidate.messageAnchor;
    if (!anchor) continue;
    const msgEl = listEl.querySelector<HTMLElement>(
      `[data-chat-message="${escapeAttrValue(anchor.messageId)}"]`,
    );
    if (!msgEl || isElementInEnteringSubtree(msgEl, listEl)) continue;
    const msgRect = msgEl.getBoundingClientRect();
    if (msgRect.height <= 0 && msgRect.width <= 0) continue;
    let rowEl: HTMLElement | null = msgEl;
    while (rowEl && rowEl.parentElement !== listEl) {
      rowEl = rowEl.parentElement;
    }
    if (rowEl) {
      const rowRect = rowEl.getBoundingClientRect();
      const rowLayoutTop = resolveRowLayoutOffset(
        rowEl,
        listEl,
        listRectTop,
        vpRect.top,
        rowRect,
      ).top;
      newOffset = rowLayoutTop + (msgRect.top - rowRect.top);
    } else {
      newOffset = msgRect.top - vpRect.top;
    }
    desiredOffset = anchor.offsetFromViewportTop;
    used = candidate;
    break;
  }

  if (newOffset === null || desiredOffset === null) {
    return { compensated: false, matched: false, clampedAtBound: false };
  }

  const drift = newOffset - desiredOffset;
  if (Math.abs(drift) <= 0.5) {
    return { compensated: false, matched: true, clampedAtBound: false };
  }

  const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  const beforeTop = viewport.scrollTop;
  const desiredTop = beforeTop + drift;
  const nextTop = Math.max(0, Math.min(maxScrollTop, desiredTop));
  const clampedAtBound = Math.abs(nextTop - desiredTop) > 0.5;
  if (Math.abs(nextTop - beforeTop) > 0.5) {
    viewport.scrollTop = nextTop;
    const actuallyMoved = Math.abs(viewport.scrollTop - beforeTop) > 0.25;
    return { compensated: actuallyMoved, matched: true, clampedAtBound, candidate: used };
  }
  return { compensated: false, matched: true, clampedAtBound, candidate: used };
}
