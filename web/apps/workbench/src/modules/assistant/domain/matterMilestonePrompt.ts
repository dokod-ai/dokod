import type { Snapshot } from "valtio/vanilla";
import type {
  ConversationMessage,
  MatterConversationReply,
  MatterMilestone,
} from "@dokod/sdk";
import { splitLeadingMessageQuoteMentions } from "../../../shared/chat/messageQuoteMentions";

export interface MilestoneOwnerPrompt {
  readonly messageId: string;
  readonly kind: "text" | "image" | "file";
  readonly text: string;
  readonly imageCount: number;
  readonly fileCount: number;
}

interface IndexedOwnerMessage extends MilestoneOwnerPrompt {
  readonly runId: string;
  readonly inputId: string;
  readonly createdAtMs: number;
}

const DISALLOWED_OWNER_ORIGINS = new Set(["automation", "assistant"]);
const MENTION_LINK_RE = /\[([^\]]+)\]\(mention:\/\/[^)\s]+\)/gu;

function isImageBlock(block: { readonly type?: string; readonly mimeType?: string }): boolean {
  return block.type === "image" || Boolean(block.mimeType?.toLowerCase().startsWith("image/"));
}

function normalizePromptText(raw: string): string {
  const withoutQuotes = splitLeadingMessageQuoteMentions(raw).body || raw;
  return withoutQuotes.replace(MENTION_LINK_RE, "$1").replace(/\s+/gu, " ").trim();
}

function messageTimestampMs(msg: Snapshot<ConversationMessage>): number {
  const raw = msg.occurredAtUnixMs || msg.createdAtUnixMs || msg.updatedAtUnixMs;
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function extractOwnerMessage(msg: Snapshot<ConversationMessage>): IndexedOwnerMessage | null {
  if (msg.child) return null;
  if (msg.status === "failed" || msg.status === "canceled") return null;
  if (msg.guidance?.outcome === "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED") return null;

  const isMixedNotice = msg.notice?.noticeKind === "thread_input";
  if (msg.role !== "user" && !isMixedNotice) return null;
  if (msg.role === "user" && msg.notice) return null;

  const input = msg.input ?? msg.notice?.input;
  if (input?.guestSender) return null;
  const origin = input?.inputOrigin?.trim().toLowerCase() ?? "";
  if (origin && DISALLOWED_OWNER_ORIGINS.has(origin)) return null;

  const blocks = input?.content;
  let text = "";
  let imageCount = 0;
  let fileCount = 0;

  if (isMixedNotice) {
    if (!blocks?.length) return null;
    const ownerTextParts: string[] = [];
    for (const block of blocks) {
      if (block.inputKind === "message" && block.type === "text" && block.text?.trim()) {
        ownerTextParts.push(block.text);
      }
    }
    text = normalizePromptText(ownerTextParts.join(" "));
    if (!text) return null;
  } else if (blocks && blocks.length > 0) {
    let hasDisallowedBlock = false;
    let hasOwnerBlock = false;
    const textParts: string[] = [];
    for (const block of blocks) {
      if (block.inputKind && block.inputKind !== "message") {
        hasDisallowedBlock = true;
        continue;
      }
      hasOwnerBlock = true;
      if (block.type === "text" && block.text?.trim()) {
        textParts.push(block.text);
      } else if (isImageBlock(block)) {
        imageCount += 1;
      } else if (block.type === "file" && block.attachmentId) {
        fileCount += 1;
      }
    }
    if (!hasOwnerBlock) return null;
    const rawText =
      !hasDisallowedBlock && msg.displayText?.trim()
        ? msg.displayText
        : textParts.length > 0
          ? textParts.join(" ")
          : !hasDisallowedBlock
            ? msg.textBody?.text || input?.text || ""
            : "";
    text = normalizePromptText(rawText);
    if (!text && input?.websiteComments?.length) {
      imageCount += input.websiteComments.length;
    }
  } else {
    const rawText = msg.displayText || msg.textBody?.text || input?.text || "";
    text = normalizePromptText(rawText);
    if (!text && input?.websiteComments?.length) {
      imageCount += input.websiteComments.length;
    }
  }

  const kind: MilestoneOwnerPrompt["kind"] | null = text
    ? "text"
    : imageCount > 0
      ? "image"
      : fileCount > 0
        ? "file"
        : null;
  if (!kind) return null;

  return {
    messageId: msg.id,
    runId: msg.runId,
    inputId: input?.inputId ?? "",
    createdAtMs: messageTimestampMs(msg),
    kind,
    text,
    imageCount,
    fileCount,
  };
}

function pickCandidateForMilestone(
  candidates: readonly IndexedOwnerMessage[],
  milestoneCreatedAt: string,
): IndexedOwnerMessage | undefined {
  if (candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];
  const milestoneMs = milestoneCreatedAt ? Date.parse(milestoneCreatedAt) : Number.NaN;
  if (Number.isFinite(milestoneMs)) {
    let best: IndexedOwnerMessage | undefined;
    for (const candidate of candidates) {
      if (candidate.createdAtMs > 0 && candidate.createdAtMs <= milestoneMs + 2000) {
        if (!best || candidate.createdAtMs >= best.createdAtMs) {
          best = candidate;
        }
      }
    }
    if (best) return best;
  }
  return candidates[0];
}

/**
 * Resolves the real owner message that triggered each task milestone in display
 * order (newest first), using only the already-loaded Matter conversation slice.
 *
 * Rules:
 * - Only `task_step` milestones get an owner prompt line (not `owner_decision`).
 * - Never falls back to task titles, dispatch prompts, or report excerpts.
 * - Excludes automations, assistant/handoff reports, and guest messages.
 * - When one owner message dispatches multiple tasks, it is shown only once
 *   (above the topmost task step triggered by that message).
 */
export function resolveMilestoneOwnerPrompts(
  displayMilestones: readonly Pick<
    MatterMilestone,
    "id" | "kind" | "sourceInputId" | "sourceRunId" | "createdAt"
  >[],
  slice: MatterConversationReply | Snapshot<MatterConversationReply> | null | undefined,
  options?: { readonly deduplicate?: boolean },
): ReadonlyMap<string, MilestoneOwnerPrompt> {
  const deduplicate = options?.deduplicate ?? true;
  const result = new Map<string, MilestoneOwnerPrompt>();
  if (!displayMilestones.length || !slice?.segments?.length) return result;

  const byInputId = new Map<string, IndexedOwnerMessage>();
  const byRunId = new Map<string, IndexedOwnerMessage[]>();
  const seenIndexedMessageIds = new Set<string>();

  for (const segment of slice.segments) {
    for (const msg of segment.messages) {
      if (!msg.id || seenIndexedMessageIds.has(msg.id)) continue;
      const extracted = extractOwnerMessage(msg);
      if (!extracted) continue;
      seenIndexedMessageIds.add(msg.id);
      if (extracted.inputId) byInputId.set(extracted.inputId, extracted);
      byInputId.set(extracted.messageId, extracted);
      if (extracted.runId) {
        const list = byRunId.get(extracted.runId);
        if (list) list.push(extracted);
        else byRunId.set(extracted.runId, [extracted]);
      }
    }
  }

  if (byInputId.size === 0 && byRunId.size === 0) return result;

  const shownMessageIds = new Set<string>();
  for (const milestone of displayMilestones) {
    if (milestone.kind !== "task_step") continue;
    let matched: IndexedOwnerMessage | undefined;
    if (milestone.sourceInputId) {
      matched = byInputId.get(milestone.sourceInputId);
    }
    if (!matched && milestone.sourceRunId) {
      const candidates = byRunId.get(milestone.sourceRunId);
      if (candidates) {
        matched = pickCandidateForMilestone(candidates, milestone.createdAt);
      }
    }
    if (!matched) continue;
    if (deduplicate) {
      if (shownMessageIds.has(matched.messageId)) continue;
      shownMessageIds.add(matched.messageId);
    }
    result.set(milestone.id, {
      messageId: matched.messageId,
      kind: matched.kind,
      text: matched.text,
      imageCount: matched.imageCount,
      fileCount: matched.fileCount,
    });
  }

  return result;
}
