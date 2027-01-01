import { useCallback } from "react";
import { parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import { useService } from "@dokod/infra/di";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import { IAssistantInbox } from "../contract";

/** Opens the links in a question card's text; `openThread` decides where a mentioned conversation is shown. */
export function useQuestionLinkClick(openThread: (threadId: string) => void): (href: string) => void {
  const inbox = useService(IAssistantInbox);
  const sidebar = useService(ICompanionSidebar);
  return useCallback(
    (href: string) => {
      const mention = parseRichTextMentionHref(href);
      if (mention?.providerId === "agent-session" && mention.entityId) {
        openThread(mention.entityId);
        return;
      }
      if (mention?.providerId === "inbox-item" && mention.entityId) {
        inbox.select(mention.entityId);
        return;
      }
      let url = mention ? "" : href;
      if (mention?.providerId === "web-preview") {
        try {
          url = new URL(href).searchParams.get("url") ?? "";
        } catch {
          return;
        }
      }
      if (!/^https?:\/\//i.test(url) || openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, url)) return;
      window.open(url, "_blank", "noopener,noreferrer");
    },
    [inbox, openThread, sidebar],
  );
}
