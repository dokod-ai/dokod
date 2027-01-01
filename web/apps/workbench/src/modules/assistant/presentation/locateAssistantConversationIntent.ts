export const LOCATE_ASSISTANT_CONVERSATION_EVENT =
  "dokod:locate-assistant-conversation";

export interface AssistantConversationLocateRequest {
  readonly routerConversationId?: string;
  readonly taskThreadId?: string;
  readonly messageId?: string;
  readonly runId?: string;
  readonly replyId?: string;
  readonly attachmentId?: string;
}

let pendingLocateRequest: AssistantConversationLocateRequest | null = null;

/**
 * Requests AssistantPage to reveal a message, channel reply (`channel-reply:<id>`),
 * or task handoff anchor in its owning Router conversation (or archived drawer).
 */
export function requestLocateAssistantConversation(
  request: AssistantConversationLocateRequest,
): void {
  pendingLocateRequest = request;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LOCATE_ASSISTANT_CONVERSATION_EVENT));
  }
}

export function consumeLocateAssistantConversationRequest():
  | AssistantConversationLocateRequest
  | null {
  const request = pendingLocateRequest;
  pendingLocateRequest = null;
  return request;
}
