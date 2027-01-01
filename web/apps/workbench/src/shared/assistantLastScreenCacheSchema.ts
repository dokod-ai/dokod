import { findRichTextMarkdownLinks } from "@dokod/ui-rich-text/core";
import type { ConversationMessage } from "@dokod/sdk";

export const ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION = 1;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES = 512 * 1024;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_MESSAGES = 40;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_REPLIES = 5;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_TAIL_MESSAGES = 15;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_TEXT_CHARS = 8_000;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_TITLE_CHARS = 120;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_ATTACHMENT_NAME_CHARS = 160;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_MIME_CHARS = 80;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_ATTACHMENTS_PER_MESSAGE = 12;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_CHOICES = 4;
export const ASSISTANT_LAST_SCREEN_CACHE_MAX_CHOICE_CHARS = 120;
export const ASSISTANT_LAST_SCREEN_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const ASSISTANT_SYNC_INDICATOR_ANTI_FLASH_MS = 120;
export const ASSISTANT_SYNC_INDICATOR_MIN_DWELL_MS = 450;

export type CachedPreviewMessageRole = "user" | "assistant";
export type CachedPreviewMessageStatus =
  | "completed"
  | "failed"
  | "interrupted"
  | "canceled";

export interface CachedPreviewAttachmentMeta {
  readonly type: "image" | "file";
  readonly name: string;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
}

export interface PreviewImageMetrics {
  readonly width?: number;
  readonly height?: number;
  readonly sizeBytes?: number;
}

export interface CachedPreviewImage extends PreviewImageMetrics {
  readonly src: string;
}

export interface CachedPreviewMessage {
  readonly id: string;
  readonly threadId: string;
  readonly runId: string;
  readonly ordinal: string;
  readonly role: CachedPreviewMessageRole;
  readonly status: CachedPreviewMessageStatus;
  readonly occurredAtUnixMs: string;
  readonly text: string;
  readonly textTruncated?: boolean;
  readonly choices?: readonly string[];
  readonly images?: readonly CachedPreviewImage[];
  readonly attachments?: readonly CachedPreviewAttachmentMeta[];
}

export interface AssistantLastScreenPreview {
  readonly schemaVersion: typeof ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION;
  readonly epoch: number;
  readonly accountId: string;
  readonly routerConversationId: string;
  readonly threadId: string;
  readonly agentKey: string;
  readonly title: string;
  readonly isMain: boolean;
  readonly savedAt: number;
  readonly messages: readonly CachedPreviewMessage[];
}

export interface PreviewCandidateMessage extends ConversationMessage {
  readonly optimisticPrompt?: boolean;
}

const SIGNED_OR_EPHEMERAL_URL_RE =
  /(?:^(?:data|blob):|[?#&](?:x-amz-signature|x-amz-credential|x-amz-security-token|x-amz-date|x-goog-signature|x-goog-credential|googleaccessid|signature|expires|sig|token|ticket|access_token|id_token|refresh_token|auth|api_key|apikey|secret|code)=|\/v1\/(?:files|attachments|artifacts|drive)\/[^\s)]*\/(?:content|download)|[?&]render=inline\b)/iu;

const FENCED_BLOCK_RE = /(`{3,}|~{3,})[ \t]*([^\n`]*)\n([\s\S]*?)(?:\n\1[ \t]*(?=\n|$)|$)/gu;
const FULL_HTML_PAYLOAD_RE = /(?:<!doctype\s+html\b|<html\b|<script\b|<iframe\b)/iu;
const HTML_FENCE_MAX_SNIPPET_CHARS = 1_500;
const RAW_HTML_DOCUMENT_RE = /(?:<!doctype\s+html\b[\s\S]*$|<html\b[^>]*>[\s\S]*?(?:<\/html>|$)|<(?:script|style|iframe)\b[^>]*>[\s\S]*?(?:<\/(?:script|style|iframe)>|$))/giu;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu;
const BARE_URL_RE = /\b(?:https?:\/\/|data:|blob:)[^\s<>()]+/giu;

export function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 3;
}

function truncateCodePoints(value: string, maxChars: number): { readonly text: string; readonly truncated: boolean } {
  if (value.length <= maxChars) {
    return { text: value, truncated: false };
  }
  let end = 0;
  let count = 0;
  for (const point of value) {
    if (count === maxChars) return { text: value.slice(0, end).trimEnd(), truncated: true };
    end += point.length;
    count++;
  }
  return { text: value, truncated: false };
}

export function isSignedOrEphemeralUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  return SIGNED_OR_EPHEMERAL_URL_RE.test(trimmed);
}

function scrubUrlsInText(text: string): string {
  let out = text.replace(MARKDOWN_IMAGE_RE, (_match, alt: string, url: string) => {
    if (isSignedOrEphemeralUrl(url)) {
      const label = alt.trim();
      return label ? `[${label}]` : "";
    }
    return _match;
  });
  out = out.replace(MARKDOWN_LINK_RE, (_match, label: string, url: string) => {
    if (isSignedOrEphemeralUrl(url)) {
      return label.trim();
    }
    return _match;
  });
  out = out.replace(BARE_URL_RE, (url) => (isSignedOrEphemeralUrl(url) ? "" : url));
  return out;
}

export function sanitizeInlineLabel(raw: string, maxChars: number): string {
  if (!raw) return "";
  let cleaned = raw.replace(/\r\n?/g, " ").replace(RAW_HTML_DOCUMENT_RE, "");
  cleaned = scrubUrlsInText(cleaned);
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  return truncateCodePoints(cleaned, maxChars).text;
}

/**
 * Strips raw HTML document bodies, full HTML/SVG document fences, inline choices fences,
 * and short-lived signed/fragment-credential/data/blob URLs while keeping ordinary short
 * HTML code snippets and normal documentation links (such as `?render=compact`).
 */
export function sanitizePreviewText(
  raw: string,
  maxChars: number = ASSISTANT_LAST_SCREEN_CACHE_MAX_TEXT_CHARS,
): { readonly text: string; readonly truncated: boolean } {
  if (!raw) return { text: "", truncated: false };
  const normalized = raw.replace(/\r\n?/g, "\n");
  const preservedFences: string[] = [];
  const placeholderPrefix = "\uE000FENCE_";
  const placeholderSuffix = "\uE001";

  let cleaned = normalized.replace(
    FENCED_BLOCK_RE,
    (fullMatch, _fence: string, infoRaw: string, body: string) => {
      const lang = infoRaw.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      if (lang === "choices") {
        return "";
      }
      if (
        (lang === "html" || lang === "htm" || lang === "svg" || lang === "xhtml") &&
        (FULL_HTML_PAYLOAD_RE.test(body) || body.length > HTML_FENCE_MAX_SNIPPET_CHARS)
      ) {
        return "";
      }
      const safeBlock = scrubUrlsInText(fullMatch);
      const token = `${placeholderPrefix}${preservedFences.length}${placeholderSuffix}`;
      preservedFences.push(safeBlock);
      return token;
    },
  );

  cleaned = cleaned.replace(RAW_HTML_DOCUMENT_RE, "");
  cleaned = scrubUrlsInText(cleaned);
  cleaned = cleaned.replace(
    new RegExp(`${placeholderPrefix}(\\d+)${placeholderSuffix}`, "g"),
    (_match, idx: string) => preservedFences[Number(idx)] ?? "",
  );
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();
  if (!cleaned) return { text: "", truncated: false };
  return truncateCodePoints(cleaned, maxChars);
}

export function fitsAssistantPreviewByteBudget(
  preview: AssistantLastScreenPreview,
  maxBytes: number = ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES,
): boolean {
  try {
    const serialized = JSON.stringify(preview);
    return typeof serialized === "string" && utf8ByteLength(serialized) <= maxBytes;
  } catch {
    return false;
  }
}

export function previewChoicesByMessageId(messages: readonly CachedPreviewMessage[]) {
  const choices = new Map<string, readonly string[]>();
  for (const message of messages) {
    if (message.role === "assistant" && message.choices?.length) {
      choices.set(message.id, message.choices);
    }
  }
  return choices;
}

export function parsePreviewChoices(raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const choices: string[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, 16)) {
    if (typeof item !== "string") continue;
    const cleaned = sanitizeInlineLabel(item, ASSISTANT_LAST_SCREEN_CACHE_MAX_CHOICE_CHARS);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    choices.push(cleaned);
    if (choices.length === ASSISTANT_LAST_SCREEN_CACHE_MAX_CHOICES) break;
  }
  return choices.length > 0 ? choices : undefined;
}

export function parseAttachmentMeta(raw: unknown): CachedPreviewAttachmentMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== "image" && obj.type !== "file") return null;
  if (typeof obj.name !== "string" || !obj.name.trim()) return null;
  const name = sanitizeInlineLabel(obj.name, ASSISTANT_LAST_SCREEN_CACHE_MAX_ATTACHMENT_NAME_CHARS);
  if (!name) return null;
  const mimeType =
    typeof obj.mimeType === "string" && obj.mimeType.trim()
      ? truncateCodePoints(obj.mimeType.trim(), ASSISTANT_LAST_SCREEN_CACHE_MAX_MIME_CHARS).text
      : undefined;
  const sizeBytes =
    typeof obj.sizeBytes === "number" && Number.isFinite(obj.sizeBytes) && obj.sizeBytes >= 1
      ? Math.floor(obj.sizeBytes)
      : undefined;
  return {
    type: obj.type,
    name,
    ...(mimeType ? { mimeType } : {}),
    ...(sizeBytes !== undefined ? { sizeBytes } : {}),
  };
}

/** Keep only complete pixel pairs and a separately valid byte count. */
export function previewImageMetrics(value: PreviewImageMetrics): PreviewImageMetrics {
  const { width, height, sizeBytes } = value;
  return {
    ...(width && height && width > 0 && height > 0 && Number.isSafeInteger(width) && Number.isSafeInteger(height)
      ? { width, height } : {}),
    ...(sizeBytes !== undefined && sizeBytes > 0 && Number.isSafeInteger(sizeBytes) ? { sizeBytes } : {}),
  };
}

// Always derive the reference from the scrubbed message, never from a resolved download URL.
export function previewImages(
  text: string,
  lookup: (src: string) => PreviewImageMetrics | undefined,
): CachedPreviewImage[] {
  const images: CachedPreviewImage[] = [];
  if (!text.includes("![")) return images;
  for (const { href, index } of findRichTextMarkdownLinks(text, { includeImages: true, skipCode: true })) {
    if (text[index - 1] !== "!") continue;
    const src = href.split(/\s+["']/u, 1)[0]!;
    if (isSignedOrEphemeralUrl(src) || images.some(image => image.src === src)) continue;
    const metrics = previewImageMetrics(lookup(src) ?? {});
    if (metrics.width || metrics.sizeBytes !== undefined) images.push({ src, ...metrics });
    if (images.length === ASSISTANT_LAST_SCREEN_CACHE_MAX_ATTACHMENTS_PER_MESSAGE) break;
  }
  return images;
}

function parseCachedMessage(raw: unknown, expectedThreadId: string): CachedPreviewMessage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id) return null;
  if (obj.threadId !== expectedThreadId) return null;
  if (obj.role !== "user" && obj.role !== "assistant") return null;
  if (
    obj.status !== "completed" &&
    obj.status !== "failed" &&
    obj.status !== "interrupted" &&
    obj.status !== "canceled"
  ) {
    return null;
  }
  const rawText = typeof obj.text === "string" ? obj.text : "";
  const { text, truncated } = sanitizePreviewText(rawText);
  let attachments: CachedPreviewAttachmentMeta[] | undefined;
  if (Array.isArray(obj.attachments) && obj.role === "user") {
    const parsed: CachedPreviewAttachmentMeta[] = [];
    for (const item of obj.attachments.slice(0, ASSISTANT_LAST_SCREEN_CACHE_MAX_ATTACHMENTS_PER_MESSAGE)) {
      const next = parseAttachmentMeta(item);
      if (next) parsed.push(next);
    }
    if (parsed.length > 0) attachments = parsed;
  }
  if (!text && !attachments) return null;
  const rawImages = obj.role === "assistant" && Array.isArray(obj.images)
    ? obj.images.slice(0, ASSISTANT_LAST_SCREEN_CACHE_MAX_ATTACHMENTS_PER_MESSAGE) : [];
  const images = rawImages.length ? previewImages(text, src => rawImages.find(image => image?.src === src)) : [];
  const choices = obj.role === "assistant" ? parsePreviewChoices(obj.choices) : undefined;
  return {
    id: obj.id,
    threadId: expectedThreadId,
    runId: typeof obj.runId === "string" ? obj.runId : "",
    ordinal: typeof obj.ordinal === "string" ? obj.ordinal : "0",
    role: obj.role,
    status: obj.status,
    occurredAtUnixMs: typeof obj.occurredAtUnixMs === "string" ? obj.occurredAtUnixMs : "0",
    text,
    ...(obj.textTruncated === true || truncated ? { textTruncated: true } : {}),
    ...(choices ? { choices } : {}),
    ...(images.length ? { images } : {}),
    ...(attachments ? { attachments } : {}),
  };
}

/**
 * Strictly validates and re-whitelists a cached preview record from IndexedDB.
 * Rejects mismatched accounts, stale epochs, older/newer schema versions, or expired records.
 */
export function parseAssistantLastScreenPreview(
  raw: unknown,
  options: {
    readonly expectedAccountId: string;
    readonly minEpoch: number;
    readonly now?: number;
    readonly ttlMs?: number;
  },
): AssistantLastScreenPreview | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION) return null;
  if (typeof obj.accountId !== "string" || !obj.accountId || obj.accountId !== options.expectedAccountId) {
    return null;
  }
  if (typeof obj.epoch !== "number" || !Number.isFinite(obj.epoch) || obj.epoch < options.minEpoch) {
    return null;
  }
  if (typeof obj.routerConversationId !== "string" || !obj.routerConversationId) return null;
  if (typeof obj.threadId !== "string" || !obj.threadId) return null;
  if (typeof obj.savedAt !== "number" || !Number.isFinite(obj.savedAt)) return null;
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? ASSISTANT_LAST_SCREEN_CACHE_TTL_MS;
  if (ttlMs > 0 && now - obj.savedAt > ttlMs) return null;
  if (!Array.isArray(obj.messages) || obj.messages.length === 0) return null;
  const messages: CachedPreviewMessage[] = [];
  for (const item of obj.messages.slice(-ASSISTANT_LAST_SCREEN_CACHE_MAX_MESSAGES)) {
    const parsed = parseCachedMessage(item, obj.threadId);
    if (parsed) messages.push(parsed);
  }
  if (messages.length === 0) return null;
  return {
    schemaVersion: ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION,
    epoch: Math.floor(obj.epoch),
    accountId: obj.accountId,
    routerConversationId: obj.routerConversationId,
    threadId: obj.threadId,
    agentKey: typeof obj.agentKey === "string" && obj.agentKey.trim() ? obj.agentKey.trim() : "codex",
    title:
      typeof obj.title === "string"
        ? sanitizeInlineLabel(obj.title, ASSISTANT_LAST_SCREEN_CACHE_MAX_TITLE_CHARS)
        : "",
    isMain: obj.isMain === true,
    savedAt: obj.savedAt,
    messages,
  };
}

/**
 * Uses the existing `dokod.assistant.tabs.v1.<accountId>` selection to decide whether
 * the single cached preview matches the currently selected tab.
 */
export function matchesSelectedAssistantTab(
  preview: Pick<AssistantLastScreenPreview, "routerConversationId" | "isMain">,
  activeTabId: string,
  hasLocalDraft: boolean,
): boolean {
  if (hasLocalDraft) return false;
  if (activeTabId) {
    return preview.routerConversationId === activeTabId;
  }
  return preview.isMain;
}

/**
 * Computes newly arrived tail message IDs when authoritative dialogue replaces the preview.
 * Only messages strictly newer than the preview tail animate in.
 */
export function computeHydratedTailMessageIds(
  previewMessages: readonly Pick<CachedPreviewMessage, "id" | "ordinal">[],
  liveMessages: readonly Pick<ConversationMessage, "id" | "ordinal">[],
): Set<string> {
  const out = new Set<string>();
  if (previewMessages.length === 0 || liveMessages.length === 0) {
    return out;
  }
  const previewIds = new Set<string>();
  let maxPreviewOrdinal = 0;
  for (const msg of previewMessages) {
    previewIds.add(msg.id);
    const ord = Number(msg.ordinal) || 0;
    if (ord > maxPreviewOrdinal) maxPreviewOrdinal = ord;
  }
  let lastKnownIndex = -1;
  for (let i = 0; i < liveMessages.length; i += 1) {
    if (previewIds.has(liveMessages[i]!.id)) {
      lastKnownIndex = i;
    }
  }
  for (let i = 0; i < liveMessages.length; i += 1) {
    const msg = liveMessages[i]!;
    if (previewIds.has(msg.id)) continue;
    const ord = Number(msg.ordinal) || 0;
    const isTailByOrdinal = maxPreviewOrdinal > 0 && ord > maxPreviewOrdinal;
    const isTailByIndex = lastKnownIndex >= 0 && i > lastKnownIndex;
    if (isTailByOrdinal || isTailByIndex) {
      out.add(msg.id);
    }
  }
  return out;
}

/**
 * Projects a strictly whitelisted cached preview into read-only ConversationMessage entries
 * suitable for `projectDokodConversation`. Contains zero signed URLs, tool payloads, or drafts.
 */
export function toPreviewConversationMessages(
  preview: AssistantLastScreenPreview,
  actorUserId: string,
): (ConversationMessage & { actorUserId?: string })[] {
  return preview.messages.map((msg) => {
    const base: ConversationMessage & { actorUserId?: string } = {
      id: msg.id,
      threadId: msg.threadId,
      runId: msg.runId,
      commandId: "",
      ordinal: msg.ordinal,
      version: "1",
      role: msg.role,
      kind: "text",
      status: msg.status,
      occurredAtUnixMs: msg.occurredAtUnixMs,
      createdAtUnixMs: msg.occurredAtUnixMs,
      updatedAtUnixMs: msg.occurredAtUnixMs,
    };
    if (msg.role === "user") {
      return {
        ...base,
        actorUserId,
        input: {
          text: msg.text,
          content: [
            ...(msg.attachments ?? []).map((att) => ({
              type: att.type,
              name: att.name,
              ...(att.mimeType ? { mimeType: att.mimeType } : {}),
              ...(att.sizeBytes !== undefined ? { sizeBytes: att.sizeBytes } : {}),
            })),
            ...(msg.text ? [{ type: "text", text: msg.text }] : []),
          ],
        },
      };
    }
    return {
      ...base,
      semantics: { userVisibleAssistantResponse: true },
      textBody: { text: msg.text },
    };
  });
}

export function cachedImage(preview: AssistantLastScreenPreview, id: string, runId: string, src: string) {
  return preview.messages.find(m => m.id === id && m.runId === runId)?.images?.find(image => image.src === src);
}
