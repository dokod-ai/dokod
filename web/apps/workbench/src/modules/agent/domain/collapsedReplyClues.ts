import { findRichTextMarkdownLinks } from "@dokod/ui-rich-text/core";
import { parseDokodArtifactMention, type RunDeliverable } from "./runDeliverables";

export interface CollapsedReplyFileClue {
  readonly key: string;
  readonly name: string;
}

export interface CollapsedReplyDeliverableClues {
  readonly imageCount: number;
  readonly files: readonly CollapsedReplyFileClue[];
  readonly totalCount: number;
}

const FENCED_CODE_RE = /(^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}\2[ \t]*(?=\n|$)|$)/gu;
const INLINE_CODE_RE = /(`+)[\s\S]*?\1/gu;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/gu;
const DRIVE_ITEM_MENTION_RE = /^mention:\/\/drive-item\/([^/?#\s]+)/iu;
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/iu;

function stripCodeRegions(markdown: string): string {
  return markdown.replace(FENCED_CODE_RE, "\n").replace(INLINE_CODE_RE, " ");
}

function isImageFile(name: string, mimeType?: string): boolean {
  if (mimeType && /^image\//iu.test(mimeType.trim())) return true;
  return IMAGE_EXT_RE.test(name.trim());
}

function cleanMentionLabel(rawLabel: string, fallback: string): string {
  const trimmed = rawLabel.trim();
  if (!trimmed) return fallback;
  return trimmed.startsWith("@") && trimmed.length > 1
    ? trimmed.slice(1).trim() || fallback
    : trimmed;
}

/**
 * Extracts inline deliverable clues (images & file mentions) inside a collapsed long reply,
 * excluding any deliverable already surfaced outside the collapsed body by `RunDeliverableCards`
 * so nothing is duplicated.
 */
export function extractCollapsedReplyDeliverableClues(
  content: string,
  externalDeliverables?: readonly RunDeliverable[],
): CollapsedReplyDeliverableClues {
  if (!content) {
    return { imageCount: 0, files: [], totalCount: 0 };
  }

  const externalArtifactIds = new Set<string>();
  const externalDriveItemIds = new Set<string>();
  for (const item of externalDeliverables ?? []) {
    if (item.kind === "artifact") externalArtifactIds.add(item.artifactId);
    else if (item.kind === "drive-item") externalDriveItemIds.add(item.itemId);
  }

  const seenImages = new Set<string>();
  const seenFiles = new Map<string, CollapsedReplyFileClue>();

  const stripped = stripCodeRegions(content);
  MARKDOWN_IMAGE_RE.lastIndex = 0;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = MARKDOWN_IMAGE_RE.exec(stripped)) !== null) {
    const rawSrc = (imgMatch[2] ?? imgMatch[3] ?? "").trim();
    if (!rawSrc) continue;
    const artifact = parseDokodArtifactMention(rawSrc);
    if (artifact) {
      if (externalArtifactIds.has(artifact.artifactId)) continue;
      seenImages.add(`artifact:${artifact.artifactId}`);
      continue;
    }
    if (/^https?:\/\//iu.test(rawSrc)) {
      seenImages.add(`url:${rawSrc}`);
    }
  }

  for (const link of findRichTextMarkdownLinks(content, { skipCode: true })) {
    const href = link.href.trim();
    if (!href) continue;
    const artifact = parseDokodArtifactMention(href);
    if (artifact) {
      if (externalArtifactIds.has(artifact.artifactId)) continue;
      const name = cleanMentionLabel(link.label, artifact.artifactId);
      if (isImageFile(name, artifact.mimeType)) {
        seenImages.add(`artifact:${artifact.artifactId}`);
      } else {
        const key = `artifact:${artifact.artifactId}`;
        if (!seenFiles.has(key)) {
          seenFiles.set(key, { key, name });
        }
      }
      continue;
    }
    const driveMatch = DRIVE_ITEM_MENTION_RE.exec(href);
    if (driveMatch?.[1]) {
      const itemId = driveMatch[1];
      if (externalDriveItemIds.has(itemId)) continue;
      const key = `drive:${itemId}`;
      if (!seenFiles.has(key)) {
        seenFiles.set(key, {
          key,
          name: cleanMentionLabel(link.label, itemId),
        });
      }
    }
  }

  const files = Array.from(seenFiles.values());
  const imageCount = seenImages.size;
  return {
    imageCount,
    files,
    totalCount: imageCount + files.length,
  };
}
