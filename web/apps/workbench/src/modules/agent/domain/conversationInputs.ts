import type { MessageQuote, QueuedInput } from "@dokod/sdk";
import { t } from "../../../i18n";
import { blockedInputFailureMessage } from "../../../shared/chat/failure";
import type { PlanRefusal } from "../../../shared/planUpgrade";
import { accountPlanStore } from "../../../shared/planUpgrade";
import { submittedInput } from "./inputMentions";
import type { ConversationMessage, HistoricalAttachment, PendingInput, QueuedInputView, Receipt, Run, RunResult } from "./models";

/** Correlation is by accepted identity, never by prompt text or current Run. */
export function canonicalInputFor(input: PendingInput, messages: readonly ConversationMessage[]): ConversationMessage | undefined {
  return messages.find(message =>
    message.role === "user" && message.optimisticPrompt !== true &&
    (message.input?.inputId === input.id || (!!input.commandId && message.commandId === input.commandId)),
  );
}

/** The message shown for an input until the Server confirms it. */
export function optimisticInputMessage(threadId: string, input: PendingInput): ConversationMessage {
  const messageQuotes =
    input.queuedInput?.messageQuotes?.length
      ? input.queuedInput.messageQuotes
      : input.draftMessageQuotes && Object.keys(input.draftMessageQuotes).length > 0
        ? submittedInput(input.text, () => undefined, input.draftMessageQuotes).mentions.messageQuotes
        : undefined;
  return {
    id: `client-submit:user:${input.id}`,
    threadId,
    runId: input.runId ?? input.steerRunId ?? `client-submit:run:${input.id}`,
    commandId: input.commandId ?? "",
    ordinal: "0", version: "0", role: "user", kind: "text", status: input.status,
    optimisticPrompt: true,
    transcriptAnchorOrdinal: input.transcriptAnchorOrdinal,
    clientSubmittedAtUnixMs: input.createdAtUnixMs,
    input: {
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      ...(messageQuotes?.length ? { messageQuotes } : {}),
      inputId: input.id,
      ...(input.inputOrigin ? { inputOrigin: input.inputOrigin } : {}),
      text: input.text,
      content: [
        ...input.attachments.map(a => ({
          type: a.type, attachmentId: a.reference?.attachmentId, name: a.name, mimeType: a.mimeType, sizeBytes: a.sizeBytes,
        })),
        ...(input.text ? [{ type: "text", text: input.text }] : []),
      ],
    },
    occurredAtUnixMs: String(input.createdAtUnixMs),
    createdAtUnixMs: String(input.createdAtUnixMs),
  };
}

function resolveGuidanceMessageQuotes(
  text: string,
  fallbackMessageQuotes?: readonly MessageQuote[],
): readonly MessageQuote[] | undefined {
  if (fallbackMessageQuotes?.length) return [...fallbackMessageQuotes];
  if (text.includes("mention://message-quote/")) {
    const inline = submittedInput(text, () => undefined).mentions.messageQuotes;
    if (inline?.length) return inline;
  }
  return undefined;
}

/**
 * Guidance the Agent has not read has no message yet (Server places it where
 * the Agent reads it); its Run lists it. It shows where it was sent, waiting.
 */
export function unreadGuidanceMessage(
  threadId: string,
  receipt: Receipt,
  canonical: readonly ConversationMessage[],
  fallbackMessageQuotes?: readonly MessageQuote[],
): ConversationMessage {
  const sentAt = Date.parse(receipt.createdAt) || 0;
  const content = receipt.content ?? [];
  const text = content.filter(block => block.type === "text").map(block => block.text ?? "").join("\n");
  const messageQuotes = resolveGuidanceMessageQuotes(text, fallbackMessageQuotes);
  return {
    id: `client-submit:user:${receipt.inputId}`,
    threadId,
    runId: receipt.runId,
    commandId: receipt.id,
    ordinal: "0", version: "0", role: "user", kind: "text", status: "accepted",
    optimisticPrompt: true,
    guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_UNSPECIFIED" },
    transcriptAnchorOrdinal: Math.max(0, ...canonical.filter(message => Number(message.createdAtUnixMs) <= sentAt).map(message => Number(message.ordinal))),
    clientSubmittedAtUnixMs: sentAt,
    input: {
      ...(receipt.replyTo ? { replyTo: receipt.replyTo } : {}),
      ...(messageQuotes?.length ? { messageQuotes: [...messageQuotes] } : {}),
      inputId: receipt.inputId,
      ...(receipt.inputOrigin ? { inputOrigin: receipt.inputOrigin } : {}),
      text,
      content: content.map(block => ({ type: block.type, text: block.text, attachmentId: block.attachmentId, name: block.name })),
    },
    occurredAtUnixMs: String(sentAt),
    createdAtUnixMs: String(sentAt),
  };
}

/** The server saved the input but could not start it; it holds the queue until it is retried or withdrawn. */
export function isBlockedInput(input: QueuedInput): boolean {
  return input.state === "queued" && !!input.errorClass && input.errorClass !== "FAILURE_CLASS_UNSPECIFIED";
}

/** The plan refusal behind a blocked input's failure class; "" for other failures. */
export function planRefusalOfFailure(errorClass: string | undefined): PlanRefusal {
  if (errorClass === "FAILURE_CLASS_COMPUTER_QUOTA") return "time";
  if (errorClass === "FAILURE_CLASS_PLAN_LIMIT") return "limit";
  return "";
}

/**
 * The plan refusal a conversation's composer explains: the last send's, or the one holding back a queued input, which
 * is also what is left of it after a reload. A read-only conversation has no composer to explain it.
 */
export function noticedPlanRefusal(state: {
  readonly planRefusal?: PlanRefusal;
  readonly thread: { readonly readOnlyReason?: string };
  readonly queuedInputs: readonly { readonly planRefusal?: PlanRefusal }[];
}): PlanRefusal {
  if (state.thread.readOnlyReason) return "";
  return state.planRefusal || state.queuedInputs.find(input => input.planRefusal)?.planRefusal || "";
}

const WAITING_CHANNEL_LABEL_KEYS = {
  feishu: "common.channels.feishu",
  lark: "common.channels.lark",
  slack: "common.channels.slack",
  telegram: "common.channels.telegram",
  discord: "common.channels.discord",
  automation: "common.channels.automation",
} as const;

function queuedStatusLabel(queuedInput: { readonly guidanceRequeued?: boolean; readonly waitingOnChannel?: string } | undefined): string | undefined {
  if (!queuedInput) return undefined;
  if (queuedInput.guidanceRequeued) {
    return t("agent.composer.queue.guidanceRequeued");
  }
  const channel = queuedInput.waitingOnChannel?.trim().toLowerCase();
  if (!channel) return undefined;
  if (channel === "voice") {
    return t("agent.composer.queue.waitingOnVoice");
  }
  const key = WAITING_CHANNEL_LABEL_KEYS[channel as keyof typeof WAITING_CHANNEL_LABEL_KEYS];
  const label = key ? t(key) : queuedInput.waitingOnChannel!.trim();
  return t("agent.composer.queue.waitingOnChannel", { channel: label });
}

export function projectThreadInputView(input: {
  threadId: string;
  canonical: ConversationMessage[];
  runs: RunResult[];
  pending: PendingInput[];
  editableLocalIds: Set<string>;
  attachments: Record<string, HistoricalAttachment>;
  guidanceMessageQuotes?: ReadonlyMap<string, readonly MessageQuote[]>;
  readOnly: boolean;
}): { messages: ConversationMessage[]; runs: RunResult[]; queue: QueuedInputView[]; preparingInputId: string | null; startingRun: Run | null } {
  const own = input.runs.map(item => item.run);
  const executing = own.some(run => run.state === "running");
  const executingPublic = own.some(run => run.state === "running" && run.exposure !== "reply_only");
  // Accepted, but the computer has not confirmed the start yet.
  const starting = own.findLast(run => run.state === "pending");
  const settledRunIds = new Set(own.filter(run => run.state !== "pending" && run.state !== "running").map(run => run.id));
  const queue: QueuedInputView[] = [];
  const echoes: ConversationMessage[] = [];
  const firstLocalInput = input.pending.find(item => item.status !== "accepted" && item.status !== "failed");
  for (const pending of input.pending) {
    const failedUpload = pending.status === "failed" && !pending.queuedInput &&
      pending.attachments.some(item => item.status === "failed");
    if (pending.status === "failed" && !pending.queuedInput && !failedUpload) continue;
    if (pending.questionAnswer) continue;
    const queuedInput = pending.queuedInput;
    const saved = queuedInput?.state === "queued";
    const blocked = saved && pending.status === "failed";
    const guidanceRequeued = saved && queuedInput.guidanceRequeued === true;
    const deferredSteer = saved && !blocked && !guidanceRequeued && (
      (!!queuedInput.steerTargetRunId && !settledRunIds.has(queuedInput.steerTargetRunId)) ||
      !!queuedInput.steerTargetInputId
    );
    const editableLocal = input.editableLocalIds.has(pending.id);
    const waitingLocally = editableLocal && pending.id !== firstLocalInput?.id;
    if (failedUpload || (saved && !deferredSteer) || (waitingLocally && !pending.steerRunId && pending.deliveryMode !== "auto")) {
      const editable = !input.readOnly && (editableLocal || saved || failedUpload);
      const mutable = editable && !guidanceRequeued;
      const statusLabel = saved && !blocked ? queuedStatusLabel(queuedInput) : undefined;
      const images = pending.attachments.flatMap(item => {
        const attachmentId = item.reference?.attachmentId;
        const access = attachmentId ? input.attachments[attachmentId] : undefined;
        const originalUrl = item.type === "image" && access?.status === "ready" ? access.url : undefined;
        const previewUrl =
          item.type === "image" &&
          access?.status === "ready" &&
          !access.previewFailed &&
          access.previewUrl &&
          access.previewUrl !== originalUrl
            ? access.previewUrl
            : undefined;
        const src = item.previewUrl || previewUrl || originalUrl;
        const fallbackSrc = item.previewUrl
          ? (item.previewFallbackUrl && item.previewFallbackUrl !== item.previewUrl
              ? item.previewFallbackUrl
              : undefined)
          : (previewUrl && originalUrl ? originalUrl : undefined);
        return src
          ? [{
              src,
              ...(fallbackSrc ? { fallbackSrc } : {}),
              ...(attachmentId ? { attachmentId } : {}),
              name: item.name,
            }]
          : [];
      });
      const files = pending.attachments.flatMap(a => a.type === "file" ? [{
        name: a.name, mimeType: a.mimeType, sizeBytes: a.sizeBytes, attachmentId: a.reference?.attachmentId,
      }] : []);
      queue.push({ id: pending.id, ...(saved ? { queuedInputId: queuedInput.inputId } : { localInputId: pending.id }),
        replyTo: pending.replyTo,
        text: pending.text || (images.length > 0 || files.length > 0 ? "" : pending.attachments.map(item => item.name).join(t("agent.composer.queue.attachmentSeparator"))),
        content: queuedInput?.content ?? [],
        images,
        files,
        canEdit: mutable, canCancel: mutable,
        ...(statusLabel ? { statusLabel } : {}),
        ...(failedUpload ? { failureDetail: pending.error } : {}),
        ...(blocked ? {
          canRetry: !input.readOnly,
          failureDetail: pending.error || blockedInputFailureMessage(queuedInput, undefined, accountPlanStore),
          ...(Number(queuedInput.errorResetsAtUnixMs) > 0 ? { failureResetsAtUnixMs: Number(queuedInput.errorResetsAtUnixMs) } : {}),
          planRefusal: planRefusalOfFailure(queuedInput.errorClass),
        } : {}),
        busy: !editable,
      });
    } else echoes.push(optimisticInputMessage(input.threadId, pending));
  }
  for (const result of input.runs) {
    for (const receipt of result.guidance ?? []) {
      if (receipt.kind !== "steer_run" || receipt.state !== "pending" || !receipt.inputId) continue;
      if (input.pending.some(pending => pending.id === receipt.inputId)) continue;
      if (input.canonical.some(message => message.role === "user" && message.optimisticPrompt !== true && message.input?.inputId === receipt.inputId)) continue;
      echoes.push(
        unreadGuidanceMessage(
          input.threadId,
          receipt,
          input.canonical,
          input.guidanceMessageQuotes?.get(receipt.inputId),
        ),
      );
    }
  }
  return {
    messages: echoes.length === 0 ? input.canonical : [...input.canonical, ...echoes],
    // A Run whose start is unconfirmed has a starting presentation, not an execution header.
    runs: input.runs.filter(item => item.run.state !== "pending"),
    queue,
    preparingInputId: executingPublic ? null : input.pending.find(pending =>
      !pending.steerRunId && !pending.queuedInput?.steerTargetRunId && !pending.queuedInput?.steerTargetInputId &&
      pending.status !== "failed" && pending.status !== "unconfirmed" &&
      !queue.some(queued => queued.id === pending.id) &&
      !own.some(run => run.id === pending.runId),
    )?.id ?? null,
    startingRun: executing ? null : starting ?? null,
  };
}

export type StreamProjectionMode = "none" | "preview-only" | "full";

/**
 * Resolves the next scheduled stream projection mode. Any unprojected durable
 * canonical mutation (`canonicalDirty`) must upgrade `preview-only` frames to
 * `"full"` so HTTP catch-up or live durable changes (such as a canonical user
 * message confirming an unconfirmed echo) are never masked by an aligned
 * preview delta.
 */
export function resolveStreamProjectionMode(input: {
  readonly current: StreamProjectionMode;
  readonly requested: "preview-only" | "full";
  readonly canonicalDirty: boolean;
}): "preview-only" | "full" {
  if (input.requested === "full" || input.canonicalDirty || input.current === "full") {
    return "full";
  }
  return "preview-only";
}

export type ReconcileMessagesMode = "noop" | "patch" | "replace";

export interface ReconcileMessagesResult {
  readonly mode: ReconcileMessagesMode;
  readonly changedCount: number;
  readonly projected: ConversationMessage[];
}

/**
 * Reconciles a reactive `store.messages` array against the latest raw
 * `nextMessages` snapshot while preserving untouched Valtio array element
 * proxies on in-place streaming updates, tail appends, and terminal updates.
 *
 * `prevProjected` MUST be a non-proxied mirror array owned exclusively by the
 * reconciler (never aliased to `canonicalMessages`), so reference comparisons
 * detect every single-message mutation reliably without proxy-wrapping mismatch.
 */
export function reconcileProjectedMessages(input: {
  readonly target: ConversationMessage[];
  readonly replaceTarget: (next: ConversationMessage[]) => void;
  readonly prevProjected: ConversationMessage[];
  readonly nextMessages: readonly ConversationMessage[];
}): ReconcileMessagesResult {
  const { target, replaceTarget, prevProjected, nextMessages } = input;
  const prevLen = prevProjected.length;
  const nextLen = nextMessages.length;

  if (prevLen === 0 && nextLen === 0) {
    return { mode: "noop", changedCount: 0, projected: prevProjected };
  }
  if (nextLen === 0) {
    replaceTarget([]);
    return { mode: "replace", changedCount: prevLen, projected: [] };
  }
  if (prevLen === 0 || prevProjected[0]?.id !== nextMessages[0]?.id) {
    const copy = [...nextMessages];
    replaceTarget(copy);
    return { mode: "replace", changedCount: nextLen, projected: [...nextMessages] };
  }

  const sharedLen = Math.min(prevLen, nextLen);
  const changedIndices: number[] = [];
  for (let i = 0; i < sharedLen; i += 1) {
    if (prevProjected[i] !== nextMessages[i]) {
      changedIndices.push(i);
    }
  }

  const tailDelta = Math.abs(nextLen - prevLen);
  if (changedIndices.length === 0 && tailDelta === 0) {
    return { mode: "noop", changedCount: 0, projected: prevProjected };
  }

  // When most existing slots shifted or changed (e.g. baseline swap), replacing
  // the array in one write is cleaner than dozens of individual element writes.
  if (changedIndices.length > Math.max(8, Math.floor(sharedLen / 2))) {
    const copy = [...nextMessages];
    replaceTarget(copy);
    return { mode: "replace", changedCount: nextLen, projected: [...nextMessages] };
  }

  for (let k = 0; k < changedIndices.length; k += 1) {
    const idx = changedIndices[k]!;
    const msg = nextMessages[idx]!;
    target[idx] = msg;
    prevProjected[idx] = msg;
  }

  if (nextLen > prevLen) {
    for (let i = prevLen; i < nextLen; i += 1) {
      const msg = nextMessages[i]!;
      target.push(msg);
      prevProjected.push(msg);
    }
  } else if (nextLen < prevLen) {
    target.splice(nextLen, prevLen - nextLen);
    prevProjected.splice(nextLen, prevLen - nextLen);
  }

  return {
    mode: "patch",
    changedCount: changedIndices.length + tailDelta,
    projected: prevProjected,
  };
}
