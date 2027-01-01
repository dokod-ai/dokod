import { conversationMessageText } from "../../../shared/chat/conversation";
import type { ConversationMessage } from "../contract";
import { removeDispatchLinks } from "./threadLink";

interface CachedDisplayMessageEntry {
  readonly key: string;
  readonly output: ConversationMessage;
}

export interface DisplayConversationCache {
  readonly entries: WeakMap<ConversationMessage, CachedDisplayMessageEntry>;
}

export function createDisplayConversationCache(): DisplayConversationCache {
  return { entries: new WeakMap<ConversationMessage, CachedDisplayMessageEntry>() };
}

function buildStrippedLinksCacheKey(origin: string, threadIds: ReadonlySet<string>): string {
  if (threadIds.size === 1) {
    const first = threadIds.values().next().value ?? "";
    return `${origin}\0${first}`;
  }
  const sorted = Array.from(threadIds).sort();
  return `${origin}\0${sorted.join("\0")}`;
}

/**
 * Strips visible/dispatched thread links from assistant messages while preserving
 * object identity for unchanged historical messages via a WeakMap keyed by source
 * message reference + canonical link-set key.
 */
export function projectDisplayMessagesWithCache(input: {
  readonly messages: ConversationMessage[];
  readonly origin: string;
  readonly cache: DisplayConversationCache;
  readonly resolveStrippedThreadIds: (message: ConversationMessage) => ReadonlySet<string> | null;
}): ConversationMessage[] {
  const { messages, origin, cache, resolveStrippedThreadIds } = input;
  let result: ConversationMessage[] | null = null;

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    const threadIds = resolveStrippedThreadIds(message);
    let projected = message;

    if (threadIds && threadIds.size > 0) {
      const key = buildStrippedLinksCacheKey(origin, threadIds);
      const cached = cache.entries.get(message);
      if (cached && cached.key === key) {
        projected = cached.output;
      } else {
        const body = conversationMessageText(message);
        if (body) {
          const text = removeDispatchLinks(body, threadIds, origin);
          projected =
            text === body ? message : { ...message, textBody: { ...message.textBody, text } };
        }
        cache.entries.set(message, { key, output: projected });
      }
    }

    if (result) {
      result.push(projected);
    } else if (projected !== message) {
      result = messages.slice(0, index);
      result.push(projected);
    }
  }

  return result ?? messages;
}
