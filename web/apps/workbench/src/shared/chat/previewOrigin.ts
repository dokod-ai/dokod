import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { paintHighlightLayer } from "../paintMatches";

export {
  buildPreviewOriginUrl,
  isSelectableDocumentFile,
  parsePreviewOriginUrl,
  type PreviewOriginTarget,
  type QuoteOriginLocate,
} from "./previewOriginUrl";

const SHADOW_LOCATE_HIGHLIGHT_NAME = "dokod-locate-quote";
const DEFAULT_LOCATE_DURATION_MS = 2800;

const DEFAULT_EXCLUDED_SELECTOR =
  "[data-agent-annotation-exclude], [hidden], [inert], [aria-hidden=true], .sr-only, script, style, template, noscript, svg";
const BLOCK_SELECTOR =
  "address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul";

interface TextChunk {
  readonly node: Text;
  readonly start: number;
  readonly end: number;
  readonly heading: string;
}

function normalizeLocateHint(value: string | undefined): string {
  if (!value) return "";
  return value.replace(/\s+/gu, " ").trim().toLowerCase();
}

function nearestHeadingInSameRoot(node: Node | null, excludeSelector: string): string {
  const startEl = node?.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
  if (!startEl) return "";
  const direct = startEl.closest("h1,h2,h3,h4,h5,h6");
  if (direct && !direct.matches(excludeSelector)) {
    const text = (direct.textContent ?? "").replace(/\s+/gu, " ").trim();
    if (text) return text;
  }
  let current: Element | null = startEl;
  while (current) {
    let sibling = current.previousElementSibling;
    while (sibling) {
      if (/^H[1-6]$/.test(sibling.tagName) && !sibling.matches(excludeSelector)) {
        const text = (sibling.textContent ?? "").replace(/\s+/gu, " ").trim();
        if (text) return text;
      }
      sibling = sibling.previousElementSibling;
    }
    current = current.parentElement;
  }
  return "";
}

function matchLocationHintTier(heading: string, targetNormalized: string): 0 | 1 | 2 {
  if (!targetNormalized) return 0;
  const normalizedHeading = normalizeLocateHint(heading);
  if (!normalizedHeading) return 0;
  if (normalizedHeading === targetNormalized) return 2;
  if (
    targetNormalized.length >= 12 &&
    normalizedHeading.length >= 12 &&
    (normalizedHeading.startsWith(targetNormalized) || targetNormalized.startsWith(normalizedHeading))
  ) {
    return 1;
  }
  return 0;
}

function readLocalTextStream(
  root: HTMLElement | ShadowRoot,
  excludeSelector: string,
): { readonly text: string; readonly chunks: readonly TextChunk[] } {
  if (root.nodeType === 1 && (root as Element).matches(excludeSelector)) {
    return { text: "", chunks: [] };
  }
  const parts: string[] = [];
  const chunks: TextChunk[] = [];
  let length = 0;
  let separator = false;
  let activeHeading = "";

  const visit = (node: Node) => {
    if (node.nodeType === 3 /* Node.TEXT_NODE */) {
      const textNode = node as Text;
      if (!textNode.length) return;
      if (separator && length > 0) {
        parts.push("\n");
        length += 1;
      }
      separator = false;
      chunks.push({
        node: textNode,
        start: length,
        end: length + textNode.length,
        heading: activeHeading,
      });
      parts.push(textNode.data);
      length += textNode.length;
      return;
    }
    if (node.nodeType !== 1 /* Node.ELEMENT_NODE */) return;
    const element = node as Element;
    if (element.matches(excludeSelector)) return;
    if (/^H[1-6]$/.test(element.tagName)) {
      const headingText = (element.textContent ?? "").replace(/\s+/gu, " ").trim();
      if (headingText) activeHeading = headingText;
    }
    const isBlock = element.matches(BLOCK_SELECTOR);
    if (isBlock || element.tagName === "BR") separator = true;
    for (const child of element.childNodes) visit(child);
    if (isBlock) separator = true;
  };

  for (const child of root.childNodes) visit(child);
  return { text: parts.join(""), chunks };
}

function rawOffsetFromNormalized(source: string, normalizedOffset: number): number {
  let norm = 0;
  let i = 0;
  while (i < source.length && norm < normalizedOffset) {
    if (/\s/u.test(source[i]!)) {
      while (i < source.length && /\s/u.test(source[i]!)) i += 1;
      norm += 1;
    } else {
      i += 1;
      norm += 1;
    }
  }
  return i;
}

const MAX_LOCATE_OCCURRENCES = 500;

function buildRangeForNormalizedSpan(
  root: HTMLElement | ShadowRoot,
  stream: { readonly text: string; readonly chunks: readonly TextChunk[] },
  matchStart: number,
  matchLen: number,
): { readonly range: Range; readonly first: TextChunk } | null {
  const rawStart = rawOffsetFromNormalized(stream.text, matchStart);
  const rawEnd = rawOffsetFromNormalized(stream.text, matchStart + matchLen);
  const first = stream.chunks.find((chunk) => chunk.end > rawStart);
  let last: TextChunk | undefined;
  for (let i = stream.chunks.length - 1; i >= 0; i -= 1) {
    if (stream.chunks[i]!.start < rawEnd) {
      last = stream.chunks[i];
      break;
    }
  }
  if (!first || !last) return null;

  const doc = root.ownerDocument ?? document;
  const range = doc.createRange();
  range.setStart(first.node, Math.max(0, rawStart - first.start));
  range.setEnd(last.node, Math.min(last.node.length, rawEnd - last.start));
  return { range, first };
}

function findRangeInSingleRoot(
  root: HTMLElement | ShadowRoot,
  rawQuery: string,
  excludeSelector: string,
  rawLocation?: string,
): { readonly range: Range; readonly matchTier: 0 | 1 | 2 } | null {
  const query = rawQuery.replace(/\s+/gu, " ").trim();
  if (!query) return null;
  const stream = readLocalTextStream(root, excludeSelector);
  if (!stream.text) return null;
  const normalized = stream.text.replace(/\s+/gu, " ");
  const targetLocation = normalizeLocateHint(rawLocation);

  const candidates: string[] = [query];
  const firstLine = rawQuery
    .split(/\r?\n/u)
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .find((line) => line.length >= 6);
  if (firstLine && firstLine !== query) candidates.push(firstLine);

  let prefixRange: Range | null = null;
  let fallbackRange: Range | null = null;
  for (const candidate of candidates) {
    let searchFrom = 0;
    let seen = 0;
    while (seen < MAX_LOCATE_OCCURRENCES) {
      const idx = normalized.indexOf(candidate, searchFrom);
      if (idx < 0) break;
      seen += 1;
      searchFrom = idx + 1;
      const built = buildRangeForNormalizedSpan(root, stream, idx, candidate.length);
      if (!built) continue;
      if (!targetLocation) {
        return { range: built.range, matchTier: 0 };
      }
      const nearest = nearestHeadingInSameRoot(built.first.node, excludeSelector);
      const tier = Math.max(
        matchLocationHintTier(nearest, targetLocation),
        matchLocationHintTier(built.first.heading, targetLocation),
      ) as 0 | 1 | 2;
      if (tier === 2) {
        return { range: built.range, matchTier: 2 };
      }
      if (tier === 1 && !prefixRange) {
        prefixRange = built.range;
      }
      if (!fallbackRange) {
        fallbackRange = built.range;
      }
    }
    if (prefixRange) {
      return { range: prefixRange, matchTier: 1 };
    }
    if (fallbackRange) {
      return { range: fallbackRange, matchTier: 0 };
    }
  }
  return null;
}

/** Collects open ShadowRoots nested beneath `container` in document order, optionally skipping excluded subtrees. */
export function collectOpenShadowRoots(
  container: HTMLElement,
  options?: { readonly excludeSelector?: string },
): ShadowRoot[] {
  const excludeSelector = options?.excludeSelector;
  const roots: ShadowRoot[] = [];
  const stack: Element[] = [container];
  while (stack.length > 0) {
    const el = stack.pop();
    if (!el) break;
    if (excludeSelector && el.matches(excludeSelector)) continue;
    for (let i = el.children.length - 1; i >= 0; i -= 1) {
      stack.push(el.children[i]!);
    }
    if (el.shadowRoot) {
      roots.push(el.shadowRoot);
      for (let i = el.shadowRoot.children.length - 1; i >= 0; i -= 1) {
        stack.push(el.shadowRoot.children[i]!);
      }
    }
  }
  return roots;
}

export interface LocatedTextRange {
  readonly range: Range;
  readonly shadowRoot: ShadowRoot | null;
}

/** Finds a text passage inside `container` (searching Light DOM and visible open ShadowRoots separately). */
export function findTextRangeInContainer(
  container: HTMLElement,
  rawQuery: string,
  options?: { readonly excludeSelector?: string; readonly location?: string },
): LocatedTextRange | null {
  const excludeSelector = options?.excludeSelector
    ? `${DEFAULT_EXCLUDED_SELECTOR}, ${options.excludeSelector}`
    : DEFAULT_EXCLUDED_SELECTOR;
  const location = options?.location;

  let bestHit: LocatedTextRange | null = null;
  let bestTier: -1 | 0 | 1 | 2 = -1;

  const lightHit = findRangeInSingleRoot(container, rawQuery, excludeSelector, location);
  if (lightHit) {
    const located: LocatedTextRange = { range: lightHit.range, shadowRoot: null };
    if (!location || lightHit.matchTier === 2) {
      return located;
    }
    bestHit = located;
    bestTier = lightHit.matchTier;
  }

  for (const shadowRoot of collectOpenShadowRoots(container, { excludeSelector })) {
    const shadowHit = findRangeInSingleRoot(shadowRoot, rawQuery, excludeSelector, location);
    if (!shadowHit) continue;
    const located: LocatedTextRange = { range: shadowHit.range, shadowRoot };
    if (!location || shadowHit.matchTier === 2) {
      return located;
    }
    if (shadowHit.matchTier > bestTier) {
      bestHit = located;
      bestTier = shadowHit.matchTier;
    }
  }
  return bestHit;
}

/**
 * Scrolls to a located text range and highlights it transiently without mutating document text nodes.
 * Returns a cleanup callback, or null if the text was not found.
 */
export function locateAndHighlightTextInContainer(
  container: HTMLElement,
  rawQuery: string,
  options?: {
    readonly excludeSelector?: string;
    readonly durationMs?: number;
    readonly location?: string;
  },
): (() => void) | null {
  const found = findTextRangeInContainer(container, rawQuery, {
    excludeSelector: options?.excludeSelector,
    location: options?.location,
  });
  if (!found) return null;

  const { range, shadowRoot } = found;
  const scrollTarget =
    range.startContainer.nodeType === 1
      ? (range.startContainer as Element)
      : range.startContainer.parentElement;
  scrollTarget?.scrollIntoView({
    block: "center",
    behavior: prefersReducedMotion() ? "instant" : "smooth",
  });

  const durationMs = options?.durationMs ?? DEFAULT_LOCATE_DURATION_MS;
  let releaseHighlight: () => void = () => undefined;

  if (shadowRoot) {
    const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
    if (registry && typeof Highlight !== "undefined") {
      if (!shadowRoot.querySelector("style[data-dokod-locate-style]")) {
        const style = (shadowRoot.ownerDocument ?? document).createElement("style");
        style.setAttribute("data-dokod-locate-style", "");
        style.textContent = `::highlight(${SHADOW_LOCATE_HIGHLIGHT_NAME}){background-color:color-mix(in srgb,var(--brand-primary) 24%,transparent);color:inherit;}`;
        shadowRoot.appendChild(style);
      }
      registry.set(SHADOW_LOCATE_HIGHLIGHT_NAME, new Highlight(range));
      releaseHighlight = () => {
        registry.delete(SHADOW_LOCATE_HIGHLIGHT_NAME);
      };
    }
  } else {
    releaseHighlight = paintHighlightLayer([], [range]);
  }

  let disposed = false;
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(timer);
    releaseHighlight();
  };
  const timer = window.setTimeout(cleanup, durationMs);
  return cleanup;
}

/**
 * Attempts to locate and highlight text once the viewer paints, then listens for a bounded
 * number of DOM mutations (e.g. async Shadow DOM mount) instead of scanning on every animation frame.
 */
export function scheduleLocateTextInContainer(
  container: HTMLElement,
  rawQuery: string,
  options?: {
    readonly excludeSelector?: string;
    readonly durationMs?: number;
    readonly location?: string;
    readonly maxAttempts?: number;
    readonly timeoutMs?: number;
    readonly onSettled?: (found: boolean) => void;
  },
): () => void {
  const maxAttempts = options?.maxAttempts ?? 4;
  const timeoutMs = options?.timeoutMs ?? 1500;
  let cancelled = false;
  let settled = false;
  let attempts = 0;
  let frame = 0;
  let releaseHighlight: (() => void) | null = null;
  let observer: MutationObserver | null = null;

  const stopWatching = () => {
    if (frame) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    observer?.disconnect();
    observer = null;
    window.clearTimeout(deadline);
  };

  const finish = (found: boolean) => {
    if (settled) return;
    settled = true;
    stopWatching();
    options?.onSettled?.(found);
  };

  const runAttempt = () => {
    frame = 0;
    if (cancelled || settled) return;
    attempts += 1;
    releaseHighlight = locateAndHighlightTextInContainer(container, rawQuery, {
      excludeSelector: options?.excludeSelector,
      durationMs: options?.durationMs,
      location: options?.location,
    });
    if (releaseHighlight) {
      finish(true);
      return;
    }
    if (attempts >= maxAttempts) {
      finish(false);
    }
  };

  const scheduleAttempt = () => {
    if (cancelled || settled || frame) return;
    frame = window.requestAnimationFrame(runAttempt);
  };

  const deadline = window.setTimeout(() => finish(false), timeoutMs);
  if (typeof MutationObserver === "function") {
    observer = new MutationObserver(() => scheduleAttempt());
    observer.observe(container, { childList: true, subtree: true });
  }
  scheduleAttempt();

  return () => {
    cancelled = true;
    stopWatching();
    releaseHighlight?.();
    releaseHighlight = null;
  };
}
