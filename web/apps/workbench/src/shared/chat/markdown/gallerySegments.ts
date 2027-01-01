import {
  FENCE_RE,
  LIST_ITEM_RE,
  SETEXT_UNDERLINE_RE,
  hasCrossBlockMarkdownSyntax,
  splitSafeMarkdownBlocksIncremental,
} from "../markdownBlockSplit";
import { parseUnresolvedWorkspaceFileLink, resolveMarkdownMediaKind } from "../markdownPlugins";

export function isHtmlArtifact(name: string, mime = "") {
  return (
    /^(text\/html|application\/xhtml\+xml)(;|$)/i.test(mime) ||
    /\.x?html?$/i.test(name)
  );
}

export function isLikelyInlineBadgeSrc(src: string): boolean {
  return /(?:shields\.io|badgen\.net|badge\.fury\.io|codecov\.io\/.*\/badge|\/badge(?:\.svg|\?|$))/i.test(
    src,
  );
}

interface GalleryImageLinks {
  transformUrl(url: string): string;
  parseArtifact(url: string): { mimeType?: string } | null;
}

export interface StandaloneMarkdownImageItem {
  readonly src: string;
  readonly alt: string;
}

function unescapeMarkdownText(raw: string): string {
  if (!raw.includes("\\")) return raw;
  return raw.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
}

export function isGalleryEligibleMarkdownImage(
  src: string,
  alt: string,
  links: GalleryImageLinks,
): boolean {
  if (!src || isLikelyInlineBadgeSrc(src)) return false;
  const artifact = links.parseArtifact(src);
  if (artifact) {
    if (isHtmlArtifact(alt, artifact.mimeType)) return false;
    return resolveMarkdownMediaKind(alt, artifact.mimeType) === "image";
  }
  const wsFile = parseUnresolvedWorkspaceFileLink(src, alt);
  if (wsFile) {
    if (wsFile.entryKind !== "file") return false;
    return resolveMarkdownMediaKind(wsFile.path) === "image";
  }
  if (src.startsWith("data:image/")) return true;
  const directKind = resolveMarkdownMediaKind(src) ?? resolveMarkdownMediaKind(alt);
  return directKind !== "video" && directKind !== "audio";
}

export function parseStandaloneImageLine(
  line: string,
  links: GalleryImageLinks,
): StandaloneMarkdownImageItem[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("![")) return null;
  const len = trimmed.length;
  let pos = 0;
  const items: StandaloneMarkdownImageItem[] = [];

  while (pos < len) {
    while (pos < len && (trimmed[pos] === " " || trimmed[pos] === "\t")) {
      pos += 1;
    }
    if (pos >= len) break;
    if (trimmed[pos] !== "!" || trimmed[pos + 1] !== "[") return null;
    pos += 2;

    let bracketDepth = 1;
    const altStart = pos;
    while (pos < len && bracketDepth > 0) {
      const ch = trimmed[pos]!;
      if (ch === "\\" && pos + 1 < len) {
        pos += 2;
        continue;
      }
      if (ch === "[") bracketDepth += 1;
      else if (ch === "]") {
        bracketDepth -= 1;
        if (bracketDepth === 0) break;
      }
      pos += 1;
    }
    if (bracketDepth !== 0) return null;
    const alt = unescapeMarkdownText(trimmed.slice(altStart, pos));
    pos += 1;

    if (pos >= len || trimmed[pos] !== "(") return null;
    pos += 1;
    while (pos < len && (trimmed[pos] === " " || trimmed[pos] === "\t")) {
      pos += 1;
    }
    if (pos >= len) return null;

    let rawDest = "";
    if (trimmed[pos] === "<") {
      pos += 1;
      const destStart = pos;
      while (pos < len && trimmed[pos] !== ">") {
        const ch = trimmed[pos]!;
        if (ch === "\\" && pos + 1 < len) {
          pos += 2;
          continue;
        }
        if (ch === "<") return null;
        pos += 1;
      }
      if (pos >= len || trimmed[pos] !== ">") return null;
      rawDest = unescapeMarkdownText(trimmed.slice(destStart, pos));
      pos += 1;
    } else {
      let parenDepth = 0;
      const destStart = pos;
      while (pos < len) {
        const ch = trimmed[pos]!;
        if (ch === "\\" && pos + 1 < len) {
          pos += 2;
          continue;
        }
        if (ch === " " || ch === "\t") break;
        if (ch === "(") {
          parenDepth += 1;
          pos += 1;
          continue;
        }
        if (ch === ")") {
          if (parenDepth === 0) break;
          parenDepth -= 1;
          pos += 1;
          continue;
        }
        pos += 1;
      }
      if (parenDepth !== 0 || pos === destStart) return null;
      rawDest = unescapeMarkdownText(trimmed.slice(destStart, pos));
    }

    while (pos < len && (trimmed[pos] === " " || trimmed[pos] === "\t")) {
      pos += 1;
    }

    if (
      pos < len &&
      (trimmed[pos] === '"' || trimmed[pos] === "'" || trimmed[pos] === "(")
    ) {
      const closeChar = trimmed[pos] === "(" ? ")" : trimmed[pos]!;
      pos += 1;
      while (pos < len && trimmed[pos] !== closeChar) {
        const ch = trimmed[pos]!;
        if (ch === "\\" && pos + 1 < len) {
          pos += 2;
          continue;
        }
        if (closeChar === ")" && ch === "(") return null;
        pos += 1;
      }
      if (pos >= len || trimmed[pos] !== closeChar) return null;
      pos += 1;
      while (pos < len && (trimmed[pos] === " " || trimmed[pos] === "\t")) {
        pos += 1;
      }
    }

    if (pos >= len || trimmed[pos] !== ")") return null;
    pos += 1;

    const src = links.transformUrl(rawDest.trim());
    if (!isGalleryEligibleMarkdownImage(src, alt, links)) return null;
    items.push({ src, alt });
  }

  return items.length > 0 ? items : null;
}

function parseStandaloneImageBlock(
  block: string,
  links: GalleryImageLinks,
): StandaloneMarkdownImageItem[] | null {
  const lines = block.split("\n");
  const all: StandaloneMarkdownImageItem[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const parsed = parseStandaloneImageLine(line, links);
    if (!parsed) return null;
    all.push(...parsed);
  }
  return all.length > 0 ? all : null;
}

const PLAIN_BLOCK_DISQUALIFIER_RE =
  /^(?: {4,}|\t|\s*(?:>|#{1,6}(?:\s|$)|\|)|(?:\s*[-*_]){3,}\s*$)/;

function isPlainParagraphBlockForImageSplit(block: string): boolean {
  for (const line of block.split("\n")) {
    if (!line.trim()) continue;
    if (
      FENCE_RE.test(line) ||
      LIST_ITEM_RE.test(line) ||
      PLAIN_BLOCK_DISQUALIFIER_RE.test(line)
    ) {
      return false;
    }
  }
  return true;
}

type MarkdownRenderSegment =
  | { readonly kind: "markdown"; readonly text: string }
  | { readonly kind: "gallery"; readonly images: readonly StandaloneMarkdownImageItem[] };

export function buildMarkdownRenderSegments(
  content: string,
  links: GalleryImageLinks,
  scanResult?: {
    readonly blocks: readonly string[];
    readonly hasCrossBlockSyntax: boolean | null;
  },
): MarkdownRenderSegment[] {
  const scan =
    scanResult ??
    splitSafeMarkdownBlocksIncremental(content, null, { streaming: false });
  const rawBlocks = scan.blocks;
  if (!content.includes("![")) {
    return rawBlocks.map((text) => ({ kind: "markdown", text }));
  }

  const canSplitWithinBlocks =
    scan.hasCrossBlockSyntax !== null
      ? !scan.hasCrossBlockSyntax
      : !hasCrossBlockMarkdownSyntax(content);
  type IntermediatePart =
    | { readonly kind: "markdown"; readonly text: string }
    | {
        readonly kind: "images";
        readonly rawText: string;
        readonly images: readonly StandaloneMarkdownImageItem[];
      };

  const parts: IntermediatePart[] = [];
  for (const block of rawBlocks) {
    if (!block.includes("![")) {
      parts.push({ kind: "markdown", text: block });
      continue;
    }
    const wholeBlockImages = parseStandaloneImageBlock(block, links);
    if (wholeBlockImages) {
      parts.push({ kind: "images", rawText: block, images: wholeBlockImages });
      continue;
    }
    if (!canSplitWithinBlocks || !isPlainParagraphBlockForImageSplit(block)) {
      parts.push({ kind: "markdown", text: block });
      continue;
    }
    const lines = block.split("\n");
    let textBuffer: string[] = [];
    const flushText = () => {
      if (textBuffer.length > 0) {
        parts.push({ kind: "markdown", text: textBuffer.join("\n") });
        textBuffer = [];
      }
    };
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const nextLine = i + 1 < lines.length ? lines[i + 1]! : "";
      const lineImages =
        nextLine && SETEXT_UNDERLINE_RE.test(nextLine)
          ? null
          : parseStandaloneImageLine(line, links);
      if (lineImages) {
        flushText();
        parts.push({ kind: "images", rawText: line, images: lineImages });
      } else {
        textBuffer.push(line);
      }
    }
    flushText();
  }

  const segments: MarkdownRenderSegment[] = [];
  let i = 0;
  while (i < parts.length) {
    const part = parts[i]!;
    if (part.kind === "markdown") {
      segments.push(part);
      i += 1;
      continue;
    }
    const collectedImages: StandaloneMarkdownImageItem[] = [...part.images];
    const collectedRawTexts: string[] = [part.rawText];
    let j = i + 1;
    while (j < parts.length && parts[j]!.kind === "images") {
      const nextImgPart = parts[j] as Extract<IntermediatePart, { kind: "images" }>;
      collectedImages.push(...nextImgPart.images);
      collectedRawTexts.push(nextImgPart.rawText);
      j += 1;
    }
    if (collectedImages.length >= 2) {
      segments.push({ kind: "gallery", images: collectedImages });
    } else {
      for (const rawText of collectedRawTexts) {
        segments.push({ kind: "markdown", text: rawText });
      }
    }
    i = j;
  }

  return segments;
}
