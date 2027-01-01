import type { ConversationReference, GuestConversation, HandoffQuestionOption, VoiceCallRecord } from "@dokod/sdk";
import {
  projectDokodConversation,
  type DokodTranscriptMessage,
} from "../../../shared/chat/conversation";
import {
  projectRequestCardAnchors,
  type RequestCardAnchorEntry,
} from "../../../shared/chat/requestCardAnchors";
import {
  formatPublishedReplyMarkdown,
  projectPublishedReplies,
  type PublishedReply,
} from "../../agent/contract";

type TranscriptSnapshotInput = Parameters<typeof projectDokodConversation>[0] & {
  readonly thread: Parameters<typeof projectDokodConversation>[0]["thread"] & {
    readonly title?: string;
    readonly status?: string;
    readonly readOnlyReason?: string;
  };
};

type PreviewReplyInput = PublishedReply & {
  readonly proactiveSuggestion?: {
    readonly summary?: string;
  } | null;
  readonly question?: (NonNullable<PublishedReply["question"]> & {
    readonly title?: string;
    readonly background?: string;
    readonly prompt?: string;
    readonly options?: readonly HandoffQuestionOption[];
    readonly answerText?: string;
  }) | null;
};

export type PreviewPayloadInput =
  | {
      readonly kind: "thread";
      readonly snapshot: TranscriptSnapshotInput;
    }
  | {
      readonly kind: "router";
      readonly page: {
        readonly conversation: TranscriptSnapshotInput;
        readonly context: {
          readonly replies: readonly PreviewReplyInput[];
          readonly guestConversations: readonly GuestConversation[];
          readonly suppressedNativeReplyRunIds?: readonly string[];
          readonly missingReferences?: readonly ConversationReference[];
        };
      };
    };

export type ProjectedPreviewReference =
  | {
      readonly kind: "reply";
      readonly markdown: string;
    }
  | {
      readonly kind: "voice-call";
      readonly call: VoiceCallRecord;
      readonly createdAt: string;
    }
  | {
      readonly kind: "question";
      readonly title?: string;
      readonly prompt: string;
      readonly options?: readonly HandoffQuestionOption[];
      readonly answer?: string;
    }
  | {
      readonly kind: "guest";
      readonly title: string;
      readonly channel?: string;
    }
  | {
      readonly kind: "missing";
    };

export interface ProjectedPalettePreview {
  readonly conversation: NonNullable<ReturnType<typeof projectDokodConversation>>;
  readonly isRouter: boolean;
  readonly references: ReadonlyMap<string, ProjectedPreviewReference>;
  readonly subtaskCards: readonly RequestCardAnchorEntry[];
  readonly readOnly: boolean;
}

function refKey(refKind: string, refId: string): string {
  return `${refKind}\u0000${refId}`;
}

function isProactiveReply(reply: PreviewReplyInput): boolean {
  return reply.kind === "proactive_suggestion";
}

function guestEntryLabel(guest: GuestConversation): string {
  return (
    guest.chatName?.trim() ||
    guest.displayName?.trim() ||
    guest.channel?.trim() ||
    guest.threadId
  );
}

function projectReplyEntry(
  reply: PreviewReplyInput | undefined,
  channelReply: PreviewReplyInput | undefined,
): ProjectedPreviewReference | null {
  if (reply?.voiceCall) return { kind: "voice-call", call: reply.voiceCall, createdAt: reply.createdAt };
  if (channelReply) {
    const markdown = formatPublishedReplyMarkdown(channelReply);
    if (markdown.trim()) return { kind: "reply", markdown };
  }
  if (reply?.question) {
    const title = reply.question.title?.trim() || "";
    const background = reply.question.background?.trim() || "";
    const prompt = title ? background : reply.question.prompt?.trim() || reply.text.trim();
    if (title || prompt) {
      const answer = reply.question.answerText?.trim() || undefined;
      const options = reply.question.options?.length ? reply.question.options : undefined;
      return {
        kind: "question",
        ...(title ? { title } : {}),
        prompt,
        ...(options ? { options } : {}),
        ...(answer ? { answer } : {}),
      };
    }
  }
  if (reply && isProactiveReply(reply)) {
    const markdown =
      reply.proactiveSuggestion?.summary?.trim() ||
      formatPublishedReplyMarkdown(reply).trim();
    if (markdown) return { kind: "reply", markdown };
  }
  return null;
}

/**
 * Projects a discriminated Command Palette preview payload into a read-only
 * transcript flow:
 * - Task payloads render the native Thread snapshot.
 * - Router payloads apply server-authoritative `suppressedNativeReplyRunIds`
 *   via `projectPublishedReplies`, follow `#3483`'s single-track ordinal
 *   timeline (rendering only `kind="reference"` items present in the window so
 *   cross-page cuts inside a Run never reorder or duplicate off-page replies),
 *   hide settled tool work, and resolve read-only reference payloads
 *   (published channel replies, records of ended calls, questions, proactive suggestions, guest
 *   conversations, and missing-reference notices).
 */
export function projectPalettePreview(
  payload: PreviewPayloadInput,
): ProjectedPalettePreview | null {
  if (payload.kind === "thread") {
    const conversation = projectDokodConversation({
      thread: payload.snapshot.thread,
      messages: payload.snapshot.messages,
      runs: payload.snapshot.runs,
    });
    const readOnly =
      Boolean(payload.snapshot.thread.readOnlyReason) ||
      (Boolean(payload.snapshot.thread.status) &&
        payload.snapshot.thread.status !== "open" &&
        payload.snapshot.thread.status !== "closed");
    const subtaskCards = projectRequestCardAnchors(
      payload.snapshot.messages,
      payload.snapshot.thread.id,
      true,
    ).entries.filter((entry) => entry.cardKind === "subtask");
    return {
      conversation,
      isRouter: false,
      references: new Map(),
      subtaskCards,
      readOnly,
    };
  }

  const { conversation: snapshot, context } = payload.page;
  const { messages, shownRuns, channelReplies } =
    projectPublishedReplies(
      snapshot.messages,
      snapshot.runs,
      context.replies,
      context.suppressedNativeReplyRunIds,
    );

  const channelReplyById = new Map<string, PreviewReplyInput>();
  for (const reply of channelReplies) {
    channelReplyById.set(reply.id, reply as PreviewReplyInput);
  }
  const replyById = new Map<string, PreviewReplyInput>();
  for (const reply of context.replies) {
    replyById.set(reply.id, reply);
  }
  const guestByThreadId = new Map<string, GuestConversation>();
  for (const guest of context.guestConversations) {
    if (guest.threadId) guestByThreadId.set(guest.threadId, guest);
  }
  const missingKeys = new Set<string>();
  for (const missing of context.missingReferences ?? []) {
    if (missing.refKind && missing.refId) {
      missingKeys.add(refKey(missing.refKind, missing.refId));
    }
  }

  const projected = projectDokodConversation({
    thread: snapshot.thread,
    messages,
    runs: shownRuns,
    showToolCalls: false,
    showReferences: true,
  });

  const references = new Map<string, ProjectedPreviewReference>();
  const filteredMessages: DokodTranscriptMessage[] = [];
  for (const message of projected.messages) {
    if (message.kind !== "reference") {
      filteredMessages.push(message);
      continue;
    }
    const ref = message.reference;
    if (!ref?.refKind || !ref.refId) continue;
    const key = refKey(ref.refKind, ref.refId);

    if (ref.refKind === "router_reply") {
      const entry = projectReplyEntry(
        replyById.get(ref.refId),
        channelReplyById.get(ref.refId),
      );
      if (entry) {
        references.set(message.id, entry);
        filteredMessages.push(message);
        continue;
      }
      if (missingKeys.has(key)) {
        references.set(message.id, { kind: "missing" });
        filteredMessages.push(message);
      }
      continue;
    }

    if (ref.refKind === "guest_conversation") {
      const guest = guestByThreadId.get(ref.refId);
      if (guest) {
        references.set(message.id, {
          kind: "guest",
          title: guestEntryLabel(guest),
          ...(guest.channel ? { channel: guest.channel } : {}),
        });
        filteredMessages.push(message);
        continue;
      }
      if (missingKeys.has(key)) {
        references.set(message.id, { kind: "missing" });
        filteredMessages.push(message);
      }
      continue;
    }

    if (missingKeys.has(key)) {
      references.set(message.id, { kind: "missing" });
      filteredMessages.push(message);
    }
  }

  return {
    conversation: { ...projected, messages: filteredMessages },
    isRouter: true,
    references,
    subtaskCards: [],
    readOnly: true,
  };
}

export function previewPayloadThreadTitle(payload: PreviewPayloadInput): string {
  return payload.kind === "router"
    ? payload.page.conversation.thread.title || ""
    : payload.snapshot.thread.title || "";
}

export function previewPayloadThreadId(payload: PreviewPayloadInput): string {
  return payload.kind === "router"
    ? payload.page.conversation.thread.id || ""
    : payload.snapshot.thread.id || "";
}

export function resolvePreviewPayloadTitle(
  payload: PreviewPayloadInput,
  options: {
    readonly fallbackTitle?: string;
    readonly mainRouterConversationId?: string;
    readonly mainConversationLabel: string;
    readonly untitledLabel: string;
  },
): string {
  const payloadTitle = previewPayloadThreadTitle(payload).trim();
  if (payloadTitle) return payloadTitle;
  if (
    payload.kind === "router" &&
    options.mainRouterConversationId &&
    previewPayloadThreadId(payload) === options.mainRouterConversationId
  ) {
    return options.mainConversationLabel;
  }
  const fallback = options.fallbackTitle?.trim();
  if (fallback) return fallback;
  return options.untitledLabel;
}
