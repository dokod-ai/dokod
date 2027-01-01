import type { RunResult } from "@dokod/sdk";
import type { ConversationMessage } from "./models";

/** Which reply delivered a file, and from where. It is no permission to read the file there. */
export interface AttachmentDelivery {
  readonly computerId: string;
  readonly threadId: string;
  readonly messageId: string;
  readonly path: string;
}

/** A finished reply that delivered files. */
export interface DeliveringReply {
  readonly messageId: string;
  readonly runId: string;
  readonly computerId: string;
  readonly paths: readonly string[];
}

/** The finished replies of a conversation that delivered files, newest first. */
export function deliveringReplies(
  messages: readonly ConversationMessage[],
  runs: readonly Pick<RunResult, "run">[],
): DeliveringReply[] {
  const computers = new Map(runs.map(({ run }) => [run.id, run.workspaceComputerId]));
  const replies: DeliveringReply[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const { id: messageId, runId, role, status, child, agentItem } = messages[index]!;
    const paths = agentItem?.item?.assistantText?.workspaceFiles;
    const computerId = computers.get(runId);
    if (role !== "assistant" || status !== "completed" || child || !paths?.length || !computerId) continue;
    replies.push({ messageId, runId, computerId, paths: [...paths] });
  }
  return replies;
}

/**
 * The reply that delivered the file. Without the output it was published as, that is the newest one
 * on this Mac to deliver a file of that name: an attachment is always named after its file. Null when
 * it came from another computer, undefined when none of these replies delivered it.
 */
export function deliveryIn(
  replies: readonly DeliveringReply[],
  file: { readonly threadId: string; readonly name: string; readonly output?: { readonly runId: string; readonly path: string } },
  thisComputerId: string | null,
): AttachmentDelivery | null | undefined {
  const { threadId, name, output } = file;
  const here = (computerId: string) => thisComputerId === null || computerId === thisComputerId;
  for (const { messageId, runId, computerId, paths } of replies) {
    if (output) {
      if (runId !== output.runId || !paths.includes(output.path)) continue;
      return here(computerId) ? { computerId, threadId, messageId, path: output.path } : null;
    }
    const path = here(computerId) && paths.find((candidate) => candidate.slice(candidate.lastIndexOf("/") + 1) === name);
    if (path) return { computerId, threadId, messageId, path };
  }
  return undefined;
}
