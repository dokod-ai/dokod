const EXCLUDED_QUOTE_ANCESTOR_SELECTOR = [
  '[data-agent-annotation-exclude="true"]',
  '[data-search-match-exclude="true"]',
  ".chat-inline-choices-wrap",
  ".chat-choice-highlight-overlay",
  "pre",
  "button",
  "script",
  "style",
  "noscript",
  "template",
  "svg",
].join(", ");

export const BLOCK_GROUP_SELECTOR =
  'p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, div[role="paragraph"]';

const MAX_QUOTE_MATCHES = 8;
const LINE_MERGE_VERTICAL_TOLERANCE_PX = 8;
const HIGHLIGHT_HORIZONTAL_PAD_PX = 3;
const MAX_SINGLE_LINE_RECT_HEIGHT_PX = 48;
const LINE_STAGGER_DELAY_MS = 45;
const COLLAPSE_FADE_GUARD_PX = 24;
const VIEWPORT_VISIBILITY_MARGIN_PX = 8;

export type ChoiceHighlightPlacement = "visible" | "folded" | "above" | "below";

export interface ChoiceHighlightLine {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly delayMs: number;
  readonly seed: number;
}

export interface ScrollViewportBounds {
  readonly viewport: HTMLElement | null;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
}

export interface ChoiceHighlightMeasurement {
  readonly lines: readonly ChoiceHighlightLine[];
  readonly placement: ChoiceHighlightPlacement;
  readonly firstRangeTopInHost: number | null;
  readonly viewportBounds: ScrollViewportBounds | null;
}

export interface HighlighterFiberStop {
  readonly offset: number;
  readonly opacity: number;
}

export interface HighlighterStrokeGeometry {
  readonly first: string;
  readonly second: string;
  readonly fibers: readonly HighlighterFiberStop[];
  readonly dry: readonly string[];
  readonly bristles: readonly string[];
}

export interface HandDrawnArrowGeometry {
  readonly shaft: string;
  readonly barbs: readonly [string, string];
  readonly strokeWidth: number;
}

interface TextSlot {
  readonly node: Text;
  readonly offset: number;
}

interface NormalizedSegment {
  readonly text: string;
  readonly slots: readonly TextSlot[];
}

interface BlockTextRun {
  readonly node: Text;
  readonly text: string;
}

/**
 * Strips common inline Markdown markers when an agent accidentally copies raw
 * Markdown syntax into a choice `quote` instead of rendered plain text.
 */
export function stripInlineMarkdownForQuote(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__|~~)(.*?)\1/g, "$2")
    .replace(/(^|[^\w*])\*([^*]+)\*(?=[^\w*]|$)/g, "$1$2")
    .replace(/(^|[^\w_])_([^_]+)_(?=[^\w_]|$)/g, "$1$2");
}

function normalizePunctuationChar(ch: string): string {
  switch (ch) {
    case "“":
    case "”":
    case "‘":
    case "’":
    case "「":
    case "」":
    case "『":
    case "』":
    case "《":
    case "》":
    case '"':
    case "'":
      return "";
    case "，":
      return ",";
    case "。":
      return ".";
    case "？":
      return "?";
    case "！":
      return "!";
    case "：":
      return ":";
    case "；":
      return ";";
    case "（":
      return "(";
    case "）":
      return ")";
    case "—":
    case "–":
      return "-";
    default:
      return ch;
  }
}

function normalizeRuns(
  runs: readonly BlockTextRun[],
  loosePunctuation: boolean,
): NormalizedSegment {
  let out = "";
  const slots: TextSlot[] = [];
  let prevWasSpace = true;

  for (const run of runs) {
    const raw = run.text;
    for (let i = 0; i < raw.length; ) {
      const cp = raw.codePointAt(i)!;
      const step = cp > 0xffff ? 2 : 1;
      const chunk = raw.slice(i, i + step);
      if (/\s/.test(chunk)) {
        if (!loosePunctuation && !prevWasSpace && out.length > 0) {
          out += " ";
          slots.push({ node: run.node, offset: i });
          prevWasSpace = true;
        }
        i += step;
        continue;
      }

      const mapped = loosePunctuation ? normalizePunctuationChar(chunk) : chunk;
      if (!mapped) {
        i += step;
        continue;
      }
      const lowered = mapped.toLowerCase();
      for (let j = 0; j < lowered.length; j += 1) {
        out += lowered[j];
        slots.push({ node: run.node, offset: i });
      }
      prevWasSpace = false;
      i += step;
    }
  }

  while (out.endsWith(" ")) {
    out = out.slice(0, -1);
    slots.pop();
  }
  return { text: out, slots };
}

function normalizeNeedle(quote: string, loosePunctuation: boolean): string {
  const cleaned = loosePunctuation ? stripInlineMarkdownForQuote(quote) : quote;
  let out = "";
  let prevWasSpace = true;
  for (let i = 0; i < cleaned.length; ) {
    const cp = cleaned.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const chunk = cleaned.slice(i, i + step);
    if (/\s/.test(chunk)) {
      if (!loosePunctuation && !prevWasSpace && out.length > 0) {
        out += " ";
        prevWasSpace = true;
      }
      i += step;
      continue;
    }
    const mapped = loosePunctuation ? normalizePunctuationChar(chunk) : chunk;
    if (!mapped) {
      i += step;
      continue;
    }
    out += mapped.toLowerCase();
    prevWasSpace = false;
    i += step;
  }
  return out.trim();
}

function collectBlockGroups(root: HTMLElement): BlockTextRun[][] {
  const groups = new Map<Element, BlockTextRun[]>();
  const ordered: BlockTextRun[][] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const textNode = node as Text;
    const raw = textNode.textContent ?? "";
    if (!raw) continue;
    const parent = textNode.parentElement;
    if (!parent || parent.closest(EXCLUDED_QUOTE_ANCESTOR_SELECTOR)) continue;

    const block = parent.closest(BLOCK_GROUP_SELECTOR) ?? root;
    const owner = root.contains(block) ? block : root;
    let list = groups.get(owner);
    if (!list) {
      list = [];
      groups.set(owner, list);
      ordered.push(list);
    }
    list.push({ node: textNode, text: raw });
  }
  return ordered;
}

function slotCharStep(node: Text, offset: number): number {
  const raw = node.textContent ?? "";
  if (offset < 0 || offset >= raw.length) return 0;
  const cp = raw.codePointAt(offset);
  return cp !== undefined && cp > 0xffff ? 2 : 1;
}

function findRangesInGroups(
  groups: readonly BlockTextRun[][],
  quote: string,
  loosePunctuation: boolean,
): Range[] {
  const needle = normalizeNeedle(quote, loosePunctuation);
  if (needle.length < 2) return [];

  const ranges: Range[] = [];
  for (const runs of groups) {
    if (ranges.length >= MAX_QUOTE_MATCHES) break;
    const { text, slots } = normalizeRuns(runs, loosePunctuation);
    if (!text || text.length < needle.length) continue;

    for (
      let at = text.indexOf(needle);
      at >= 0 && ranges.length < MAX_QUOTE_MATCHES;
      at = text.indexOf(needle, at + needle.length)
    ) {
      const startSlot = slots[at];
      const endSlot = slots[at + needle.length - 1];
      if (!startSlot || !endSlot) continue;
      const endOffset = endSlot.offset + slotCharStep(endSlot.node, endSlot.offset);
      try {
        const range = document.createRange();
        range.setStart(startSlot.node, startSlot.offset);
        range.setEnd(
          endSlot.node,
          Math.min(endOffset, endSlot.node.textContent?.length ?? endOffset),
        );
        if (!range.collapsed) {
          ranges.push(range);
        }
      } catch {
        // Ignore stale text offsets when DOM mutates mid-hover.
      }
    }
  }
  return ranges;
}

/**
 * Resolves a choice `quote` to DOM `Range`s within `root`, supporting matches
 * that span inline elements (`<strong>`, `<code>`, `<a>`) while never crossing
 * block boundaries or touching code blocks and excluded chrome.
 */
export function resolveChoiceQuoteRanges(
  root: HTMLElement,
  quote: string,
): Range[] {
  const trimmed = quote.trim();
  if (trimmed.length < 2) return [];
  const groups = collectBlockGroups(root);
  if (groups.length === 0) return [];

  const exact = findRangesInGroups(groups, trimmed, false);
  if (exact.length > 0) return exact;
  return findRangesInGroups(groups, trimmed, true);
}

/** Media cards carry file names, states and actions as text that is not part of the reply. */
const MEDIA_SELECTOR = [
  ".chat-image-card",
  ".chat-media-card",
  ".chat-html-card",
  '.chat-image-thumb:not([data-badge="true"])',
  ".chat-media-loading",
  ".chat-media-error",
  "[data-inline-html]",
].join(", ");
const IMAGE_SELECTOR = [
  ".chat-image-card",
  ".chat-image-thumb",
  '[data-media-kind="image"]',
  ".chat-media-error",
].join(", ");

/** An image has an `artifactId` or a `src`, or neither while its file is not available. */
export type ChoiceQuoteMedia =
  | {
      readonly kind: "image";
      readonly artifactId?: string;
      readonly src?: string;
      readonly failed: boolean;
    }
  | { readonly kind: "file"; readonly name: string };

/** The quoted sentence with the sentence, image or file on either side of it. */
export interface ChoiceQuoteExcerpt {
  readonly before: string | ChoiceQuoteMedia;
  readonly quote: string;
  readonly after: string | ChoiceQuoteMedia;
}

const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });

function splitSentences(text: string): string[] {
  return Array.from(sentenceSegmenter.segment(text), ({ segment }) => segment.trim()).filter(
    Boolean,
  );
}

function readMedia(element: HTMLElement): ChoiceQuoteMedia | null {
  if (element.matches(IMAGE_SELECTOR)) {
    return {
      kind: "image",
      artifactId: element.dataset.imageArtifact,
      src: element.querySelector("img.chat-markdown-img")?.getAttribute("src") ?? undefined,
      failed: element.dataset.failed === "true" || element.matches(".chat-media-error"),
    };
  }
  const name = element
    .querySelector(".dokod-artifact-card-footer__name, .chat-html-title")
    ?.textContent?.trim();
  return name ? { kind: "file", name } : null;
}

const isBefore = (a: Node, b: Node) =>
  Boolean(a.compareDocumentPosition(b) & a.DOCUMENT_POSITION_FOLLOWING);

/**
 * Reads the sentence of `range` and its neighbours, which come from the blocks next to it
 * when the quote starts or ends its own. An image or file closer to the quote than the
 * neighbouring sentence takes its place.
 */
export function readChoiceQuoteExcerpt(
  root: HTMLElement,
  range: Range,
): ChoiceQuoteExcerpt | null {
  const mediaOf = (node: Node) => node.parentElement?.closest(MEDIA_SELECTOR) ?? null;
  const quotedMedia = mediaOf(range.startContainer);
  const blocks = collectBlockGroups(root)
    .map((runs) =>
      runs.filter((run) => {
        const media = mediaOf(run.node);
        return !media || media === quotedMedia;
      }),
    )
    .filter((runs) => runs.some((run) => run.text.trim()));
  const index = blocks.findIndex((runs) =>
    runs.some((run) => run.node === range.startContainer),
  );
  const runs = blocks[index];
  if (!runs) return null;

  const textOf = (block: readonly BlockTextRun[] | undefined) =>
    (block ?? []).map((run) => run.text).join("").replace(/\s+/g, " ");
  const offsetOf = (node: Node, offset: number) => {
    const at = runs.findIndex((run) => run.node === node);
    return runs.slice(0, at).reduce((sum, run) => sum + run.text.length, offset);
  };
  const text = runs.map((run) => run.text).join("");
  const start = offsetOf(range.startContainer, range.startOffset);
  const quoteEnd = offsetOf(range.endContainer, range.endOffset);
  // A quote often leaves out the mark that closes its sentence.
  const closing = /^(?:[。！!？?；;…”’」』》）)]+|\.(?=\s|$))/.exec(text.slice(quoteEnd))?.[0] ?? "";
  const end = quoteEnd + closing.length;
  const clean = (part: string) => part.replace(/\s+/g, " ");

  const media = Array.from(root.querySelectorAll<HTMLElement>(MEDIA_SELECTOR)).filter(
    (element) => !mediaOf(element) && !element.contains(range.startContainer),
  );
  /** The media between the quote and the text next to it, closest to the quote first. */
  const adjacentMedia = (side: "before" | "after", neighbour: Node | undefined) => {
    const between =
      side === "before"
        ? media
            .filter(
              (element) =>
                isBefore(element, range.startContainer) &&
                (!neighbour || isBefore(neighbour, element)),
            )
            .reverse()
        : media.filter(
            (element) =>
              isBefore(range.endContainer, element) &&
              (!neighbour || isBefore(element, neighbour)),
          );
    for (const element of between) {
      const found = readMedia(element);
      if (found) return found;
    }
    return null;
  };
  const nodeAt = (offset: number) => {
    let runEnd = 0;
    return runs.find((run) => (runEnd += run.text.length) > offset)?.node;
  };
  const hasText = (run: BlockTextRun) => Boolean(run.text.trim());

  const textBefore = text.slice(0, start).trimEnd();
  const ownBefore = splitSentences(clean(textBefore)).at(-1);
  const beforeNode = ownBefore
    ? nodeAt(textBefore.length - 1)
    : blocks[index - 1]?.findLast(hasText)?.node;
  const textAfter = text.slice(end).replace(/^[\s，,、：:]+/, "");
  const ownAfter = splitSentences(clean(textAfter))[0];
  const afterNode = ownAfter
    ? nodeAt(text.length - textAfter.length)
    : blocks[index + 1]?.find(hasText)?.node;

  return {
    before:
      adjacentMedia("before", beforeNode) ??
      ownBefore ??
      splitSentences(textOf(blocks[index - 1])).at(-1) ??
      "",
    quote: clean(text.slice(start, end)).trim(),
    after:
      adjacentMedia("after", afterNode) ??
      ownAfter ??
      splitSentences(textOf(blocks[index + 1]))[0] ??
      "",
  };
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getCollapsedClipRect(root: HTMLElement): DOMRect | null {
  const viewport = root.querySelector<HTMLElement>(
    '.chat-markdown-collapsible[data-collapsed="true"] .chat-markdown-collapsible__viewport',
  );
  if (!viewport) return null;
  const rect = viewport.getBoundingClientRect();
  return rect.height > 0 && rect.width > 0 ? rect : null;
}

export function measureScrollViewportBounds(
  root: HTMLElement,
): ScrollViewportBounds | null {
  const scrollViewport = root.closest<HTMLElement>(".chat-viewport");
  if (scrollViewport) {
    const vpRect = scrollViewport.getBoundingClientRect();
    if (vpRect.width <= 0 || vpRect.height <= 0) return null;
    const computed =
      typeof window !== "undefined" ? window.getComputedStyle(scrollViewport) : null;
    const scrollPadTop = computed
      ? Number.parseFloat(computed.scrollPaddingTop) || 0
      : 0;
    const dockEl =
      scrollViewport.parentElement?.querySelector<HTMLElement>(":scope > .chat-dock") ??
      null;
    const dockOverlap =
      dockEl && dockEl.offsetHeight > 0
        ? Math.max(0, vpRect.bottom - dockEl.getBoundingClientRect().top)
        : 0;
    const top = vpRect.top + scrollPadTop;
    const bottom = Math.max(top, vpRect.bottom - dockOverlap);
    return {
      viewport: scrollViewport,
      left: vpRect.left,
      right: vpRect.right,
      top,
      bottom,
      width: vpRect.width,
    };
  }
  if (typeof window !== "undefined" && window.innerHeight > 0 && window.innerWidth > 0) {
    return {
      viewport: null,
      left: 0,
      right: window.innerWidth,
      top: 0,
      bottom: window.innerHeight,
      width: window.innerWidth,
    };
  }
  return null;
}

/**
 * Measures merged per-line bounding boxes for highlighted ranges relative to
 * `root`, clipping away rects hidden inside a collapsed reply viewport (and its
 * bottom fade mask), and classifies whether the target quote is currently
 * visible, folded, or scrolled above/below the scroll viewport.
 */
export function measureChoiceHighlight(
  root: HTMLElement,
  ranges: readonly Range[],
  seedKey: string,
): ChoiceHighlightMeasurement {
  const hostRect = root.getBoundingClientRect();
  if (hostRect.width <= 0 || hostRect.height <= 0 || ranges.length === 0) {
    return {
      lines: [],
      placement: "visible",
      firstRangeTopInHost: null,
      viewportBounds: null,
    };
  }
  const clipRect = getCollapsedClipRect(root);
  const clipEffectiveBottom = clipRect
    ? Math.max(clipRect.top, clipRect.bottom - COLLAPSE_FADE_GUARD_PX)
    : Infinity;
  const baseSeed = hashSeed(seedKey);

  let rawRectCount = 0;
  let firstRangeTopInHost: number | null = null;
  const lines: Array<{
    key: string;
    x: number;
    y: number;
    width: number;
    height: number;
    delayMs: number;
    seed: number;
  }> = [];

  ranges.forEach((range, rangeIndex) => {
    const startEl =
      range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
    const tableScrollerRect = startEl
      ?.closest(".chat-table-scroll, [data-table-scroller]")
      ?.getBoundingClientRect();

    const perRange: typeof lines = [];
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.width < 1 || rect.height <= 0 || rect.height > MAX_SINGLE_LINE_RECT_HEIGHT_PX) {
        continue;
      }
      rawRectCount += 1;
      if (firstRangeTopInHost === null) {
        firstRangeTopInHost = rect.top - hostRect.top;
      }
      if (clipRect) {
        if (
          rect.bottom <= clipRect.top + 1 ||
          rect.top >= clipEffectiveBottom ||
          rect.bottom > clipEffectiveBottom + 4
        ) {
          continue;
        }
      }
      const leftBound = tableScrollerRect ? tableScrollerRect.left : -Infinity;
      const rightBound = tableScrollerRect ? tableScrollerRect.right : Infinity;
      const clampedLeft = Math.max(rect.left, leftBound);
      const clampedRight = Math.min(rect.right, rightBound);
      if (clampedRight - clampedLeft < 1) continue;

      const x = Math.max(0, clampedLeft - hostRect.left - HIGHLIGHT_HORIZONTAL_PAD_PX);
      const y = rect.top - hostRect.top;
      const right = Math.min(
        hostRect.width,
        clampedRight - hostRect.left + HIGHLIGHT_HORIZONTAL_PAD_PX,
      );
      const bottom = clipRect
        ? Math.min(rect.bottom, clipEffectiveBottom) - hostRect.top
        : rect.bottom - hostRect.top;
      const height = bottom - y;
      if (right - x < 4 || height < 4) continue;

      const merged = perRange.find(
        (existing) =>
          Math.abs(existing.y + existing.height / 2 - (y + bottom) / 2) <
          LINE_MERGE_VERTICAL_TOLERANCE_PX,
      );
      if (merged) {
        const nextLeft = Math.min(merged.x, x);
        const nextRight = Math.max(merged.x + merged.width, right);
        const nextTop = Math.min(merged.y, y);
        const nextBottom = Math.max(merged.y + merged.height, bottom);
        merged.x = nextLeft;
        merged.y = nextTop;
        merged.width = nextRight - nextLeft;
        merged.height = nextBottom - nextTop;
      } else {
        const globalIdx = lines.length + perRange.length;
        perRange.push({
          key: `${rangeIndex}.${perRange.length}`,
          x,
          y,
          width: right - x,
          height,
          delayMs: globalIdx * LINE_STAGGER_DELAY_MS,
          seed: baseSeed + rangeIndex * 97 + perRange.length * 31,
        });
      }
    }
    lines.push(...perRange);
  });

  const viewportBounds = measureScrollViewportBounds(root);
  if (clipRect && rawRectCount > 0 && lines.length === 0) {
    return {
      lines: [],
      placement: "folded",
      firstRangeTopInHost,
      viewportBounds,
    };
  }

  if (lines.length === 0) {
    return {
      lines: [],
      placement: "visible",
      firstRangeTopInHost,
      viewportBounds,
    };
  }

  if (viewportBounds) {
    const visTop = viewportBounds.top + VIEWPORT_VISIBILITY_MARGIN_PX;
    const visBottom = viewportBounds.bottom - VIEWPORT_VISIBILITY_MARGIN_PX;
    const anyVisible = lines.some((line) => {
      const top = hostRect.top + line.y;
      const bottom = top + line.height;
      return bottom > visTop && top < visBottom;
    });
    if (!anyVisible) {
      const firstLine = lines[0]!;
      const firstTop = hostRect.top + firstLine.y;
      const firstBottom = firstTop + firstLine.height;
      const placement: ChoiceHighlightPlacement =
        firstBottom <= visTop ? "above" : firstTop >= visBottom ? "below" : "visible";
      return {
        lines,
        placement,
        firstRangeTopInHost,
        viewportBounds,
      };
    }
  }

  return {
    lines,
    placement: "visible",
    firstRangeTopInHost,
    viewportBounds,
  };
}

/**
 * Measures merged per-line bounding boxes for highlighted ranges relative to
 * `root`, clipping away rects hidden inside a collapsed reply viewport.
 */
export function measureHighlightLines(
  root: HTMLElement,
  ranges: readonly Range[],
  seedKey: string,
): ChoiceHighlightLine[] {
  return [...measureChoiceHighlight(root, ranges, seedKey).lines];
}

function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothQuadPath(points: readonly [number, number][]): string {
  return points
    .slice(1)
    .map(([x, y], index) => {
      const [nx, ny] = points[index + 2] ?? [x, y];
      return `Q${x.toFixed(1)} ${y.toFixed(1)} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)}`;
    })
    .join("");
}

/**
 * Procedurally generates Amp-style marker stroke geometry (dual offset passes,
 * fiber gradient stops, trailing dry-ink mask cuts, and end-of-stroke bristles)
 * deterministically from `seed`.
 */
export function buildHighlighterStrokeGeometry(
  width: number,
  height: number,
  seed: number,
): HighlighterStrokeGeometry {
  const rng = mulberry32(seed);
  const between = (min: number, max: number) => min + rng() * (max - min);

  const buildBand = (x0: number, x1: number, y0: number, y1: number): string => {
    const safeEnd = Math.max(x0 + 2, x1);
    const skew = Math.min(between(2, 4), (safeEnd - x0) * 0.25);
    const tilt = between(-1.3, 1.3);
    const segments = Math.max(2, Math.round((safeEnd - x0) / 26));
    const sampleEdge = (
      baseY: number,
      startX: number,
      endX: number,
    ): [number, number][] =>
      Array.from({ length: segments + 1 }, (_, i) => [
        startX + ((endX - startX) * i) / segments,
        baseY + tilt * (i / segments - 0.5) + between(-0.7, 0.7),
      ]);

    const top = sampleEdge(y0, x0 + skew, safeEnd);
    const bottom = sampleEdge(y1, x0, safeEnd - skew).reverse();
    const [tx, ty] = top[0]!;
    const [bx, by] = bottom[0]!;
    return [
      `M${tx.toFixed(1)} ${ty.toFixed(1)}`,
      smoothQuadPath(top),
      `Q${(safeEnd + 1.5).toFixed(1)} ${((y0 + y1) / 2).toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`,
      smoothQuadPath(bottom),
      `Q${(x0 - 1.3).toFixed(1)} ${((y0 + y1) / 2).toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}Z`,
    ].join("");
  };

  const buildStreaks = (
    count: number,
    span: () => [number, number],
  ): string[] =>
    Array.from({ length: count }, (_, idx) => {
      const y = (height * (idx + between(0, 1))) / count;
      const [sx, ex] = span();
      return `M${sx.toFixed(1)} ${y.toFixed(1)}L${ex.toFixed(1)} ${(y + between(-0.4, 0.4)).toFixed(1)}`;
    });

  const secondStartY = height * between(0.42, 0.55);
  const secondEndX = width - between(3, Math.min(24, width * 0.2));

  return {
    first: buildBand(1, width - 1, -0.5, height + 1),
    second: buildBand(between(1, 4.5), secondEndX, secondStartY, height * between(0.92, 1)),
    fibers: Array.from({ length: 11 }, (_, idx) => ({
      offset: idx / 10,
      opacity: between(0.7, 1),
    })),
    dry: buildStreaks(4, () => [
      Math.max(0, width - between(5, Math.min(34, width * 0.28))),
      width,
    ]),
    bristles: buildStreaks(4, () => [
      Math.max(0, width - 6),
      width - 2 + rng() ** 2 * 5.5,
    ]),
  };
}

/**
 * Generates an Amp-style procedural hand-drawn curved arrow from `(startX, startY)`
 * to `(endX, endY)` with subtle organic bend and slightly asymmetric barbs.
 */
export function buildHandDrawnArrowGeometry(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  seedInput: string | number,
  bendDirection: 1 | 0 | -1 = 1,
): HandDrawnArrowGeometry {
  const seed = typeof seedInput === "number" ? seedInput : hashSeed(seedInput);
  const rng = mulberry32(seed);
  const between = (min: number, max: number) => min + rng() * (max - min);
  const fmt = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;

  const dx = endX - startX;
  const dy = endY - startY;
  const dist = Math.max(18, Math.hypot(dx, dy));
  const nx = -dy / dist;
  const ny = dx / dist;
  const t = between(0.46, 0.58);
  const bend = Math.min(34, dist * between(0.24, 0.34)) * bendDirection;
  const ctrlX = startX + dx * t + nx * bend;
  const ctrlY = startY + dy * t + ny * bend;

  const angle = Math.atan2(endY - ctrlY, endX - ctrlX);
  const barbLen = between(9.5, 11.5);
  const makeBarb = (side: 1 | -1): string => {
    const a = angle + side * between(0.5, 0.62);
    const tipX = endX - Math.cos(a) * barbLen;
    const tipY = endY - Math.sin(a) * barbLen;
    const wobble = side * between(0.4, 1.1);
    const midX = (tipX + endX) / 2 - Math.sin(a) * wobble;
    const midY = (tipY + endY) / 2 + Math.cos(a) * wobble;
    return `M${fmt(tipX, tipY)}Q${fmt(midX, midY)} ${fmt(endX, endY)}`;
  };

  return {
    shaft: `M${fmt(startX, startY)}Q${fmt(ctrlX, ctrlY)} ${fmt(endX, endY)}`,
    barbs: [makeBarb(1), makeBarb(-1)],
    strokeWidth: Number(between(2.1, 2.5).toFixed(2)),
  };
}
