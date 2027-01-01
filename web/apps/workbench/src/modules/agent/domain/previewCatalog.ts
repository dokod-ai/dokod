import { conversationMessageText } from "../../../shared/chat/conversation";
import { parseMessageTimestampMs } from "../../../shared/chat/messageTimestamp";
import type { ConversationMessage } from "./models";

import { historicalInput } from "./historicalInput";
import { extractRunDeliverables, parseDokodArtifactMention } from "./runDeliverables";
import { regionImageNames } from "./inputMentions";
import {
  publishedReplyBodyText,
  validReplyAttachmentId,
  type PublishedReplyContent,
} from "./publishedReplies";

export type ThreadPreviewCatalogSource =
  | {
      readonly key: string;
      readonly kind: "website";
      readonly title: string;
      readonly subtitle: string;
      readonly url: string;
      readonly messageId?: string;
      readonly createdAtMs?: number;
      readonly runId?: string;
      readonly replyId?: string;
    }
  | {
      readonly key: string;
      readonly kind: "image" | "file";
      readonly title: string;
      readonly subtitle: string;
      readonly attachmentId: string;
      readonly mimeType?: string;
      readonly messageId?: string;
      readonly createdAtMs?: number;
      readonly runId?: string;
      readonly replyId?: string;
    }
  | {
      readonly key: string;
      readonly kind: "image";
      readonly title: string;
      readonly subtitle: string;
      readonly imageUrl: string;
      readonly messageId?: string;
      readonly createdAtMs?: number;
      readonly runId?: string;
      readonly replyId?: string;
    }
  | {
      readonly key: string;
      readonly kind: "file";
      readonly title: string;
      readonly subtitle: string;
      readonly driveItemId: string;
      readonly messageId?: string;
      readonly createdAtMs?: number;
      readonly runId?: string;
      readonly replyId?: string;
    };

export const MAX_PREVIEW_CATALOG_ITEMS = 200;

const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/iu;
const FENCED_CODE_RE = /(^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}\2[ \t]*(?=\n|$)|$)/gu;
const INLINE_CODE_RE = /(`+)[\s\S]*?\1/gu;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/gu;

function isImageAttachment(name: string, mimeType?: string): boolean {
  if (mimeType && /^image\//iu.test(mimeType.trim())) return true;
  return IMAGE_FILE_EXT_RE.test(name.trim());
}

function stripCodeRegions(markdown: string): string {
  return markdown.replace(FENCED_CODE_RE, "\n").replace(INLINE_CODE_RE, " ");
}

function imageNameFromUrl(url: URL): string {
  const segment = url.pathname.split("/").filter(Boolean).pop();
  if (!segment) return url.host;
  try {
    return decodeURIComponent(segment) || url.host;
  } catch {
    return segment || url.host;
  }
}

function collectMarkdownItems(
  body: string,
  origin: string,
  upsert: (item: ThreadPreviewCatalogSource) => void,
): void {
  if (!body) return;

  for (const deliverable of extractRunDeliverables([body], origin)) {
    if (deliverable.kind === "web-preview") {
      upsert({
        key: `web:${deliverable.url}`,
        kind: "website",
        title: deliverable.title,
        subtitle: deliverable.host,
        url: deliverable.url,
      });
      continue;
    }
    if (deliverable.kind === "artifact") {
      const kind = isImageAttachment(deliverable.name, deliverable.mimeType) ? "image" : "file";
      upsert({
        key: `attachment:${deliverable.artifactId}`,
        kind,
        title: deliverable.name,
        subtitle: deliverable.mimeType ?? "",
        attachmentId: deliverable.artifactId,
        mimeType: deliverable.mimeType,
      });
      continue;
    }
    upsert({
      key: `drive-item:${deliverable.itemId}`,
      kind: "file",
      title: deliverable.name,
      subtitle: "",
      driveItemId: deliverable.itemId,
    });
  }

  const stripped = stripCodeRegions(body);
  MARKDOWN_IMAGE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MARKDOWN_IMAGE_RE.exec(stripped)) !== null) {
    const alt = (match[1] ?? "").trim();
    const rawSrc = (match[2] ?? match[3] ?? "").trim();
    if (!rawSrc) continue;
    const artifact = parseDokodArtifactMention(rawSrc);
    if (artifact) {
      upsert({
        key: `attachment:${artifact.artifactId}`,
        kind: "image",
        title: alt,
        subtitle: artifact.mimeType ?? "",
        attachmentId: artifact.artifactId,
        mimeType: artifact.mimeType || "image/*",
      });
      continue;
    }
    try {
      const url = new URL(rawSrc);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;
      upsert({
        key: `image-url:${url.href}`,
        kind: "image",
        title: alt || imageNameFromUrl(url),
        subtitle: url.host,
        imageUrl: url.href,
      });
    } catch {
      // Ignore relative or invalid image URLs.
    }
  }
}

const TERMINAL_PREVIEW_CACHE_LIMIT = 400;
const terminalMessagePreviewCache = new Map<
  string,
  {
    readonly origin: string;
    readonly text: string;
    readonly items: readonly ThreadPreviewCatalogSource[];
  }
>();

function collectMarkdownItemsForMessage(
  message: ConversationMessage,
  body: string,
  origin: string,
  upsert: (item: ThreadPreviewCatalogSource) => void,
): void {
  if (!body || !body.includes("](")) return;
  const isTerminal = message.status !== "running";
  if (isTerminal) {
    const cacheKey = `${message.id}\0${message.version}\0${message.status}`;
    const cached = terminalMessagePreviewCache.get(cacheKey);
    if (cached && cached.origin === origin && cached.text === body) {
      terminalMessagePreviewCache.delete(cacheKey);
      terminalMessagePreviewCache.set(cacheKey, cached);
      for (const item of cached.items) upsert(item);
      return;
    }
    const collected: ThreadPreviewCatalogSource[] = [];
    collectMarkdownItems(body, origin, (item) => collected.push(item));
    if (terminalMessagePreviewCache.size >= TERMINAL_PREVIEW_CACHE_LIMIT) {
      const oldest = terminalMessagePreviewCache.keys().next();
      if (!oldest.done) terminalMessagePreviewCache.delete(oldest.value);
    }
    terminalMessagePreviewCache.set(cacheKey, { origin, text: body, items: collected });
    for (const item of collected) upsert(item);
    return;
  }
  collectMarkdownItems(body, origin, upsert);
}

export interface PreviewCatalogChannelReply {
  readonly id?: string;
  readonly runId?: string;
  readonly createdAt?: string;
  readonly text: string;
  readonly content?: readonly PublishedReplyContent[];
}

export interface ExtractThreadPreviewCatalogOptions {
  readonly limit?: number;
}

/**
 * Collects previewable websites, images, files and Drive deliverables from
 * already-loaded conversation messages, newest first. Pure in-memory read —
 * never contacts or wakes any sandbox.
 */
export function extractThreadPreviewCatalog(
  messages: readonly ConversationMessage[],
  channelReplies: readonly PreviewCatalogChannelReply[],
  origin: string,
  options?: ExtractThreadPreviewCatalogOptions,
): ThreadPreviewCatalogSource[] {
  const limit = options?.limit ?? MAX_PREVIEW_CATALOG_ITEMS;
  const byKey = new Map<string, ThreadPreviewCatalogSource>();
  const upsert = (next: ThreadPreviewCatalogSource) => {
    const existing = byKey.get(next.key);
    let merged = next;
    if (existing) {
      byKey.delete(next.key);
      // Preserve a descriptive title if a later occurrence only carries a fallback host or empty alt.
      if (
        existing.title &&
        existing.title !== existing.subtitle &&
        (!next.title || next.title === next.subtitle)
      ) {
        merged = { ...next, title: existing.title };
      }
      if (!merged.messageId && existing.messageId) {
        merged = { ...merged, messageId: existing.messageId };
      }
      if (merged.createdAtMs === undefined && existing.createdAtMs !== undefined) {
        merged = { ...merged, createdAtMs: existing.createdAtMs };
      }
      if (!merged.runId && existing.runId) {
        merged = { ...merged, runId: existing.runId };
      }
      if (!merged.replyId && existing.replyId) {
        merged = { ...merged, replyId: existing.replyId };
      }
    }
    byKey.set(merged.key, merged);
  };

  for (const message of messages) {
    const runId = message.runId || undefined;
    const messageId = message.id || undefined;
    const createdAtMs = parseMessageTimestampMs(
      message.occurredAtUnixMs || message.createdAtUnixMs,
    ) || undefined;
    const upsertFromMessage = (item: ThreadPreviewCatalogSource) =>
      upsert({
        ...item,
        ...(messageId ? { messageId } : {}),
        ...(createdAtMs !== undefined ? { createdAtMs } : {}),
        ...(runId ? { runId } : {}),
      });

    if (message.role === "user") {
      const blocks = historicalInput(message);
      if (blocks) {
        const hiddenRegionScreenshots = regionImageNames("", message.input);
        for (const block of blocks) {
          if (block.type !== "text") continue;
          for (const name of regionImageNames(block.text)) {
            hiddenRegionScreenshots.add(name);
          }
        }
        for (const block of blocks) {
          if (block.type === "text") {
            if (block.text) collectMarkdownItemsForMessage(message, block.text, origin, upsertFromMessage);
            continue;
          }
          if (block.type !== "image" && block.type !== "file") continue;
          if (block.type === "image" && hiddenRegionScreenshots.has(block.name)) continue;
          upsertFromMessage({
            key: `attachment:${block.attachmentId}`,
            kind: block.type,
            title: block.name,
            subtitle: block.mimeType || "",
            attachmentId: block.attachmentId,
            mimeType: block.mimeType || (block.type === "image" ? "image/*" : undefined),
          });
        }
      } else {
        const userText = conversationMessageText(message);
        if (userText) collectMarkdownItemsForMessage(message, userText, origin, upsertFromMessage);
      }
      continue;
    }

    if (message.role !== "assistant" || message.notice || message.kind !== "text") {
      continue;
    }
    const text = conversationMessageText(message);
    if (text) collectMarkdownItemsForMessage(message, text, origin, upsertFromMessage);
  }

  for (const reply of channelReplies) {
    const runId = reply.runId || undefined;
    const replyId = reply.id || undefined;
    const messageId = replyId ? `channel-reply:${replyId}` : undefined;
    const parsedTime = reply.createdAt ? Date.parse(reply.createdAt) : Number.NaN;
    const createdAtMs = Number.isFinite(parsedTime) ? parsedTime : undefined;
    const replyText = publishedReplyBodyText(reply);
    if (replyText) {
      collectMarkdownItems(replyText, origin, (item) =>
        upsert({
          ...item,
          ...(messageId ? { messageId } : {}),
          ...(createdAtMs !== undefined ? { createdAtMs } : {}),
          ...(runId ? { runId } : {}),
          ...(replyId ? { replyId } : {}),
        }),
      );
    }
    for (const block of reply.content ?? []) {
      const attachmentId = validReplyAttachmentId(block.attachmentId);
      if (!attachmentId || block.type === "text") continue;
      const mimeType = block.mimeType?.trim() || undefined;
      const name = block.name?.trim() || "";
      const isImage =
        block.type === "image" || isImageAttachment(name, mimeType);
      upsert({
        key: `attachment:${attachmentId}`,
        kind: isImage ? "image" : "file",
        title: name,
        subtitle: mimeType || "",
        attachmentId,
        mimeType: mimeType || (isImage ? "image/*" : undefined),
        ...(messageId ? { messageId } : {}),
        ...(createdAtMs !== undefined ? { createdAtMs } : {}),
        ...(runId ? { runId } : {}),
        ...(replyId ? { replyId } : {}),
      });
    }
  }

  const all = Array.from(byKey.values()).reverse();
  return limit > 0 ? all.slice(0, limit) : all;
}
