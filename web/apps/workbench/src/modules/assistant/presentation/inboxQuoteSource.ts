import type { InboxItem } from "@dokod/sdk";
import type { AgentWorkbenchService, ConversationQuotePayload } from "../../agent/contract";

/** Opens a Router conversation on Home at a message; resolves false when only the drawer can show it. */
export type OpenRouterThread = (
  threadId: string,
  options?: {
    readonly messageId?: string;
    readonly quote?: ConversationQuotePayload;
  },
) => Promise<boolean>;

/** The message a note was saved from, or null when the item keeps no source. */
export function inboxQuoteSource(item: InboxItem | null | undefined): {
  readonly threadId: string;
  readonly messageId: string;
  readonly quote?: ConversationQuotePayload;
} | null {
  const quote = item?.facts.ownerNote?.quote;
  if (!item?.originThreadId || !quote?.messageId) return null;
  const source = { threadId: item.originThreadId, messageId: quote.messageId };
  if (quote.scope !== "excerpt" || !quote.text) return source;
  return {
    ...source,
    quote: {
      messageId: quote.messageId,
      role: quote.role,
      text: quote.text,
      scope: "excerpt",
      ...(quote.startOffset !== undefined && quote.endOffset !== undefined
        ? { startOffset: quote.startOffset, endOffset: quote.endOffset }
        : {}),
      ...(quote.prefix ? { prefix: quote.prefix } : {}),
      ...(quote.suffix ? { suffix: quote.suffix } : {}),
    },
  };
}

/** Closes the item detail and goes to the message the note was saved from. */
export function locateInboxQuoteSource(
  item: InboxItem | null | undefined,
  { inbox, workbench, onOpenRouterThread }: {
    readonly inbox: { select(id: string | null): void };
    readonly workbench: Pick<AgentWorkbenchService, "openById" | "peekThread">;
    readonly onOpenRouterThread?: OpenRouterThread;
  },
): void {
  const source = inboxQuoteSource(item);
  if (!source) return;
  const { threadId, ...location } = source;
  inbox.select(null);
  const openInDrawer = () => {
    void workbench.openById(threadId, location);
  };
  if (workbench.peekThread(threadId)?.origin === "task" || !onOpenRouterThread) {
    openInDrawer();
    return;
  }
  void onOpenRouterThread(threadId, location)
    .then((opened) => {
      if (!opened) openInDrawer();
    })
    .catch(openInDrawer);
}
