import { conversationMessageText, type DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { extractInlineChoices } from "../../../shared/chat/inlineChoices";
import { isSuppressedNativeAssistantText } from "../../../shared/chat/publishedReplySuppression";
import type { Run, VoiceCallRecord } from "@dokod/sdk";
import type { ConversationMessage } from "./models";
import { isValidAttachmentId, parseDokodArtifactMention } from "./runDeliverables";

export interface PublishedReplyContent {
  readonly type: string;
  readonly text?: string;
  readonly attachmentId?: string;
  readonly name?: string;
  readonly mimeType?: string;
  readonly sizeBytes?: string;
}

export interface PublishedReply {
  readonly id: string;
  readonly routerConversationId: string;
  readonly runId: string;
  readonly inputId?: string;
  readonly kind: string;
  readonly origin: string;
  readonly channel?: string;
  readonly runInputChannels?: readonly string[];
  readonly text: string;
  readonly content?: readonly PublishedReplyContent[];
  readonly createdAt: string;
  readonly taskThreadId?: string;
  readonly handoffId?: string;
  readonly referenceMessageId?: string;
  /** Set on the record of an ended call, which stands on the owner's side and is not an answer. */
  readonly voiceCall?: VoiceCallRecord;
  readonly question?: {
    readonly pending?: boolean;
    readonly interactionId?: string;
    readonly kind?: string;
    readonly decisionState?: string;
  } | null;
}

const EMBED_MEDIA_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|mp4|m4v|mov|webm|ogv|mp3|wav|ogg|m4a|aac|flac|opus)$/iu;
const ARTIFACT_MENTION_URL_RE = /mention:\/\/artifact\/[^\s)>"]+/gu;

export function validReplyAttachmentId(raw?: string): string {
  const id = raw?.trim() ?? "";
  if (!id || !isValidAttachmentId(id) || /[\s/\\]/u.test(id)) return "";
  return id;
}

function normalizeInlineLabel(raw?: string): string {
  return (raw ?? "").replace(/\r\n?|\n/gu, " ").trim();
}

export function isMediaReplyPart(part: PublishedReplyContent): boolean {
  if (part.type === "text") return false;
  return Boolean(validReplyAttachmentId(part.attachmentId) || normalizeInlineLabel(part.name));
}

export function publishedReplyHasMedia(
  reply: Pick<PublishedReply, "content">,
): boolean {
  return Boolean(reply.content?.some(isMediaReplyPart));
}

export function publishedReplyBodyText(
  reply: Partial<Pick<PublishedReply, "text" | "content">>,
): string {
  if (reply.text?.trim()) return reply.text;
  const parts: string[] = [];
  for (const part of reply.content ?? []) {
    if (part.type === "text" && part.text?.trim()) {
      parts.push(part.text);
    }
  }
  return parts.join("\n\n");
}

export function publishedReplyHasRenderableContent(
  reply: Pick<PublishedReply, "text" | "content">,
): boolean {
  return Boolean(publishedReplyBodyText(reply).trim()) || publishedReplyHasMedia(reply);
}

function isEmbeddableMediaPart(part: PublishedReplyContent): boolean {
  if (part.type === "image") return true;
  const mime = part.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (mime.startsWith("image/") || mime.startsWith("video/") || mime.startsWith("audio/")) {
    return true;
  }
  if (mime) return false;
  const name = normalizeInlineLabel(part.name);
  return Boolean(name && EMBED_MEDIA_EXT_RE.test(name));
}

function escapeMarkdownLabel(raw: string): string {
  return normalizeInlineLabel(raw).replace(/([\\[\]])/gu, "\\$1");
}

function escapeMarkdownPlainText(raw: string): string {
  return normalizeInlineLabel(raw).replace(/([\\`*_{}[\]()#+\-.!|>~])/gu, "\\$1");
}

function buildArtifactMentionHref(attachmentId: string, mimeType?: string): string {
  const encodedId = encodeURIComponent(attachmentId)
    .replace(/\(/gu, "%28")
    .replace(/\)/gu, "%29");
  const params = new URLSearchParams({ scopeId: "dokod" });
  const trimmedMime = mimeType?.trim();
  if (trimmedMime) params.set("mimeType", trimmedMime);
  return `mention://artifact/${encodedId}?${params.toString()}`;
}

function extractReferencedArtifactIds(text: string): Set<string> {
  const ids = new Set<string>();
  if (!text || !text.includes("mention://artifact/")) return ids;
  ARTIFACT_MENTION_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ARTIFACT_MENTION_URL_RE.exec(text)) !== null) {
    const parsed = parseDokodArtifactMention(match[0]);
    if (parsed) ids.add(parsed.artifactId);
  }
  return ids;
}

/**
 * Formats a published channel reply into Markdown preserving the exact part
 * ordering in `reply.content` (`text`, `image`, `file`), falling back to
 * `reply.text` for text-only replies without structured content blocks.
 */
export function formatPublishedReplyMarkdown(
  reply: Pick<PublishedReply, "text" | "content">,
  options?: {
    readonly transformText?: (text: string) => string;
    readonly fallbackImageLabel?: string;
    readonly fallbackFileLabel?: string;
  },
): string {
  const transformText = options?.transformText;
  const content = reply.content;
  if (!content?.length) {
    return transformText ? transformText(reply.text) : reply.text;
  }

  const combinedText = content
    .filter((part) => part.type === "text" && part.text)
    .map((part) => part.text ?? "")
    .join("\n\n");
  const referencedInText = extractReferencedArtifactIds(combinedText);
  const emittedAttachmentIds = new Set<string>();
  const blocks: string[] = [];

  let lastTextIdx = -1;
  for (let i = content.length - 1; i >= 0; i -= 1) {
    if (content[i]?.type === "text") {
      lastTextIdx = i;
      break;
    }
  }
  const hasTrailingMediaAfterLastText = lastTextIdx >= 0 && lastTextIdx < content.length - 1;
  let hoistedChoices: string[] = [];

  for (let i = 0; i < content.length; i += 1) {
    const part = content[i]!;
    if (part.type === "text") {
      const raw = part.text ?? "";
      let rendered = transformText ? transformText(raw) : raw;
      if (hasTrailingMediaAfterLastText && i === lastTextIdx) {
        const extracted = extractInlineChoices(rendered);
        rendered = extracted.body;
        hoistedChoices = extracted.choices;
      }
      if (rendered.trim()) {
        blocks.push(rendered);
      }
      continue;
    }

    const attachmentId = validReplyAttachmentId(part.attachmentId);
    const normalizedName = normalizeInlineLabel(part.name);
    const fallbackLabel =
      part.type === "image"
        ? options?.fallbackImageLabel || "image"
        : options?.fallbackFileLabel || attachmentId || "file";
    const label = normalizedName || fallbackLabel;

    if (attachmentId) {
      if (
        emittedAttachmentIds.has(attachmentId) ||
        referencedInText.has(attachmentId)
      ) {
        continue;
      }
      emittedAttachmentIds.add(attachmentId);
      const href = buildArtifactMentionHref(attachmentId, part.mimeType);
      const escapedLabel = escapeMarkdownLabel(label) || fallbackLabel;
      blocks.push(
        isEmbeddableMediaPart(part)
          ? `![${escapedLabel}](${href})`
          : `[${escapedLabel}](${href})`,
      );
      continue;
    }

    if (normalizedName) {
      // Channel-native media without a dokod attachmentId is rendered as plain
      // escaped text (not inline code) so it never mislinks to another thread
      // file sharing the same basename.
      blocks.push(escapeMarkdownPlainText(normalizedName));
    }
  }

  if (blocks.length > 0) {
    if (hoistedChoices.length > 0) {
      blocks.push(formatInlineChoicesBlock(hoistedChoices));
    }
    return blocks.join("\n\n");
  }
  return transformText ? transformText(reply.text) : reply.text;
}

function formatInlineChoicesBlock(choices: readonly string[]): string {
  const fence = choices.some((choice) => choice.includes("```")) ? "~~~" : "```";
  return `${fence}choices\n${choices.join("\n")}\n${fence}`;
}

function isBlankAssistantText(message: ConversationMessage): boolean {
  if (message.role !== "assistant" || message.kind !== "text") return false;
  if (message.bodyTruncated === true || message.notice) return false;
  const raw = conversationMessageText(message);
  return typeof raw === "string" && raw.trim().length === 0;
}

/**
 * Projects a loaded transcript window together with hydrated Router replies.
 *
 * - `messages` keeps the loaded timeline items while suppressing trailing
 *   native closing text on Runs in the server-authoritative
 *   `suppressedNativeReplyRunIds` set (e.g. "Done.").
 * - `runReplies` contains all renderable non-question published replies for
 *   loaded Runs or loaded references. It supplies Run-level domain facts
 *   (dispatch anchoring, answered-Run detection) and never creates timeline
 *   rows on its own.
 * - `channelReplies` is strictly single-track: only replies anchored by a
 *   `kind="reference"` (`refKind="router_reply"`) item present in
 *   `nativeMessages` are eligible to render in the current window.
 * - `voiceCalls` are the records of ended calls among the referenced replies.
 *   They are in neither of the two lists above.
 */
export function projectPublishedReplies<T extends { readonly run: Readonly<Pick<Run, "id">> }>(
  nativeMessages: readonly ConversationMessage[],
  runs: readonly T[],
  replies: readonly PublishedReply[],
  suppressedNativeReplyRunIds: readonly string[] = [],
  revealedMessageId?: string,
) {
  const published = replies.filter(reply =>
    !reply.voiceCall && reply.origin !== "native_mirror" && publishedReplyHasRenderableContent(reply));
  const publishedChannelRuns = new Set(published.filter(reply =>
    reply.kind === "reply" || reply.kind === "question",
  ).map(reply => reply.runId));
  const suppressedNativeRuns = new Set(suppressedNativeReplyRunIds.filter(Boolean));
  const messages: DokodTranscriptMessage[] = [];
  for (const message of nativeMessages) {
    if (!message.runId) {
      messages.push(message);
      continue;
    }
    if (isSuppressedNativeAssistantText(message, suppressedNativeRuns)) {
      if (revealedMessageId && message.id === revealedMessageId) {
        messages.push({ ...message, revealed: true });
      }
      continue;
    }
    if (publishedChannelRuns.has(message.runId) && isBlankAssistantText(message)) {
      continue;
    }
    messages.push(message);
  }
  const visibleRunIds = new Set(runs.map(({ run }) => run.id));
  const referencedReplyIds = new Set<string>();
  for (const message of nativeMessages) {
    if (
      message.kind === "reference" &&
      message.reference?.refKind === "router_reply" &&
      message.reference.refId
    ) {
      referencedReplyIds.add(message.reference.refId);
    }
  }
  const runReplies = published.filter(reply =>
    !reply.question && (referencedReplyIds.has(reply.id) || visibleRunIds.has(reply.runId)),
  );
  const channelReplies = runReplies.filter(reply => referencedReplyIds.has(reply.id));
  const voiceCalls = replies.flatMap(({ id, createdAt, voiceCall }) =>
    voiceCall && referencedReplyIds.has(id) ? [{ id, createdAt, call: voiceCall }] : []);
  return { messages, shownRuns: runs, channelReplies, runReplies, voiceCalls };
}
