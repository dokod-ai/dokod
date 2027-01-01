import { subscribe } from "valtio/vanilla";
import { setDocumentTitleAttentionPrefix } from "../../../../host/documentTitle";
import { subscribeDokodLocale, t } from "../../../../i18n";
import { readListedThreads, type AgentWorkbenchService } from "../../../agent/contract";
import type { AssistantService } from "../../application/assistant-service";
import type { RouterConversationsService } from "../../application/router-conversations-service";
import { resolveRouterTabActivities } from "../../domain/routerTabActivity";
import { bindBrowserTabAttention } from "./browser-tab-attention";

export function bindAssistantBrowserAttention(
  doc: Document,
  assistant: AssistantService,
  routerConversations: RouterConversationsService,
  workbench: AgentWorkbenchService,
): () => void {
  const tabs = routerConversations.store;
  const browser = bindBrowserTabAttention(
    doc,
    () => {
      const activity = resolveRouterTabActivities(assistant.store, tabs, readListedThreads(workbench),
        workbench.computers.store.directory, assistant.handoffs.store.handoffs);
      const waiting = tabs.openTabOrder.some(id => activity[id] === "waiting");
      return {
        waitingLabel: waiting ? t("assistant.routerConversations.statusWaiting") : "",
        unreadCount: tabs.openTabOrder.reduce((sum, id) => sum + (tabs.replyUnreadCounts[id] ?? 0) + (tabs.unreadCounts[id] ?? 0), 0),
      };
    },
    { setAttentionPrefix: setDocumentTitleAttentionPrefix },
  );
  const releases = [
    browser.dispose,
    subscribe(tabs, browser.sync),
    subscribe(assistant.store, browser.sync),
    subscribe(workbench.store, browser.sync),
    subscribe(workbench.taskProgress.store, browser.sync),
    subscribe(workbench.management.store, browser.sync),
    subscribe(assistant.handoffs.store, browser.sync),
    subscribeDokodLocale(browser.sync),
  ];
  return () => { for (const release of releases) release(); };
}
