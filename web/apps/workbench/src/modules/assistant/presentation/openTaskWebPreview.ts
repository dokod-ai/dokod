import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import type { ICompanionSidebar } from "../../companion-sidebar/contract";
import { classifyWebsiteEmbedPolicy, type IWebPreview } from "../../web-preview/contract";

/** Opens a page a task produced in the sidebar, or in a new tab when it cannot be shown there. */
export function openTaskWebPreview(sidebar: ICompanionSidebar, webPreview: IWebPreview, url: string): void {
  const scopeKey = sidebar.store.scopeKey;
  if (openDesktopBrowserPanel(sidebar, scopeKey, url)) return;
  if (scopeKey && !classifyWebsiteEmbedPolicy(url).blocked && !webPreview.open(url, scopeKey)) return;
  window.open(url, "_blank", "noopener,noreferrer");
}
