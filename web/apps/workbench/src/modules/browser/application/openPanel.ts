import type { IDriveSaves } from "../../drive/contract";
import type { CompanionSidebarContent, CompanionSidebarScopeKey, ICompanionSidebar } from "../../companion-sidebar/contract.ts";
import {
  cloudBrowserTabFromLink,
  createCloudBrowserTabContent,
  createDesktopBrowserSidebarContent,
  deliveredPageFromLink,
  desktopBrowserBridge,
  type DeliveredPage,
  type DesktopBrowserPanelBridge,
  type DesktopBrowserTabSummary,
} from "../contract.ts";

/** The origin whose addresses need the account session the panel does not have. */
function appOrigin(): string | null {
  const origin = globalThis.location?.origin;
  return typeof origin === "string" && origin !== "null" ? origin : null;
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  );
}

/**
 * The address a panel may show, normalized, or `null` when it must not.
 *
 * The native page view runs in its own session partition, so an address that
 * needs the account session would only render an anonymous copy of the page —
 * the app's own origin therefore stays in a real browser. Local loopback dev
 * servers (`http://localhost`, `http://127.0.0.1`, `http://[::1]`) are allowed
 * alongside `https:` so local services open directly inside the panel.
 * Everything else the panel cannot be trusted with answers `null`, and the
 * caller keeps its existing fallback.
 */
export function desktopBrowserUrl(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const allowedProtocol =
    url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname));
  if (!allowedProtocol) return null;
  if (url.username || url.password) return null;
  if (url.origin === appOrigin()) return null;
  return url.href;
}

/** The tab of the cloud Browser that a link of dokod is about. */
function cloudTabOf(rawUrl: string) {
  const origin = appOrigin();
  return origin ? cloudBrowserTabFromLink(rawUrl, origin) : null;
}

/** Opens the panel once the shell has the page, so that a refusal leaves the user where they are. */
async function openDeliveredPage(
  bridge: DesktopBrowserPanelBridge,
  page: DeliveredPage,
  openPanel: () => void,
): Promise<void> {
  const { url, proxyId, domains } = page;
  const opened = await bridge.openDeliveredPage!({ url, proxyId, domains }).catch(() => ({ ok: false, reason: "failed" }));
  if (opened.ok) openPanel();
  else await (await import("./deliveredPageRefusal.ts")).showDeliveredPageRefusal(opened.reason);
}

/** A delivered page replaces its source tab only once the shell accepts its proxy. */
export function openCloudBrowserLink(rawUrl: string, open: (content: CompanionSidebarContent) => boolean): boolean {
  const cloudTab = cloudTabOf(rawUrl);
  if (!cloudTab) return false;
  const bridge = desktopBrowserBridge();
  const page = bridge?.openDeliveredPage && deliveredPageFromLink(rawUrl, appOrigin()!);
  if (!page) return open(createCloudBrowserTabContent(cloudTab));
  void openDeliveredPage(bridge, page, () => open(createDesktopBrowserSidebarContent()));
  return true;
}

/**
 * Opens `rawUrl` in the browser panel and reports whether it did. A link to a tab of the
 * cloud Browser opens that tab, in any browser; other pages need the desktop client. That one
 * opens a page behind a Workspace proxy itself.
 *
 * Callers keep their own fallback for `false`: an ordinary browser has no panel,
 * a surface without a sidebar scope has nowhere to put one, and an address the
 * panel must not load belongs to the system browser.
 */
export function openDesktopBrowserPanel(
  sidebar: ICompanionSidebar,
  scopeKey: CompanionSidebarScopeKey | null | undefined,
  rawUrl: string,
): boolean {
  if (!scopeKey) return false;
  if (openCloudBrowserLink(rawUrl, (content) => sidebar.open(scopeKey, content))) return true;
  const bridge = desktopBrowserBridge();
  if (!bridge) return false;
  const url = desktopBrowserUrl(rawUrl);
  if (!url) return false;
  const content = createDesktopBrowserSidebarContent(url);
  if (!sidebar.open(scopeKey, content)) return false;
  waitingLinks.push({ url, request: content.payload.request! });
  return true;
}

/**
 * Links that no panel has asked the shell for yet, oldest first. The sidebar keeps only the newest
 * one, and a panel that opens for the first time takes a moment to load.
 */
const waitingLinks: { readonly url: string; readonly request: number }[] = [];

/** Hands out the links that were clicked before `request`, once. */
export function takeLinksBefore(request: number): readonly { readonly url: string; readonly request: number }[] {
  const next = waitingLinks.findIndex((link) => link.request > request);
  return waitingLinks
    .splice(0, next < 0 ? waitingLinks.length : next)
    .filter((link) => link.request < request);
}

/**
 * Tells the user how downloads end that they cannot see: the panel is collapsed, or shows another
 * tab. Returns an unsubscribe.
 */
export function watchDesktopDownloads(sidebar: ICompanionSidebar, saves: IDriveSaves): () => void {
  const bridge = desktopBrowserBridge();
  const unsubscribe = bridge?.onDownloadFinished?.((download) => {
    void import("./downloadNotice.ts").then(({ showDownloadNotice }) =>
      showDownloadNotice(bridge, download, () => openDesktopBrowserTab(sidebar, sidebar.store.scopeKey), saves),
    );
  });
  return () => unsubscribe?.();
}

/**
 * Opens the desktop browser panel and activates a specific shell-hosted tab.
 * Selecting the tab before opening ensures the native view attaches directly to
 * the chosen tab on first paint instead of flashing the previously active tab.
 */
export function openDesktopBrowserTab(
  sidebar: ICompanionSidebar,
  scopeKey: CompanionSidebarScopeKey | null | undefined,
  tabId?: string | null,
): boolean {
  const bridge = desktopBrowserBridge();
  if (!scopeKey || !bridge) return false;
  if (tabId) {
    void bridge.selectTab?.(tabId);
  }
  return sidebar.open(scopeKey, createDesktopBrowserSidebarContent());
}

/** Opens the panel on a tab, of this computer or of the cloud Browser. */
export function openBrowserTab(
  sidebar: ICompanionSidebar,
  scopeKey: CompanionSidebarScopeKey | null | undefined,
  { tabId, cloudContextId }: Pick<DesktopBrowserTabSummary, "tabId" | "cloudContextId">,
): boolean {
  if (!cloudContextId) return openDesktopBrowserTab(sidebar, scopeKey, tabId);
  if (!scopeKey) return false;
  return sidebar.open(scopeKey, createCloudBrowserTabContent({ tabId, contextId: cloudContextId }));
}

/** Where a link that asks for a tab of its own should actually open. */
export type BlankLinkIntent = "panel" | "external" | "default";

/**
 * Whether a link must leave the workbench: it says so with `data-open-external`,
 * or it sits in a modal dialog, whose backdrop would cover the panel and leave
 * the page it opened unreachable until the dialog is closed.
 */
export function opensInSystemBrowser(anchor: Pick<Element, "closest" | "hasAttribute">): boolean {
  return anchor.hasAttribute("data-open-external") || anchor.closest('[data-modal="true"]') !== null;
}

/**
 * Decides where a `target="_blank"` link opens.
 *
 * Authorization belongs to the system browser, and a page says so by marking its
 * link `data-open-external`: signing in to Slack or Feishu needs the session the
 * person already has in that browser, which the panel never shares, and a
 * Telegram handoff has to reach the Telegram app rather than a pane. Everything
 * else the panel can host stays there, and every other link keeps its default.
 */
export function blankLinkIntent(
  href: string | null | undefined,
  options: { readonly external?: boolean; readonly download?: boolean } = {},
): BlankLinkIntent {
  if (options.download) return "default";
  if (options.external) return "external";
  return href && (cloudTabOf(href) || desktopBrowserUrl(href)) ? "panel" : "default";
}
