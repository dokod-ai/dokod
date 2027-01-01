import type { ConversationMessage } from "@dokod/sdk";

export function isSuppressedNativeAssistantText(
  message: ConversationMessage,
  suppressed: ReadonlySet<string>,
): boolean {
  return Boolean(message.runId && suppressed.has(message.runId) && !message.child &&
    message.role === "assistant" && message.kind === "text" && !message.notice);
}

/**
 * Whether a reply has a message of its own in the conversation. A web reply usually repeats what its
 * Run wrote there; one that names no Run, such as a result left behind by a voice call, is written
 * nowhere else.
 */
export function isPublishedChannelReply(
  reply: { readonly channel?: string; readonly kind: string; readonly runId?: string },
): boolean {
  if (reply.channel === "web") return reply.kind === "reply" && !reply.runId;
  return (
    (reply.kind === "reply" || reply.kind === "question") &&
    (reply.channel === "feishu" || reply.channel === "lark" ||
      reply.channel === "slack" || reply.channel === "telegram" || reply.channel === "discord")
  );
}
