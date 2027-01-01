import { preloadableLazy } from "../../../shared/preloadableLazy";

// Most visits never open the find, so its code stays out of the conversation's first load.
const conversationFindBar = preloadableLazy(() =>
  import("./ConversationFindBar").then((module) => ({ default: module.ConversationFindBar })),
);

export const ConversationFindBar = conversationFindBar.Component;

export function preloadConversationFindBar(): Promise<void> {
  return conversationFindBar.preload();
}
