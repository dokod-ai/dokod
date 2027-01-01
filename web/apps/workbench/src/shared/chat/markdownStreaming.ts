import { useLayoutEffect, useRef, useState } from "react";

// --- Streaming Markdown tail stabilizer ---

export interface StreamingMarkdownTailStabilizerOptions {
  streaming: boolean;
}

export interface StreamingMarkdownTailStabilizerResult {
  content: string;
  changed: boolean;
  reason?: string;
}

const MAX_TAIL_CHARS = 4096;

export function stabilizeStreamingMarkdownTail(
  content: string,
  options: StreamingMarkdownTailStabilizerOptions,
): StreamingMarkdownTailStabilizerResult {
  if (!options.streaming || content.length === 0) {
    return { content, changed: false };
  }

  const tailStart = Math.max(0, content.length - MAX_TAIL_CHARS);
  const tail = content.slice(tailStart);

  const incompleteFence = stabilizeIncompleteFenceMarker(content);
  if (incompleteFence) return incompleteFence;

  const fence = findOpenFence(tail);
  if (fence) {
    return {
      content: `${content}\n${fence.marker.repeat(fence.length)}`,
      changed: true,
      reason: "open-fence",
    };
  }

  const incompleteLink = stabilizeIncompleteTailLink(content);
  if (incompleteLink) return incompleteLink;

  const listMarker = stabilizeDanglingListMarker(content);
  if (listMarker) return listMarker;

  const tableRow = stabilizePartialTableRow(content);
  if (tableRow) return tableRow;

  const inlineCode = findOpenInlineCodeSpan(tail);
  if (inlineCode) {
    return {
      content: `${content}${"`".repeat(inlineCode.length)}`,
      changed: true,
      reason: "open-inline-code",
    };
  }

  const emphasis = stabilizeTrailingEmphasisMarker(content);
  if (emphasis) return emphasis;

  return { content, changed: false };
}

function stabilizeIncompleteFenceMarker(
  content: string,
): StreamingMarkdownTailStabilizerResult | null {
  const lineStart = content.lastIndexOf("\n") + 1;
  const line = content.slice(lineStart);
  const trimmed = line.trimStart();
  const indentationLength = line.length - trimmed.length;
  if (
    indentationLength > 3 ||
    (trimmed !== "`" && trimmed !== "``" && trimmed !== "~" && trimmed !== "~~")
  ) {
    return null;
  }
  return {
    content: content.slice(0, lineStart),
    changed: true,
    reason: "incomplete-fence-marker",
  };
}

function findOpenFence(
  tail: string,
): { marker: "`" | "~"; length: number } | null {
  let openFence: { marker: "`" | "~"; length: number } | null = null;
  for (const line of tail.replace(/\r\n?/g, "\n").split("\n")) {
    const fence = parseFenceLine(line);
    if (!fence) continue;
    if (!openFence) {
      openFence = fence;
      continue;
    }
    if (fence.marker === openFence.marker && fence.length >= openFence.length) {
      openFence = null;
    }
  }
  return openFence;
}

function parseFenceLine(
  line: string,
): { marker: "`" | "~"; length: number } | null {
  let index = 0;
  while (index < line.length && line[index] === " " && index < 4) index += 1;
  const marker = line[index];
  if (marker !== "`" && marker !== "~") return null;
  let length = 0;
  while (line[index + length] === marker) length += 1;
  return length >= 3 ? { marker, length } : null;
}

function stabilizeIncompleteTailLink(
  content: string,
): StreamingMarkdownTailStabilizerResult | null {
  const lineStart = content.lastIndexOf("\n") + 1;
  const line = content.slice(lineStart);
  const linkStart = line.lastIndexOf("[");
  const imageStart = line.lastIndexOf("![");
  const openBracketIndex =
    imageStart >= 0 && imageStart + 1 === linkStart ? imageStart : linkStart;
  if (openBracketIndex < 0) return null;

  const absoluteOpenIndex = lineStart + openBracketIndex;
  const suffix = content.slice(absoluteOpenIndex);
  const closeLabelIndex = suffix.indexOf("]");
  if (closeLabelIndex < 0) {
    const label = suffix.startsWith("![") ? suffix.slice(2) : suffix.slice(1);
    return {
      content: `${content.slice(0, absoluteOpenIndex)}${label}`,
      changed: true,
      reason: "incomplete-link-label",
    };
  }

  if (suffix[closeLabelIndex + 1] !== "(" || suffix.includes(")")) {
    return null;
  }

  const label = suffix.startsWith("![")
    ? suffix.slice(2, closeLabelIndex)
    : suffix.slice(1, closeLabelIndex);
  return {
    content: `${content.slice(0, absoluteOpenIndex)}${label}`,
    changed: true,
    reason: "incomplete-link-target",
  };
}

function stabilizeDanglingListMarker(
  content: string,
): StreamingMarkdownTailStabilizerResult | null {
  const lineStart = content.lastIndexOf("\n") + 1;
  const line = content.slice(lineStart);
  const trimmed = line.trim();
  const isBullet = trimmed === "-" || trimmed === "*" || trimmed === "+";
  const isOrdered =
    trimmed.length >= 2 &&
    trimmed.endsWith(".") &&
    [...trimmed.slice(0, -1)].every((char) => char >= "0" && char <= "9");
  if (!isBullet && !isOrdered) return null;
  return {
    content: content.slice(0, lineStart),
    changed: true,
    reason: "dangling-list-marker",
  };
}

function stabilizePartialTableRow(
  content: string,
): StreamingMarkdownTailStabilizerResult | null {
  if (content.endsWith("\n") || content.endsWith("\r")) return null;
  const lastNl = content.lastIndexOf("\n");
  if (lastNl < 0) return null;
  const currentRaw = content.slice(lastNl + 1);
  const currentLine = currentRaw.endsWith("\r") ? currentRaw.slice(0, -1) : currentRaw;
  if (!currentLine.includes("|")) return null;
  if (currentLine.trimEnd().endsWith("|")) return null;
  const prevEnd = lastNl > 0 && content[lastNl - 1] === "\r" ? lastNl - 1 : lastNl;
  const prevNl = content.lastIndexOf("\n", prevEnd - 1);
  const previousLine = content.slice(prevNl + 1, prevEnd);
  if (!previousLine.includes("|")) return null;
  if (countChar(previousLine, "|") < 2) return null;
  return {
    content: `${content} |`,
    changed: true,
    reason: "partial-table-row",
  };
}

function findOpenInlineCodeSpan(tail: string): { length: number } | null {
  const lastParagraph = tail.slice(tail.lastIndexOf("\n\n") + 2);
  let openLength = 0;
  for (let index = 0; index < lastParagraph.length; index += 1) {
    if (lastParagraph[index] !== "`") continue;
    let length = 1;
    while (lastParagraph[index + length] === "`") length += 1;
    if (length >= 3) {
      index += length - 1;
      continue;
    }
    openLength = openLength === length ? 0 : length;
    index += length - 1;
  }
  return openLength > 0 ? { length: openLength } : null;
}

function stabilizeTrailingEmphasisMarker(
  content: string,
): StreamingMarkdownTailStabilizerResult | null {
  const marker = content.at(-1);
  if (marker !== "*" && marker !== "_") return null;
  const previous = content.at(-2);
  const nextContent =
    previous === marker ? content.slice(0, -2) : content.slice(0, -1);
  return {
    content: nextContent,
    changed: true,
    reason: "trailing-emphasis-marker",
  };
}

function countChar(value: string, char: string): number {
  let count = 0;
  for (const current of value) {
    if (current === char) count += 1;
  }
  return count;
}

let cachedReducedMotionQuery: MediaQueryList | null = null;
let cachedReducedMotionValue = false;

function isReducedMotion(): boolean {
  if (typeof window === "undefined") return true;
  if (!cachedReducedMotionQuery && typeof window.matchMedia === "function") {
    cachedReducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    cachedReducedMotionValue = cachedReducedMotionQuery.matches;
    cachedReducedMotionQuery.addEventListener("change", (event) => {
      cachedReducedMotionValue = event.matches;
    });
  }
  return cachedReducedMotionValue;
}

const segmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

function monotonicNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

// --- Frame-coalesced streaming content hook ---

export interface SmoothedStreamingContent {
  readonly content: string;
  readonly streaming: boolean;
  readonly resumed: boolean;
  /** True once on mount for a fresh live-arriving complete message that should fade in via CSS Highlight. */
  readonly revealOnMount: boolean;
  /** True while settling a baseline/reconnect/resume handover that must commit synchronously without reveal highlights. */
  readonly silentHandover: boolean;
}

export interface StreamingSyncHandover {
  readonly revision: number;
  readonly silent: boolean;
}

interface StreamProgressRecord {
  length: number;
  settled: boolean;
}

const MAX_STREAM_PROGRESS_ENTRIES = 2_000;
const renderedStreamProgressCache = new Map<string, StreamProgressRecord>();

function readStreamProgress(streamKey: string | undefined): StreamProgressRecord | undefined {
  if (!streamKey) return undefined;
  const hit = renderedStreamProgressCache.get(streamKey);
  if (!hit) return undefined;
  renderedStreamProgressCache.delete(streamKey);
  renderedStreamProgressCache.set(streamKey, hit);
  return hit;
}

function writeStreamProgress(
  streamKey: string | undefined,
  length: number,
  settled: boolean,
  allowShrink = false,
): void {
  if (!streamKey) return;
  const prev = renderedStreamProgressCache.get(streamKey);
  const nextLength =
    prev && !allowShrink ? Math.max(prev.length, length) : Math.max(0, length);
  const nextSettled = settled || Boolean(prev?.settled && !allowShrink);
  if (prev) {
    renderedStreamProgressCache.delete(streamKey);
  } else if (renderedStreamProgressCache.size >= MAX_STREAM_PROGRESS_ENTRIES) {
    const oldest = renderedStreamProgressCache.keys().next().value;
    if (oldest !== undefined) renderedStreamProgressCache.delete(oldest);
  }
  renderedStreamProgressCache.set(streamKey, {
    length: nextLength,
    settled: nextSettled,
  });
}

function canAnimateStream(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof document !== "undefined" &&
    typeof window.requestAnimationFrame === "function" &&
    document.visibilityState === "visible" &&
    !isReducedMotion()
  );
}

/**
 * Coalesces streaming content updates to at most one React commit per animation
 * frame and renders received text immediately without adding a second delayed
 * character-slicing queue on top of CSS Custom Highlight reveal. Historical
 * mounts, virtualized scroll remounts, hidden tabs, and `prefers-reduced-motion`
 * mark progress so reveal animations are never replayed.
 */
export function useSmoothedStreamingContent(
  content: string,
  activelyStreaming: boolean,
  animateInitial = false,
  streamKey?: string,
  syncHandover?: StreamingSyncHandover,
): SmoothedStreamingContent {
  const syncRevision = syncHandover?.revision ?? 0;
  const syncSilent = Boolean(syncHandover?.silent);
  const [mountMeta] = useState(() => {
    const prior = readStreamProgress(streamKey);
    const resumed = Boolean(prior && (prior.settled || prior.length > 0));
    const revealOnMount =
      !syncSilent &&
      !activelyStreaming &&
      animateInitial &&
      !resumed &&
      content.length > 0 &&
      canAnimateStream();
    return { resumed, revealOnMount };
  });
  const [renderedContent, setRenderedContent] = useState(content);
  const renderedContentRef = useRef(content);
  const latestContentRef = useRef(content);
  const activelyStreamingRef = useRef(activelyStreaming);
  activelyStreamingRef.current = activelyStreaming;
  const streamKeyRef = useRef(streamKey);
  streamKeyRef.current = streamKey;
  const frameRef = useRef<number | null>(null);
  const lastSyncRevisionRef = useRef(syncRevision);
  const wasSyncSilentRef = useRef(syncSilent);
  const silentHandover =
    syncSilent ||
    wasSyncSilentRef.current ||
    lastSyncRevisionRef.current !== syncRevision;
  const displayedContent = silentHandover ? content : renderedContent;

  useLayoutEffect(() => {
    latestContentRef.current = content;

    const cancelFrame = () => {
      if (frameRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };

    const commitNow = (next: string) => {
      cancelFrame();
      const allowShrink = next.length < renderedContentRef.current.length;
      if (renderedContentRef.current !== next) {
        renderedContentRef.current = next;
        setRenderedContent(next);
      }
      writeStreamProgress(
        streamKeyRef.current,
        next.length,
        !activelyStreamingRef.current,
        allowShrink,
      );
    };

    if (silentHandover) {
      lastSyncRevisionRef.current = syncRevision;
      wasSyncSilentRef.current = syncSilent;
      commitNow(content);
      return;
    }

    if (
      !activelyStreaming ||
      renderedContentRef.current === content ||
      !canAnimateStream()
    ) {
      commitNow(content);
      return;
    }

    if (frameRef.current !== null) return;

    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      const target = latestContentRef.current;
      const allowShrink = target.length < renderedContentRef.current.length;
      if (renderedContentRef.current !== target) {
        renderedContentRef.current = target;
        setRenderedContent(target);
      }
      writeStreamProgress(
        streamKeyRef.current,
        target.length,
        !activelyStreamingRef.current,
        allowShrink,
      );
    });
  }, [activelyStreaming, content, silentHandover, syncRevision, syncSilent]);

  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (frameRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      const target = latestContentRef.current;
      const allowShrink = target.length < renderedContentRef.current.length;
      if (renderedContentRef.current !== target) {
        renderedContentRef.current = target;
        setRenderedContent(target);
      }
      writeStreamProgress(
        streamKeyRef.current,
        target.length,
        !activelyStreamingRef.current,
        allowShrink,
      );
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (frameRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      const settledOnUnmount = !activelyStreamingRef.current;
      writeStreamProgress(
        streamKeyRef.current,
        settledOnUnmount
          ? latestContentRef.current.length
          : renderedContentRef.current.length,
        settledOnUnmount,
      );
    };
  }, []);

  return {
    content: displayedContent,
    streaming: activelyStreaming,
    resumed: mountMeta.resumed,
    revealOnMount: mountMeta.revealOnMount,
    silentHandover,
  };
}

// --- Streaming text reveal (CSS Custom Highlight API) ---

interface TextIdentitySpan {
  previousStart: number;
  currentStart: number;
  length: number;
}

const MAX_TEXT_IDENTITY_CELLS = 32_768;
const MAX_CHANGED_TEXT_LENGTH = 4_096;
const MAX_ANCHOR_LENGTH = 64;

function uniqueSuffix(previous: string, current: string, prefix: number): number {
  let length = 0;
  while (
    length < previous.length - prefix &&
    length < current.length - prefix &&
    previous[previous.length - length - 1] ===
      current[current.length - length - 1]
  ) {
    length += 1;
  }
  if (!length) return 0;
  const size = Math.min(length, MAX_ANCHOR_LENGTH);
  for (const fromEnd of [size, length]) {
    const oldStart = previous.length - fromEnd;
    const newStart = current.length - fromEnd;
    const anchor = current.slice(newStart, newStart + size);
    if (
      previous.indexOf(anchor) === oldStart &&
      previous.indexOf(anchor, oldStart + 1) === -1 &&
      current.indexOf(anchor) === newStart &&
      current.indexOf(anchor, newStart + 1) === -1
    ) {
      return length;
    }
  }
  return 0;
}

function matchTextIdentity(
  previous: string,
  current: string,
): { spans: TextIdentitySpan[]; complete: boolean; prefixLength: number } {
  let prefix = 0;
  while (
    prefix < previous.length &&
    prefix < current.length &&
    previous[prefix] === current[prefix]
  ) {
    prefix += 1;
  }
  const spans: TextIdentitySpan[] = prefix
    ? [{ previousStart: 0, currentStart: 0, length: prefix }]
    : [];
  let oldLength = previous.length - prefix;
  let newLength = current.length - prefix;
  if (!oldLength || !newLength) return { spans, complete: true, prefixLength: prefix };

  let cells = (oldLength + 1) * (newLength + 1);
  let suffix = 0;
  if (cells > MAX_TEXT_IDENTITY_CELLS) {
    suffix = uniqueSuffix(previous, current, prefix);
    oldLength -= suffix;
    newLength -= suffix;
    cells = (oldLength + 1) * (newLength + 1);
  }
  const appendSuffix = (): void => {
    if (suffix) {
      spans.push({
        previousStart: previous.length - suffix,
        currentStart: current.length - suffix,
        length: suffix,
      });
    }
  };
  if (
    oldLength > MAX_CHANGED_TEXT_LENGTH ||
    newLength > MAX_CHANGED_TEXT_LENGTH ||
    cells > MAX_TEXT_IDENTITY_CELLS
  ) {
    appendSuffix();
    return { spans, complete: false, prefixLength: prefix };
  }

  const width = newLength + 1;
  const lengths = new Uint16Array(cells);
  for (let old = oldLength - 1; old >= 0; old -= 1) {
    for (let next = newLength - 1; next >= 0; next -= 1) {
      lengths[old * width + next] =
        previous[prefix + old] === current[prefix + next]
          ? lengths[(old + 1) * width + next + 1]! + 1
          : Math.max(
              lengths[(old + 1) * width + next]!,
              lengths[old * width + next + 1]!,
            );
    }
  }

  let old = 0;
  let next = 0;
  while (old < oldLength && next < newLength) {
    if (previous[prefix + old] === current[prefix + next]) {
      const prior = spans.at(-1);
      if (
        prior &&
        prior.previousStart + prior.length === prefix + old &&
        prior.currentStart + prior.length === prefix + next
      ) {
        prior.length += 1;
      } else {
        spans.push({
          previousStart: prefix + old,
          currentStart: prefix + next,
          length: 1,
        });
      }
      old += 1;
      next += 1;
    } else if (
      lengths[(old + 1) * width + next]! >= lengths[old * width + next + 1]!
    ) {
      old += 1;
    } else {
      next += 1;
    }
  }
  appendSuffix();
  return { spans, complete: true, prefixLength: prefix };
}

const DURATION_MS = 110;
const STAGGER_MS = 6;
const MAX_STAGGER_MS = 48;
const LEVELS = 16;
const MAX_CHARACTERS = 220;
const INITIAL_MOUNT_ANIMATE_MAX_CHARS = 220;
const HIGHLIGHT_PREFIX = "agent-stream-reveal-";

const HIGHLIGHT_NAMES = Array.from(
  { length: LEVELS },
  (_, index) => `${HIGHLIGHT_PREFIX}${index}`,
);

const SKIPPED_ANCESTOR_SELECTOR =
  "pre, code, table, a, svg, math, button, [data-agent-custom-mention], [data-agent-file-mention], [data-agent-annotation], [data-inline-html]";

interface HighlightLike {
  add(range: AbstractRange): void;
  clear(): void;
}

interface HighlightRegistryLike {
  set(name: string, highlight: HighlightLike): void;
  delete(name: string): boolean;
}

interface RevealedGrapheme {
  node: Text;
  start: number;
  end: number;
  startsAt: number;
  range: Range;
  root: string;
  rootOffset: number;
}

interface TextRevealLeaf {
  node: Text;
  content: string;
  enabled: boolean;
}

interface ActiveRevealParticipant {
  collectRanges(now: number, buckets: HighlightLike[]): boolean;
}

function getHighlightRegistry(): HighlightRegistryLike | null {
  if (typeof CSS === "undefined") return null;
  return (
    (CSS as unknown as { highlights?: HighlightRegistryLike }).highlights ?? null
  );
}

function createHighlightInstance(): HighlightLike | null {
  const Ctor = (globalThis as unknown as { Highlight?: new () => HighlightLike })
    .Highlight;
  if (typeof Ctor !== "function") return null;
  return new Ctor();
}

function isRevealSupported(): boolean {
  return (
    getHighlightRegistry() !== null &&
    typeof (globalThis as unknown as { Highlight?: unknown }).Highlight ===
      "function" &&
    typeof window !== "undefined" &&
    typeof window.requestAnimationFrame === "function" &&
    Boolean(segmenter)
  );
}

const participants = new Set<ActiveRevealParticipant>();
let sharedHighlights: HighlightLike[] | null = null;
let sharedFrame: number | null = null;
let sharedMicrotaskQueued = false;
let sharedPaintDirty = false;

function queueSharedPaintMicrotask(callback: () => void): void {
  if (typeof queueMicrotask === "function") {
    queueMicrotask(callback);
  } else {
    void Promise.resolve().then(callback);
  }
}

function clearSharedPaint(): void {
  sharedPaintDirty = false;
  if (sharedFrame !== null && typeof window !== "undefined") {
    window.cancelAnimationFrame(sharedFrame);
  }
  sharedFrame = null;
  const registry = getHighlightRegistry();
  if (sharedHighlights && registry) {
    for (const name of HIGHLIGHT_NAMES) registry.delete(name);
  }
  sharedHighlights = null;
}

function ensureSharedHighlights(): HighlightLike[] | null {
  if (sharedHighlights) return sharedHighlights;
  const registry = getHighlightRegistry();
  if (!registry) return null;
  const created: HighlightLike[] = [];
  for (const name of HIGHLIGHT_NAMES) {
    const highlight = createHighlightInstance();
    if (!highlight) return null;
    registry.set(name, highlight);
    created.push(highlight);
  }
  sharedHighlights = created;
  return sharedHighlights;
}

function paintShared(now: number): void {
  sharedPaintDirty = false;
  if (isReducedMotion() || participants.size === 0) {
    clearSharedPaint();
    return;
  }
  const highlights = ensureSharedHighlights();
  if (!highlights) {
    clearSharedPaint();
    return;
  }
  for (const highlight of highlights) highlight.clear();

  let hasRemaining = false;
  for (const participant of [...participants]) {
    if (participant.collectRanges(now, highlights)) {
      hasRemaining = true;
    } else {
      participants.delete(participant);
    }
  }
  if (!hasRemaining) {
    clearSharedPaint();
    return;
  }
  if (sharedFrame === null) {
    sharedFrame = window.requestAnimationFrame((time) => {
      sharedFrame = null;
      paintShared(time);
    });
  }
}

function scheduleSharedPaint(participant: ActiveRevealParticipant): void {
  participants.add(participant);
  sharedPaintDirty = true;
  if (!sharedMicrotaskQueued) {
    sharedMicrotaskQueued = true;
    queueSharedPaintMicrotask(() => {
      sharedMicrotaskQueued = false;
      if (!sharedPaintDirty) return;
      paintShared(monotonicNow());
    });
  }
}

function removeSharedParticipant(participant: ActiveRevealParticipant): void {
  if (!participants.delete(participant)) return;
  if (participants.size === 0) clearSharedPaint();
}

function collectBlockLeaves(block: Element): TextRevealLeaf[] {
  if (block.closest(SKIPPED_ANCESTOR_SELECTOR)) return [];
  const doc = block.ownerDocument;
  const walker = doc.createTreeWalker(
    block,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          return (node as Element).matches(SKIPPED_ANCESTOR_SELECTOR)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP;
        }
        return (node as Text).data.length > 0
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      },
    },
  );
  const leaves: TextRevealLeaf[] = [];
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    leaves.push({ node: textNode, content: textNode.data, enabled: true });
    current = walker.nextNode();
  }
  return leaves;
}

function findSpanForOffset(
  spans: readonly TextIdentitySpan[],
  offset: number,
): TextIdentitySpan | undefined {
  let low = 0;
  let high = spans.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const span = spans[mid]!;
    if (offset < span.currentStart) {
      high = mid - 1;
    } else if (offset >= span.currentStart + span.length) {
      low = mid + 1;
    } else {
      return span;
    }
  }
  return undefined;
}

export interface StreamingTextRevealController {
  commit(container: HTMLElement): void;
  flush(): void;
}

export function createStreamingTextReveal(options?: {
  readonly skipInitialSnapshot?: boolean;
}): StreamingTextRevealController {
  const rootText = new Map<string, string>();
  const settledBlocks = new Map<string, { el: Element; text: string; sig: string | null }>();
  let active: RevealedGrapheme[] = [];
  let boundContainer: HTMLElement | null = null;
  let containerActive = false;
  let initialized = false;

  const setContainerActive = (enabled: boolean): void => {
    if (!boundContainer || containerActive === enabled) return;
    containerActive = enabled;
    if (enabled) {
      boundContainer.setAttribute("data-agent-stream-reveal-active", "true");
    } else {
      boundContainer.removeAttribute("data-agent-stream-reveal-active");
    }
  };

  const participant: ActiveRevealParticipant = {
    collectRanges(now, buckets) {
      const surviving: RevealedGrapheme[] = [];
      for (const glyph of active) {
        if (!glyph.node.isConnected) continue;
        const elapsed = now - glyph.startsAt;
        if (elapsed >= DURATION_MS) continue;
        const progress = Math.max(0, Math.min(1, elapsed / DURATION_MS));
        const eased = 1 - Math.pow(1 - progress, 2.2);
        const level = Math.min(LEVELS - 1, Math.floor(eased * LEVELS));
        try {
          if (glyph.end > glyph.node.data.length) continue;
          if (
            glyph.range.startContainer !== glyph.node ||
            glyph.range.startOffset !== glyph.start ||
            glyph.range.endContainer !== glyph.node ||
            glyph.range.endOffset !== glyph.end
          ) {
            glyph.range.setStart(glyph.node, glyph.start);
            glyph.range.setEnd(glyph.node, glyph.end);
          }
          buckets[level]!.add(glyph.range);
          surviving.push(glyph);
        } catch {
          // Detached or modified text node; drop gracefully.
        }
      }
      active = surviving;
      setContainerActive(surviving.length > 0);
      return surviving.length > 0;
    },
  };

  const flush = (): void => {
    active = [];
    rootText.clear();
    settledBlocks.clear();
    initialized = false;
    setContainerActive(false);
    removeSharedParticipant(participant);
  };

  const commitRoot = (
    rootKey: string,
    leaves: readonly TextRevealLeaf[],
    animateInitial: boolean,
    now: number,
  ): void => {
    let fullText = "";
    const leafStarts: number[] = [];
    for (const leaf of leaves) {
      leafStarts.push(fullText.length);
      fullText += leaf.content;
    }

    const previous = rootText.get(rootKey);
    rootText.set(rootKey, fullText);

    const priorActive = new Map<number, RevealedGrapheme>();
    const remaining: RevealedGrapheme[] = [];
    for (const glyph of active) {
      if (glyph.root === rootKey) {
        priorActive.set(glyph.rootOffset, glyph);
      } else {
        remaining.push(glyph);
      }
    }
    active = remaining;

    if (previous === undefined && !animateInitial) return;
    if (previous === fullText && priorActive.size === 0) return;

    const identity =
      previous === undefined
        ? { spans: [] as TextIdentitySpan[], complete: true, prefixLength: 0 }
        : matchTextIdentity(previous, fullText);

    const candidates: RevealedGrapheme[] = [];
    const arriving = new Set<RevealedGrapheme>();

    let inspected = 0;
    for (
      let leafIndex = leaves.length - 1;
      leafIndex >= 0 && inspected < MAX_CHARACTERS;
      leafIndex -= 1
    ) {
      const leaf = leaves[leafIndex]!;
      if (!leaf.enabled) continue;
      const leafStart = leafStarts[leafIndex]!;
      const segmented = segmenter ? segmenter.segment(leaf.content) : null;
      let offset = leaf.content.length - 1;

      while (offset >= 0 && inspected < MAX_CHARACTERS) {
        const segment = segmented
          ? segmented.containing(offset)
          : { segment: leaf.content[offset]!, index: offset };
        if (!segment) break;
        offset = segment.index - 1;
        if (/^\s+$/.test(segment.segment)) continue;
        inspected += 1;
        const rootOffset = leafStart + segment.index;
        const inherited = findSpanForOffset(identity.spans, rootOffset);
        const previousOffset = inherited
          ? inherited.previousStart + rootOffset - inherited.currentStart
          : undefined;
        const old =
          previousOffset === undefined ? undefined : priorActive.get(previousOffset);
        if (old && now < old.startsAt + DURATION_MS) {
          candidates.push({
            ...old,
            node: leaf.node,
            start: segment.index,
            end: segment.index + segment.segment.length,
            rootOffset,
          });
        } else if (
          !inherited &&
          (identity.complete ||
            rootOffset >=
              Math.max(
                identity.prefixLength,
                fullText.length - MAX_CHARACTERS * 2,
              ))
        ) {
          const glyph: RevealedGrapheme = {
            node: leaf.node,
            start: segment.index,
            end: segment.index + segment.segment.length,
            root: rootKey,
            rootOffset,
            startsAt: now,
            range: leaf.node.ownerDocument.createRange(),
          };
          candidates.push(glyph);
          arriving.add(glyph);
        }
      }
    }

    // A batched update should read as a block, without a long dim tail.
    const staggerLimit = arriving.size > 48 ? 0 : MAX_STAGGER_MS;
    let stagger = 0;
    for (let index = candidates.length - 1; index >= 0; index -= 1) {
      const glyph = candidates[index]!;
      if (arriving.has(glyph)) {
        glyph.startsAt += Math.min(stagger * STAGGER_MS, staggerLimit);
        stagger += 1;
      }
      active.push(glyph);
    }
    if (active.length > MAX_CHARACTERS) {
      active = active.slice(-MAX_CHARACTERS);
    }
  };

  return {
    commit(container: HTMLElement) {
      if (boundContainer && boundContainer !== container) {
        setContainerActive(false);
      }
      if (boundContainer !== container) {
        boundContainer = container;
        containerActive = container.hasAttribute("data-agent-stream-reveal-active");
      }
      if (!isRevealSupported() || isReducedMotion()) {
        flush();
        return;
      }

      const blocks = Array.from(container.children);
      const animateInitial =
        initialized ||
        (!options?.skipInitialSnapshot &&
          (container.textContent?.length ?? 0) <= INITIAL_MOUNT_ANIMATE_MAX_CHARS);
      initialized = true;

      const activeRoots = new Set<string>();
      for (const glyph of active) activeRoots.add(glyph.root);

      const now = monotonicNow();
      const retainedKeys = new Set<string>();
      for (let index = 0; index < blocks.length; index += 1) {
        const key = String(index);
        const block = blocks[index]!;
        retainedKeys.add(key);
        const cached = settledBlocks.get(key);
        const settledSig = block.getAttribute("data-stream-block-sig");
        if (
          cached &&
          cached.el === block &&
          !activeRoots.has(key) &&
          (settledSig !== null
            ? cached.sig === settledSig
            : index < blocks.length - 1 && cached.text === (block.textContent ?? ""))
        ) {
          continue;
        }
        commitRoot(key, collectBlockLeaves(block), animateInitial, now);
        settledBlocks.set(key, {
          el: block,
          text: rootText.get(key) ?? "",
          sig: settledSig,
        });
      }

      for (const key of [...rootText.keys()]) {
        if (!retainedKeys.has(key)) {
          rootText.delete(key);
          settledBlocks.delete(key);
        }
      }
      active = active.filter((glyph) => retainedKeys.has(glyph.root));

      if (active.length > 0) {
        scheduleSharedPaint(participant);
      } else {
        setContainerActive(false);
        removeSharedParticipant(participant);
      }
    },
    flush,
  };
}
