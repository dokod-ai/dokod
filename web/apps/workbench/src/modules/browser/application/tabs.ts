import { cloudBrowserTab } from "./cloudBrowserTab.ts";
import type { RemoteTabState } from "@dokod/remote-tab";

import type {
  CloudBrowserTab,
  CloudBrowserTabPayload,
  DesktopBrowserTabSummary,
  DesktopBrowserTabsSnapshot,
} from "../contract";
import { isVisibleTab } from "../domain/attention.ts";

/** Tabs of this computer that the panel shows. */
export function visibleDesktopBrowserTabs(
  snapshot: DesktopBrowserTabsSnapshot | null,
): readonly DesktopBrowserTabSummary[] {
  if (!snapshot) return [];
  return snapshot.tabs.filter((tab) => isVisibleTab(tab, snapshot.opensPrivateTabs));
}

/** Whether an Agent waits for the user to do something in the tab. */
export function isHandedOver(tab: DesktopBrowserTabSummary): boolean {
  return tab.ownerKind === "human" && Boolean(tab.pageCrashed || tab.handoffReason);
}

/** A conversation that can show what the Agents ask of the user in browser tabs. */
export interface BrowserNoticeScope {
  readonly threadId: string;
  readonly isRouter: boolean;
  /** The task on screen next to the main conversation. */
  readonly visibleTaskThreadId: string | null;
}

/**
 * Whether a conversation shows the notices about the tabs of a Thread. A task shows its own, and
 * the main conversation those of every task that is not on screen itself. Without a
 * `threadId`, which older desktop clients do not send, every conversation may be the one.
 */
export function showsNoticesOf(threadId: string | undefined, scope: BrowserNoticeScope): boolean {
  if (!scope.isRouter) return !threadId || threadId === scope.threadId;
  return threadId ? threadId !== scope.visibleTaskThreadId : !scope.visibleTaskThreadId;
}

/**
 * Whether the Thread of a tab went on since the user got the tab. The user answered in the
 * conversation then, so its Agent does not wait for the tab any more.
 */
export function agentWentOn(tab: DesktopBrowserTabSummary, runStartedAt: string | undefined): boolean {
  if (!tab.humanControlSince || !runStartedAt) return false;
  return Date.parse(runStartedAt) > Date.parse(tab.humanControlSince);
}

/** Whether the user controls a tab that an Agent opened or was working in. */
export function takenFromAgent(tab: DesktopBrowserTabSummary): boolean {
  return isHandedOver(tab) || (tab.ownerKind === "human" && tab.createdBy === "agent");
}

/** Closing the last tab of a private context clears what it is signed in to. */
export function clearsSignInOnClose(tab: DesktopBrowserTabSummary, snapshot: DesktopBrowserTabsSnapshot): boolean {
  return tab.isEphemeral && !snapshot.tabs.some((other) => other !== tab && other.partition === tab.partition);
}

/** The active visible tab, or `null` when none is selected. */
export function activeVisibleDesktopBrowserTab(
  snapshot: DesktopBrowserTabsSnapshot | null,
): DesktopBrowserTabSummary | null {
  if (!snapshot || !snapshot.activeTabId) return null;
  const visible = visibleDesktopBrowserTabs(snapshot);
  return visible.find((tab) => tab.tabId === snapshot.activeTabId) ?? null;
}

/** The desktop host leaves a user's blank page to the workbench. */
export function isBlankUserTab(tab: DesktopBrowserTabSummary | null | undefined): boolean {
  return Boolean(tab && !tab.cloudContextId && tab.createdBy === "user" && tab.ownerKind !== "agent" &&
    !tab.url && !tab.loading && !tab.failure);
}

/** Compact label for a tab button: title first, then host/address, then fallback. */
export function desktopBrowserTabLabel(
  tab: Pick<DesktopBrowserTabSummary, "title" | "url">,
  fallbackLabel: string,
): string {
  const title = tab.title.trim();
  if (title) return title;
  const rawUrl = tab.url.trim();
  if (!rawUrl || rawUrl === "about:blank") return fallbackLabel;
  return desktopBrowserTabHost(rawUrl);
}

export function desktopBrowserTabHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** The website of a tab and the page on it, without query and fragment; `null` for a blank or local page. */
export function desktopBrowserTabSite(url: string): { readonly host: string; readonly path: string } | null {
  if (!URL.canParse(url)) return null;
  const { protocol, host, pathname } = new URL(url);
  if (protocol !== "http:" && protocol !== "https:") return null;
  return { host, path: pathname === "/" ? "" : pathname };
}

/** What sets the name of a website apart from that of a page in a title. */
const TITLE_BREAK = /\s[-–—/]\s|\s?[|｜·•»›：]\s*|:\s+/g;

/** The part of a name after the beginning that it shares with another one. */
function ownPart(name: string, others: readonly string[], breaks: RegExp): string {
  let start = 0;
  for (const { index, 0: mark } of name.matchAll(breaks)) {
    const end = index + mark.length;
    const shared = name.slice(0, end);
    if (end < name.length && others.some((other) => other !== name && other.startsWith(shared))) start = end;
  }
  return name.slice(start);
}

/**
 * What the tabs are called in a narrow row. Names that begin alike start where they differ, and pages
 * of the same name go by their address.
 */
export function distinctTabLabels(tabs: readonly { readonly label: string; readonly url: string }[]): string[] {
  const labels = tabs.map(({ label }) => label);
  const addresses = tabs.map(({ url }) => {
    const site = desktopBrowserTabSite(url);
    return site ? site.host + site.path : "";
  });
  const names = labels.map((label, index) => {
    const address = addresses[index]!;
    const namesakes = addresses.filter((other, at) => other && other !== address && labels[at] === label);
    return address && namesakes.length > 0
      ? { full: address, short: ownPart(address, namesakes.map((other) => `${other}/`), /\//g) }
      : { full: label, short: ownPart(label, labels, TITLE_BREAK) };
  });
  // What is left of a name may be the same as another one, or as what is left of it.
  return names.map(({ full, short }) =>
    names.some((other) => other.full !== full && (other.short === short || other.full === short)) ? full : short,
  );
}

/** What the user is told about a page that did not load. */
export function loadFailureReason(
  code: string,
): "notFound" | "offline" | "timeout" | "unreachable" | "certificate" | "other" {
  if (code.startsWith("ERR_CERT_")) return "certificate";
  switch (code) {
    case "ERR_NAME_NOT_RESOLVED":
      return "notFound";
    case "ERR_INTERNET_DISCONNECTED":
      return "offline";
    case "ERR_CONNECTION_TIMED_OUT":
    case "ERR_TIMED_OUT":
      return "timeout";
    case "ERR_ADDRESS_UNREACHABLE":
    case "ERR_CONNECTION_CLOSED":
    case "ERR_CONNECTION_REFUSED":
    case "ERR_CONNECTION_RESET":
    case "ERR_EMPTY_RESPONSE":
    case "ERR_SSL_PROTOCOL_ERROR":
      return "unreachable";
    default:
      return "other";
  }
}

/**
 * The tab on screen in a view of the cloud Browser. The view knows it best while it is
 * connected; otherwise the tab stays as it was `last` shown or `listed`.
 */
export function shownCloudBrowserTab(
  { tabId, contextId }: CloudBrowserTabPayload,
  view: Pick<RemoteTabState, "connection" | "control" | "tabs" | "shown" | "crashed"> | null,
  listed: readonly CloudBrowserTab[],
  last: CloudBrowserTab | null,
): CloudBrowserTab {
  const id = view?.shown || tabId;
  const known =
    listed.find((tab) => tab.tabId === id) ??
    (last?.tabId === id ? last : null) ??
    cloudBrowserTab({
      id,
      contextId,
      url: "",
      title: "",
      createdBy: "agent",
      control: "default",
      controlReason: "",
      handoffNote: "",
      private: false,
      crashed: false,
    });
  const page = view?.tabs.find((tab) => tab.id === id);
  if (view?.connection !== "live" || !view.control || !page) return known;
  return cloudBrowserTab({
    id,
    contextId,
    url: page.url,
    title: page.title,
    createdBy: known.createdBy,
    control: view.control.mode,
    controlReason: view.control.reason ?? "",
    handoffNote: view.control.note ?? "",
    ...(known.threadId ? { threadId: known.threadId } : {}),
    ...(known.humanControlSince ? { humanControlSince: known.humanControlSince } : {}),
    private: known.isEphemeral,
    crashed: view.crashed,
  });
}
