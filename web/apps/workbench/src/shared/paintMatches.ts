export const SEARCH_MATCH_NAME = "search-match";
export const SEARCH_MATCH_ACTIVE_NAME = "search-match-active";
export const SEARCH_MATCH_EXCLUDE_SELECTOR = '[data-search-match-exclude="true"]';

function isExcludedSearchNode(node: Node): boolean {
  const parent = node.parentElement;
  return Boolean(parent?.closest(SEARCH_MATCH_EXCLUDE_SELECTOR));
}

export interface PaintMatchesOptions {
  /** Optional message ID whose matches receive the stronger `search-match-active` highlight. */
  readonly activeMessageId?: string;
}

interface HighlightContribution {
  readonly all: readonly Range[];
  readonly active: readonly Range[];
}

/** Shared document-level highlight layers so split panes and previews never overwrite each other. */
const highlightLayers = new Map<symbol, HighlightContribution>();

function syncHighlightRegistry(): void {
  const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
  if (typeof Highlight === "undefined" || !registry) return;
  const allRanges: Range[] = [];
  const activeRanges: Range[] = [];
  for (const layer of highlightLayers.values()) {
    allRanges.push(...layer.all);
    activeRanges.push(...layer.active);
  }
  if (allRanges.length > 0) {
    registry.set(SEARCH_MATCH_NAME, new Highlight(...allRanges));
  } else {
    registry.delete(SEARCH_MATCH_NAME);
  }
  if (activeRanges.length > 0) {
    const active = new Highlight(...activeRanges);
    active.priority = 1;
    registry.set(SEARCH_MATCH_ACTIVE_NAME, active);
  } else {
    registry.delete(SEARCH_MATCH_ACTIVE_NAME);
  }
}

/**
 * Contributes highlight ranges to the shared `search-match` / `search-match-active` registry.
 * The returned cleanup removes only this caller's contribution and preserves all other layers.
 */
export function paintHighlightLayer(
  all: readonly Range[],
  active: readonly Range[] = [],
): () => void {
  const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
  if (typeof Highlight === "undefined" || !registry) return () => undefined;
  const token = Symbol("search-highlight-layer");
  highlightLayers.set(token, { all, active });
  syncHighlightRegistry();
  return () => {
    if (!highlightLayers.delete(token)) return;
    syncHighlightRegistry();
  };
}

interface LowercaseOffsetMap {
  readonly lowered: string;
  readonly toOrigStart: readonly number[] | null;
  readonly toOrigEnd: readonly number[] | null;
}

/**
 * Builds a lowercase search string paired with exact UTF-16 code-unit mappings back to `source`.
 * Uses full-string `toLowerCase()` whenever UTF-16 length is preserved (handling ASCII, CJK, and
 * context-sensitive forms such as Greek final sigma `ΟΣ` -> `ος`), and falls back to per-code-point
 * mapping to protect DOM `Range` creation from `IndexSizeError` on Unicode case expansions such as
 * `"İ"` (`\u0130`, 1 code unit) -> `"i\u0307"` (2 code units).
 */
function buildLowercaseOffsetMap(source: string): LowercaseOffsetMap {
  const fullLowered = source.toLowerCase();
  if (fullLowered.length === source.length) {
    return {
      lowered: fullLowered,
      toOrigStart: null,
      toOrigEnd: null,
    };
  }
  let lowered = "";
  const toOrigStart: number[] = [];
  const toOrigEnd: number[] = [];
  for (let i = 0; i < source.length; ) {
    const cp = source.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const origEnd = i + step;
    const piece = source.slice(i, origEnd).toLowerCase();
    lowered += piece;
    for (let j = 0; j < piece.length; j += 1) {
      toOrigStart.push(i);
      toOrigEnd.push(origEnd);
    }
    i = origEnd;
  }
  return { lowered, toOrigStart, toOrigEnd };
}

/**
 * Finds all case-insensitive occurrences of `terms` in `source`, returning safe UTF-16
 * `[start, end]` offsets clamped to `[0, source.length]`.
 */
export function findTextMatchRanges(
  source: string,
  terms: readonly string[],
): Array<[number, number]> {
  if (!source || !terms.length) return [];
  const loweredTerms = terms.map((term) => term.toLowerCase()).filter(Boolean);
  if (!loweredTerms.length) return [];

  const { lowered, toOrigStart, toOrigEnd } = buildLowercaseOffsetMap(source);
  const ranges: Array<[number, number]> = [];
  const maxLen = source.length;

  for (const term of loweredTerms) {
    for (
      let at = lowered.indexOf(term);
      at >= 0;
      at = lowered.indexOf(term, at + term.length)
    ) {
      const endInLower = at + term.length;
      const rawStart = toOrigStart ? toOrigStart[at] : at;
      const rawEnd = toOrigEnd ? toOrigEnd[endInLower - 1] : endInLower;
      if (rawStart === undefined || rawEnd === undefined) continue;
      const start = Math.max(0, Math.min(maxLen, rawStart));
      const end = Math.max(start, Math.min(maxLen, rawEnd));
      if (end > start) {
        ranges.push([start, end]);
      }
    }
  }
  return ranges;
}

function collectTermRanges(root: HTMLElement, loweredTerms: readonly string[]): Range[] {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (isExcludedSearchNode(node)) continue;
    const raw = node.textContent ?? "";
    if (!raw) continue;
    const offsets = findTextMatchRanges(raw, loweredTerms);
    for (const [start, end] of offsets) {
      if (start < 0 || end <= start || end > raw.length) continue;
      try {
        const range = new Range();
        range.setStart(node, start);
        range.setEnd(node, end);
        ranges.push(range);
      } catch {
        // Ignore stale or invalid DOM text-node offsets cleanly.
      }
    }
  }
  return ranges;
}

/**
 * Paints every occurrence of the terms under `root` with the native highlight registry.
 * When `options.activeMessageId` is provided, occurrences inside that message row also receive
 * `search-match-active` for clear current-hit emphasis. Browsers without `CSS.highlights`
 * degrade cleanly with no highlight.
 */
export function paintMatches(
  root: HTMLElement,
  terms: readonly string[],
  options?: PaintMatchesOptions,
): () => void {
  const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
  if (typeof Highlight === "undefined" || !registry || !terms.length) return () => undefined;
  const lowered = terms.map((term) => term.toLowerCase()).filter(Boolean);
  if (!lowered.length) return () => undefined;

  const ranges = collectTermRanges(root, lowered);
  let activeRanges: Range[] = [];
  const activeId = options?.activeMessageId?.trim();
  if (activeId) {
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(activeId)
        : activeId.replace(/["\\]/g, "\\$&");
    const activeRow =
      root.querySelector<HTMLElement>(`[data-chat-message="${escaped}"]`) ??
      root.querySelector<HTMLElement>(`[data-chat-attachment="${escaped}"]`);
    if (activeRow) {
      activeRanges = collectTermRanges(activeRow, lowered);
    }
  }
  if (!ranges.length && !activeRanges.length) return () => undefined;
  return paintHighlightLayer(ranges, activeRanges);
}

/** The first painted occurrence's element, for scrolling the preview or conversation to the hit. */
export function firstMatchElement(root: HTMLElement, terms: readonly string[]): Element | null {
  const lowered = terms.map((term) => term.toLowerCase()).filter(Boolean);
  if (!lowered.length) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (isExcludedSearchNode(node)) continue;
    const raw = node.textContent ?? "";
    if (raw && findTextMatchRanges(raw, lowered).length > 0) return node.parentElement;
  }
  return null;
}
