import { toast } from "@dokod/ui-system/components/sonner";

import { errorMessage } from "../../../shared/errors";
import type { BrowserTabTask } from "@dokod/sdk";
import type { DesktopBrowserTabSummary, ICloudBrowser } from "../contract";

/** Closes a tab of the cloud Browser that is not on screen, and says when that failed. */
export async function closeCloudTab(browser: ICloudBrowser, tab: DesktopBrowserTabSummary, task?: BrowserTabTask): Promise<void> {
  try {
    await browser.closeTab(tab.tabId, tab.ownerKind === "agent" ? {
      threadId: tab.threadId, runId: task?.runId, guidanceId: task?.guidanceId,
    } : undefined);
  } catch (error) {
    toast.error(errorMessage(error));
  }
}
