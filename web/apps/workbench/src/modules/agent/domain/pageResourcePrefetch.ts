import { findRichTextMarkdownLinks } from "@dokod/ui-rich-text/core";
import { parseDriveItemMention } from "../../drive/contract";
import {
  parseUnresolvedWorkspaceFileLink,
  parseWorkspaceFileMentionLink,
} from "../../../shared/chat/markdownPlugins";
import type { ConversationMessage } from "./models";
import { parseDokodArtifactMention } from "./runDeliverables";
import { parseWebPreviewMention } from "./webPreviewMentions";

export interface PagePrefetchFileHint {
  readonly attachmentId?: string;
  readonly fileName: string;
  readonly mimeType?: string;
}

export interface PagePrefetchRunOutputRef {
  readonly threadId?: string;
  readonly runId: string;
}

export interface PagePrefetchTargets {
  /** Attachments that should resolve URL and decode as an image (chat images & card covers). */
  readonly imageAttachmentIds: readonly string[];
  /** Non-image file attachments whose metadata/cover screenshot should be resolved without downloading the file body. */
  readonly fileAttachmentIds: readonly string[];
  /** File name / MIME hints from links so viewer chunks can warm before attachment resolution finishes. */
  readonly fileHints: readonly PagePrefetchFileHint[];
  /** Direct HTTPS image URLs embedded via Markdown `![alt](https://...)`. */
  readonly directImageUrls: readonly string[];
  /** Run output targets whose messages cite `file://` workspace outputs (including cross-thread Task links). */
  readonly runOutputRefs: readonly PagePrefetchRunOutputRef[];
  /** Drive item IDs whose summary metadata should be warmed. */
  readonly driveItemIds: readonly string[];
  /** External website preview URLs whose DNS/TLS origins can be warmed. */
  readonly webPreviewUrls: readonly string[];
}

const FENCED_CODE_BLOCK_RE = /(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/gu;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/gu;
const NON_IMAGE_DIRECT_EXT_RE = /\.(?:mp4|m4v|mov|webm|ogv|mp3|wav|ogg|m4a|aac|flac|opus)(?:[?#]|$)/iu;

function pushUnique(list: string[], seen: Set<string>, value: string | undefined): void {
  const trimmed = value?.trim();
  if (!trimmed || seen.has(trimmed)) return;
  seen.add(trimmed);
  list.push(trimmed);
}

function isDirectHttpsImageUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || NON_IMAGE_DIRECT_EXT_RE.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function isImageMime(mimeType?: string): boolean {
  const normalized = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return normalized.startsWith("image/");
}

/**
 * Extracts prefetchable media, file metadata, and web-preview cover targets
 * from a prefetched older history page. Scans newest-to-oldest so resources
 * closest to the user's upward scroll viewport are warmed first.
 */
export function extractPagePrefetchTargets(
  messages: readonly ConversationMessage[],
  origin?: string,
): PagePrefetchTargets {
  const imageAttachmentIds: string[] = [];
  const fileAttachmentIds: string[] = [];
  const fileHints: PagePrefetchFileHint[] = [];
  const directImageUrls: string[] = [];
  const runOutputRefs: PagePrefetchRunOutputRef[] = [];
  const driveItemIds: string[] = [];
  const webPreviewUrls: string[] = [];

  const seenImages = new Set<string>();
  const seenFiles = new Set<string>();
  const seenFileHints = new Set<string>();
  const seenDirectUrls = new Set<string>();
  const seenRuns = new Set<string>();
  const seenDrive = new Set<string>();
  const seenWebUrls = new Set<string>();

  const pushRunOutputRef = (refRunId: string | undefined, refThreadId?: string) => {
    const trimmedRun = refRunId?.trim();
    if (!trimmedRun) return;
    const trimmedThread = refThreadId?.trim() || undefined;
    const key = `${trimmedThread ?? ""}\0${trimmedRun}`;
    if (seenRuns.has(key)) return;
    seenRuns.add(key);
    runOutputRefs.push(trimmedThread ? { threadId: trimmedThread, runId: trimmedRun } : { runId: trimmedRun });
  };

  const pushFileHint = (hint: PagePrefetchFileHint) => {
    const fileName = hint.fileName.trim();
    const mimeType = hint.mimeType?.trim() || undefined;
    if (!fileName && !mimeType) return;
    const key = `${hint.attachmentId ?? ""}\0${fileName.toLowerCase()}\0${mimeType?.toLowerCase() ?? ""}`;
    if (seenFileHints.has(key)) return;
    seenFileHints.add(key);
    fileHints.push({
      ...(hint.attachmentId ? { attachmentId: hint.attachmentId } : {}),
      fileName,
      ...(mimeType ? { mimeType } : {}),
    });
  };

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    const runId = message.runId?.trim() || "";

    // 1. Structured user input blocks (uploaded images & files).
    const blocks = message.input?.content;
    if (blocks?.length) {
      for (const block of blocks) {
        const attachmentId = block.attachmentId?.trim();
        if (!attachmentId) continue;
        if (block.type === "image" || isImageMime(block.mimeType)) {
          pushUnique(imageAttachmentIds, seenImages, attachmentId);
        } else {
          pushUnique(fileAttachmentIds, seenFiles, attachmentId);
        }
      }
    }

    // 1b. Tool call output images (MCP tool screenshots / generated images / other tools).
    const toolImageGroups = [
      message.agentItem?.item?.mcpToolCall?.images,
      message.agentItem?.item?.otherTool?.images,
    ];
    for (const toolImages of toolImageGroups) {
      if (!toolImages?.length) continue;
      for (const img of toolImages) {
        const attachmentId = img.attachmentId?.trim();
        if (attachmentId) {
          pushUnique(imageAttachmentIds, seenImages, attachmentId);
        }
      }
    }

    // 2. Markdown links & inline images in message text.
    const body = message.textBody?.text ?? message.input?.text ?? "";
    if (!body || !body.includes("](")) continue;

    // 2a. Markdown links `[label](href)` (skipping code blocks & `![...]` embeds).
    const mayHaveMentionOrLink =
      body.includes("mention:") ||
      body.includes("file://") ||
      body.includes("workbench/drive");
    if (mayHaveMentionOrLink) {
      for (const link of findRichTextMarkdownLinks(body, { skipCode: true })) {
        const driveRef = parseDriveItemMention(link.href, origin);
        if (driveRef) {
          pushUnique(driveItemIds, seenDrive, driveRef.id);
          continue;
        }
        const artifactRef = parseDokodArtifactMention(link.href);
        if (artifactRef) {
          if (artifactRef.screenshotId) {
            pushUnique(imageAttachmentIds, seenImages, artifactRef.screenshotId);
          }
          if (isImageMime(artifactRef.mimeType)) {
            pushUnique(imageAttachmentIds, seenImages, artifactRef.artifactId);
          } else {
            pushUnique(fileAttachmentIds, seenFiles, artifactRef.artifactId);
            pushFileHint({
              attachmentId: artifactRef.artifactId,
              fileName: link.label.replace(/^@+/u, "").trim(),
              mimeType: artifactRef.mimeType,
            });
          }
          continue;
        }
        const webPreviewRef = parseWebPreviewMention(link.href);
        if (webPreviewRef) {
          pushUnique(webPreviewUrls, seenWebUrls, webPreviewRef.url);
          if (webPreviewRef.screenshotId) {
            pushUnique(imageAttachmentIds, seenImages, webPreviewRef.screenshotId);
          }
          continue;
        }
        if (link.href.includes("file://")) {
          const unresolvedWorkspaceFile = parseUnresolvedWorkspaceFileLink(link.href, link.label);
          if (unresolvedWorkspaceFile && unresolvedWorkspaceFile.entryKind === "file") {
            if (unresolvedWorkspaceFile.threadId && unresolvedWorkspaceFile.runId) {
              pushRunOutputRef(unresolvedWorkspaceFile.runId, unresolvedWorkspaceFile.threadId);
            } else if (runId) {
              pushRunOutputRef(runId);
            }
            const pathFileName =
              unresolvedWorkspaceFile.path.slice(unresolvedWorkspaceFile.path.lastIndexOf("/") + 1) ||
              unresolvedWorkspaceFile.label;
            pushFileHint({ fileName: pathFileName });
          } else if (runId && parseWorkspaceFileMentionLink(link.href, link.label)) {
            pushRunOutputRef(runId);
          }
        }
      }
    }

    // 2b. Inline Markdown images `![alt](src)` (outside fenced code blocks).
    if (body.includes("![")) {
      const withoutFences = body.includes("```") || body.includes("~~~")
        ? body.replace(FENCED_CODE_BLOCK_RE, "\n")
        : body;
      MARKDOWN_IMAGE_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = MARKDOWN_IMAGE_RE.exec(withoutFences)) !== null) {
        const alt = match[1] ?? "";
        const rawSrc = (match[2] ?? "").trim().replace(/^<|>$/gu, "");
        if (!rawSrc) continue;
        const artifactRef = parseDokodArtifactMention(rawSrc);
        if (artifactRef) {
          if (artifactRef.screenshotId) {
            pushUnique(imageAttachmentIds, seenImages, artifactRef.screenshotId);
          }
          if (!artifactRef.mimeType || isImageMime(artifactRef.mimeType)) {
            pushUnique(imageAttachmentIds, seenImages, artifactRef.artifactId);
          } else {
            pushUnique(fileAttachmentIds, seenFiles, artifactRef.artifactId);
          }
          continue;
        }
        if (rawSrc.includes("file://")) {
          const unresolvedWorkspaceFile = parseUnresolvedWorkspaceFileLink(rawSrc, alt);
          if (unresolvedWorkspaceFile) {
            if (unresolvedWorkspaceFile.threadId && unresolvedWorkspaceFile.runId) {
              pushRunOutputRef(unresolvedWorkspaceFile.runId, unresolvedWorkspaceFile.threadId);
            } else if (runId) {
              pushRunOutputRef(runId);
            }
          }
          continue;
        }
        if (isDirectHttpsImageUrl(rawSrc)) {
          pushUnique(directImageUrls, seenDirectUrls, rawSrc);
        }
      }
    }
  }

  return {
    imageAttachmentIds,
    fileAttachmentIds: fileAttachmentIds.filter((id) => !seenImages.has(id)),
    fileHints,
    directImageUrls,
    runOutputRefs,
    driveItemIds,
    webPreviewUrls,
  };
}
