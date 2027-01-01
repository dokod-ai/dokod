import type { BrowserTabSummary } from "@dokod/sdk";
import type { CloudBrowserTab } from "../contract";

/** Shows a tab of the cloud Browser the way the panel knows the tabs of this computer. */
export function cloudBrowserTab(tab: BrowserTabSummary): CloudBrowserTab {
  const human = tab.control === "human";
  const pageCrashed = human && tab.controlReason === "page_crashed";
  const handoffReason = human && tab.controlReason === "agent_handoff" ? tab.handoffNote : "";
  return {
    tabId: tab.id,
    cloudContextId: tab.contextId,
    url: tab.url,
    title: tab.title,
    canGoBack: true,
    canGoForward: true,
    secure: tab.url.startsWith("https:"),
    partition: tab.contextId,
    isEphemeral: tab.private,
    createdBy: tab.createdBy,
    ownerKind: tab.control === "default" ? "none" : tab.control,
    ...(tab.threadId ? { threadId: tab.threadId } : {}),
    ...(tab.humanControlSince ? { humanControlSince: tab.humanControlSince } : {}),
    ...(handoffReason ? { handoffReason } : {}),
    ...(pageCrashed ? { pageCrashed } : {}),
    ...(tab.crashed ? { failure: { kind: "crash" as const } } : {}),
    active: false,
  };
}
