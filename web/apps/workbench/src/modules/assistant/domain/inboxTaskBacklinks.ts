import type { ConversationMessage, Thread, TaskExecutionStatus } from "../../agent/contract";
import { splitWaitingStatus, type NeedsYouTasks } from "../../../shared/needsYouTasks";
import type { AgentHandoff } from "../../handoffs/contract";
import { parseInboxItemMention } from "./inboxMentions";

export type InboxTaskBacklinkStatus = "running" | "waiting" | "later" | "done";

export interface InboxTaskBacklink {
  readonly itemId: string;
  readonly status: InboxTaskBacklinkStatus;
  readonly routerThreadId: string;
  readonly messageId?: string;
  readonly runId?: string;
  readonly taskThreadId?: string;
  readonly taskTitle?: string;
}

const MARKDOWN_MENTION_LINK_RE = /\[[^\]]*\]\((mention:\/\/inbox-item\/[^)\s]+)\)/g;

export function extractInboxItemIdsFromText(rawText: string | undefined): readonly string[] {
  if (!rawText || !rawText.includes("mention://inbox-item/")) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  MARKDOWN_MENTION_LINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null = null;
  while ((match = MARKDOWN_MENTION_LINK_RE.exec(rawText)) !== null) {
    const parsed = parseInboxItemMention(match[1] ?? "");
    if (parsed && !seen.has(parsed.id)) {
      seen.add(parsed.id);
      ids.push(parsed.id);
    }
  }
  return ids;
}

function messageRawInputText(message: ConversationMessage): string {
  if (message.input?.text) return message.input.text;
  const parts = message.input?.content;
  if (!parts || parts.length === 0) return "";
  return parts
    .map((part) => ("text" in part && typeof part.text === "string" ? part.text : ""))
    .join("\n");
}

export interface RouterInboxBacklinkSource {
  readonly routerThreadId: string;
  readonly messages: readonly ConversationMessage[];
  readonly activeRunId?: string;
  readonly inputBusy?: boolean;
  readonly handoffs: readonly AgentHandoff[];
}

export function deriveInboxTaskBacklinks(input: {
  readonly routers: readonly RouterInboxBacklinkSource[];
  readonly threadById: ReadonlyMap<string, Thread>;
  readonly needsYou: NeedsYouTasks;
  readonly resolveHandoffStatus: (
    handoff: AgentHandoff,
    taskThread: Thread | undefined,
  ) => TaskExecutionStatus | undefined;
}): Readonly<Record<string, InboxTaskBacklink>> {
  const result: Record<string, InboxTaskBacklink> = {};

  for (const router of input.routers) {
    const handoffsBySourceRun = new Map<string, AgentHandoff[]>();
    for (const handoff of router.handoffs) {
      if (handoff.taskThreadStatus === "deleted") continue;
      const runIds = new Set<string>();
      if (handoff.sourceRunId) runIds.add(handoff.sourceRunId);
      if (handoff.lastRun?.sourceRunId) runIds.add(handoff.lastRun.sourceRunId);
      for (const runId of runIds) {
        const list = handoffsBySourceRun.get(runId);
        if (list) list.push(handoff);
        else handoffsBySourceRun.set(runId, [handoff]);
      }
    }

    const assistantRunCompleted = new Set<string>();
    for (const message of router.messages) {
      if (message.role === "assistant" && message.runId && message.status === "completed") {
        assistantRunCompleted.add(message.runId);
      }
    }

    for (const message of router.messages) {
      if (message.role !== "user") continue;
      const itemIds = extractInboxItemIdsFromText(messageRawInputText(message));
      if (itemIds.length === 0) continue;

      const runId = message.runId || undefined;
      const linkedHandoffs = runId ? (handoffsBySourceRun.get(runId) ?? []) : [];

      let status: InboxTaskBacklinkStatus | null = null;
      let chosenHandoff: AgentHandoff | undefined;

      if (linkedHandoffs.length > 0) {
        let hasRunning = false;
        let hasWaiting = false;
        let hasLater = false;
        let hasCompleted = false;
        for (const handoff of linkedHandoffs) {
          const task = handoff.taskThreadId
            ? input.threadById.get(handoff.taskThreadId)
            : undefined;
          const resolved = input.resolveHandoffStatus(handoff, task);
          const hStatus = resolved && splitWaitingStatus(resolved, handoff.taskThreadId, input.needsYou);
          if (hStatus === "waiting") {
            hasWaiting = true;
            chosenHandoff = handoff;
          } else if (hStatus === "later") {
            hasLater = true;
            if (!hasWaiting) chosenHandoff = handoff;
          } else if (hStatus === "running" || hStatus === "stopping") {
            hasRunning = true;
            if (!chosenHandoff || !(hasWaiting || hasLater)) chosenHandoff = handoff;
          } else if (hStatus === "completed" || hStatus === "closed") {
            hasCompleted = true;
            if (!chosenHandoff) chosenHandoff = handoff;
          }
        }
        if (hasWaiting) status = "waiting";
        else if (hasLater) status = "later";
        else if (hasRunning) status = "running";
        else if (hasCompleted) status = "done";
      }

      if (!status) {
        const isQueuedOrPending =
          message.status === "queued" ||
          message.status === "pending" ||
          (!runId && Boolean(router.inputBusy));
        const isRunRunning = Boolean(runId && router.activeRunId === runId);
        if (isQueuedOrPending || isRunRunning) {
          status = "running";
        } else if (runId && assistantRunCompleted.has(runId)) {
          status = "done";
        }
      }

      if (!status) continue;

      const taskThreadId = chosenHandoff?.taskThreadId || undefined;
      const taskThread = taskThreadId ? input.threadById.get(taskThreadId) : undefined;
      const taskTitle =
        chosenHandoff?.title.trim() ||
        taskThread?.title?.trim() ||
        undefined;

      for (const itemId of itemIds) {
        result[itemId] = {
          itemId,
          status,
          routerThreadId: router.routerThreadId,
          messageId: message.id || undefined,
          runId,
          taskThreadId,
          taskTitle,
        };
      }
    }
  }

  return result;
}
