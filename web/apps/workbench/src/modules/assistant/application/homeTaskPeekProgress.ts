import type { ConversationMessage } from "@dokod/sdk";
import type { AgentWorkbenchService } from "../../agent/contract";
import { conversationMessageText } from "../../../shared/chat/conversation";
import {
  extractLatestPeekTodoList,
  isVisibleAssistantReplyMessage,
  latestHomeTaskProgress,
  retainHomeTaskPeekActivity,
  stripMarkdownForPeek,
  type HomeTaskPeekActivity,
  type PeekTodoExtraction,
} from "../domain/homeTaskPeek";

export interface HomeTaskPeekProgress {
  readonly activity: HomeTaskPeekActivity | null;
  readonly todo: PeekTodoExtraction;
}

function acceptMessage(messages: Map<string, ConversationMessage>, message: ConversationMessage): boolean {
  const previous = messages.get(message.id);
  if (previous && BigInt(message.version) <= BigInt(previous.version)) return false;
  messages.set(message.id, message);
  return true;
}

function orderedMessages(messages: Map<string, ConversationMessage>): ConversationMessage[] {
  return [...messages.values()].sort((a, b) => {
    const difference = BigInt(a.ordinal) - BigInt(b.ordinal);
    return difference < 0n ? -1 : difference > 0n ? 1 : 0;
  });
}

/** Read only conversation data already held by the workbench. */
export function peekCachedHomeTaskProgress(
  workbench: Pick<AgentWorkbenchService, "peekLoadedThread" | "peekPrefetchedSnapshot">,
  threadId: string,
  runId: string | undefined,
  describeTool: (message: ConversationMessage) => string | undefined,
): { readonly activity: HomeTaskPeekActivity | null; readonly resultSummary: string } {
  const messages = new Map<string, ConversationMessage>();
  const completedRuns = new Set<string>();
  const loaded = workbench.peekLoadedThread(threadId)?.store;
  const prefetched = workbench.peekPrefetchedSnapshot(threadId);
  for (const cached of [loaded, prefetched]) {
    if (!cached || cached.thread.id !== threadId) continue;
    for (const message of cached.messages) acceptMessage(messages, message);
    for (const { run } of cached.runs) {
      if (run.state === "completed" && run.id !== runId) {
        completedRuns.add(run.id);
      }
    }
  }
  const ordered = orderedMessages(messages);
  const activity = runId ? latestHomeTaskProgress(ordered, runId, describeTool) : null;
  let resultSummary = "";
  for (let i = ordered.length - 1; i >= 0 && !resultSummary; i -= 1) {
    const message = ordered[i]!;
    if (
      completedRuns.has(message.runId) &&
      message.status === "completed" &&
      !message.semantics?.memorySync &&
      message.semantics?.userVisibleAssistantResponse &&
      isVisibleAssistantReplyMessage(message)
    ) {
      resultSummary = stripMarkdownForPeek(conversationMessageText(message) ?? "");
    }
  }
  return { activity, resultSummary };
}

export function seedHomeTaskPeekActivity(
  observed: HomeTaskPeekActivity | null,
  cached: HomeTaskPeekActivity | null,
): HomeTaskPeekActivity | null {
  if (!cached) return observed;
  return observed?.runId === cached.runId ? retainHomeTaskPeekActivity(cached, observed) : cached;
}

export function observeHomeTaskPeekProgress(
  workbench: AgentWorkbenchService,
  threadId: string,
  runId: string,
  describeTool: (message: ConversationMessage) => string | undefined,
  publish: (progress: HomeTaskPeekProgress | null) => void,
): () => void {
  const controller = new AbortController();
  const messages = new Map<string, ConversationMessage>();

  const accept = (message: ConversationMessage) => {
    if (message.runId !== runId) return false;
    if (message.kind !== "text" && message.kind !== "tool_call" && !message.agentItem?.item?.todoList) {
      return false;
    }
    // Snapshot and live changes can overlap. A message's version orders its updates.
    return acceptMessage(messages, message);
  };

  const publishProgress = () => {
    const current = orderedMessages(messages);
    publish({
      activity: latestHomeTaskProgress(current, runId, describeTool),
      todo: extractLatestPeekTodoList(current, runId),
    });
  };

  workbench.subscribeThreadLive(threadId, {
    onSnapshot(snapshot) {
      if (controller.signal.aborted) return;
      const currentRunId = snapshot.thread.progress?.runId;
      if (currentRunId && currentRunId !== runId) {
        if (messages.size === 0) publish(null);
        return;
      }
      for (const message of snapshot.messages) accept(message);
      publishProgress();
    },
    onChanges(incoming) {
      if (controller.signal.aborted) return;
      let updated = false;
      for (const change of incoming) {
        if (change.message && accept(change.message)) updated = true;
      }
      if (updated) publishProgress();
    },
    onError() {
      if (!controller.signal.aborted) publish(null);
    },
  }, controller.signal, {
    // The dialogue snapshot includes the active Run's work independently of the chat window.
    viewMode: "dialogue",
    pageSize: 24,
    maxBodyBytes: 1024,
  });

  return () => controller.abort();
}
