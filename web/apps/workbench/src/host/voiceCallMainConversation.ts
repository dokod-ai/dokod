import { subscribeKey } from "valtio/vanilla/utils";
import type { IAssistantService } from "../modules/assistant/contract";
import type { VoiceCallMainConversation } from "../modules/voice-call/contract";

/** The main conversation as a call needs it. Null until Home has loaded it. */
export function voiceCallMainConversation(
  assistant: Pick<IAssistantService, "store" | "routerResources"> | undefined,
): VoiceCallMainConversation | null {
  const agent = assistant?.store.agent;
  if (!agent) return null;
  const threadId = agent.mainRouterConversationId;
  return {
    threadId,
    followInteraction(interactionId, onSettled) {
      const store = assistant.routerResources(threadId)?.thread.store;
      if (!store) return () => undefined;
      return subscribeKey(store, "interactions", (interactions) => {
        const found = interactions.find(({ id }) => id === interactionId);
        if (found && found.status !== "pending") onSettled();
      });
    },
  };
}
