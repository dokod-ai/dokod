import type {
  DesktopBrowserAgentActivityEvent,
  DesktopBrowserTabSummary,
  DesktopBrowserTabsSnapshot,
} from "../contract.ts";

/**
 * Whether the panel shows a tab. A private one is there while an Agent or the user controls
 * it; on this computer the client has to open those of an Agent, see `opensPrivateTabs`.
 */
export function isVisibleTab(tab: DesktopBrowserTabSummary, opensPrivateTabs = false): boolean {
  if (!tab.isEphemeral || tab.ownerKind === "human") return true;
  return tab.ownerKind === "agent" && (Boolean(tab.cloudContextId) || opensPrivateTabs);
}

export type DesktopBrowserOrbGroup = "attention" | "running";

export interface DesktopBrowserOrbItem {
  readonly tabId: string;
  readonly cloudContextId?: string;
  /** Thread that holds the tab, or gets it back from the user. */
  readonly threadId?: string;
  readonly group: DesktopBrowserOrbGroup;
  /** A private (ephemeral) tab, rendered like a regular tab with a tinted thumbnail. */
  readonly isPrivate: boolean;
  /** Whether the panel shows the tab. */
  readonly canOpen: boolean;
  readonly title: string;
  readonly url: string;
  readonly host: string;
  readonly handoffReason?: string;
  readonly pageCrashed?: boolean;
  readonly isHandoff: boolean;
  readonly isTakenOver: boolean;
  readonly isActivelyOperating: boolean;
  readonly actionMethod?: string;
}

export interface DesktopBrowserOrbProjection {
  readonly attentionItems: readonly DesktopBrowserOrbItem[];
  readonly runningItems: readonly DesktopBrowserOrbItem[];
  readonly totalCount: number;
  /** Number of tabs explicitly awaiting human intervention (handoff). */
  readonly attentionCount: number;
  readonly hasRunning: boolean;
  readonly hasActiveOperation: boolean;
  /** The tab a click opens. `null` when the panel shows none of them. */
  readonly primaryTabId: string | null;
}

/** What the orb looks like. A tab that waits for the user comes first, then a working Agent. */
export type DesktopBrowserOrbState = "attention" | "running" | "taken-over";

export function desktopBrowserOrbState(
  projection: Pick<DesktopBrowserOrbProjection, "attentionCount" | "hasRunning">,
): DesktopBrowserOrbState {
  if (projection.attentionCount > 0) return "attention";
  return projection.hasRunning ? "running" : "taken-over";
}

/** What the preview shows in one row: the tabs of a Thread, or one tab whose Thread is not known. */
export interface DesktopBrowserOrbTask {
  readonly key: string;
  /** The tab that the row shows and leads to. */
  readonly item: DesktopBrowserOrbItem;
  readonly tabCount: number;
}

/**
 * Puts the tabs of a Thread together, in the place of the first one. The row leads to a tab that needs
 * the user, then to the one an Agent works in or did last, see `lastOperated`.
 */
export function groupOrbTasks(
  { attentionItems, runningItems }: Pick<DesktopBrowserOrbProjection, "attentionItems" | "runningItems">,
  lastOperated?: ReadonlyMap<string, string>,
): readonly DesktopBrowserOrbTask[] {
  const tasks = new Map<string, DesktopBrowserOrbItem[]>();
  for (const item of [...attentionItems, ...runningItems]) {
    const key = item.threadId ?? item.tabId;
    const tabs = tasks.get(key);
    if (tabs) tabs.push(item);
    else tasks.set(key, [item]);
  }
  return [...tasks].map(([key, tabs]) => {
    const openable = tabs.filter((item) => item.canOpen);
    const item =
      openable.find((tab) => tab.group === "attention") ??
      openable.find((tab) => tab.isActivelyOperating) ??
      openable.find((tab) => tab.tabId === lastOperated?.get(key)) ??
      openable[0] ??
      tabs[0]!;
    return { key, item, tabCount: tabs.length };
  });
}

export interface AgentBrowserWork {
  readonly state: "running" | "waiting" | "none";
  /** The tabs that the state is about. */
  readonly tabs: readonly DesktopBrowserOrbItem[];
  /** The one to go to. Absent when the panel shows none of them. */
  readonly target?: DesktopBrowserOrbItem;
}

/**
 * Whether Agents work in the browser now, or else wait for the user there. Single commands are no
 * measure: this computer reports none between two steps, and the cloud Browser reports none at all.
 * A tab that the user took over does not count either: nothing happens in it.
 */
export function agentBrowserWork(
  projection: Pick<DesktopBrowserOrbProjection, "attentionItems" | "runningItems">,
): AgentBrowserWork {
  const running = projection.runningItems;
  const tabs = running.length > 0 ? running : projection.attentionItems.filter((item) => item.isHandoff);
  const openable = tabs.filter((item) => item.canOpen);
  return {
    state: running.length > 0 ? "running" : tabs.length > 0 ? "waiting" : "none",
    tabs,
    target: openable.find((item) => item.isActivelyOperating) ?? openable[0],
  };
}

const EMPTY_PROJECTION: DesktopBrowserOrbProjection = {
  attentionItems: [],
  runningItems: [],
  totalCount: 0,
  attentionCount: 0,
  hasRunning: false,
  hasActiveOperation: false,
  primaryTabId: null,
};

/** Extracts a concise host label from a tab URL, or empty string for blank/invalid URLs. */
export function formatDesktopBrowserHost(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === "about:blank") return "";
  try {
    return new URL(trimmed).host;
  } catch {
    return trimmed;
  }
}

function isTabMatchingActivity(
  tab: DesktopBrowserTabSummary,
  activity: DesktopBrowserAgentActivityEvent | null,
): boolean {
  // What an Agent does in the cloud Browser is not reported.
  if (tab.cloudContextId || tab.ownerKind !== "agent" || !activity || activity.activeCount <= 0) return false;
  if (activity.pageId) return activity.pageId === tab.tabId;
  if (!tab.ownerLabel) return true;
  if (tab.ownerLabel.startsWith("Agent (")) {
    return tab.ownerLabel === `Agent (${activity.spaceId})`;
  }
  return true;
}

/**
 * Projects raw shell tab & activity state into the workbench orb model:
 * - Private tabs appear and open like any other tab, marked with `isPrivate: true`.
 * - Idle user-owned tabs (`ownerKind === "none"`) do not appear in the orb.
 * - Tabs that an Agent waits for the user in (`ownerKind === "human"` with
 *   `handoffReason` or `pageCrashed`) lead the "needs attention" group and turn
 *   the orb amber.
 * - User-taken-over agent tabs remain reachable under "needs attention" so
 *   collapsing the panel never strands a paused agent workflow.
 * - Agent-owned tabs appear under "running".
 */
export function projectDesktopBrowserOrb(
  snapshot: Pick<DesktopBrowserTabsSnapshot, "tabs" | "opensPrivateTabs"> | null,
  activity: DesktopBrowserAgentActivityEvent | null,
): DesktopBrowserOrbProjection {
  if (!snapshot || snapshot.tabs.length === 0) return EMPTY_PROJECTION;

  const handoffItems: DesktopBrowserOrbItem[] = [];
  const takenOverItems: DesktopBrowserOrbItem[] = [];
  const runningItems: DesktopBrowserOrbItem[] = [];

  for (const tab of snapshot.tabs) {
    if (tab.ownerKind === "none") continue;

    const canOpen = isVisibleTab(tab, snapshot.opensPrivateTabs);
    const page = {
      isPrivate: tab.isEphemeral,
      canOpen,
      title: tab.title.trim(),
      url: tab.url,
      host: formatDesktopBrowserHost(tab.url),
    };
    const origin = {
      ...(tab.cloudContextId ? { cloudContextId: tab.cloudContextId } : {}),
      ...(tab.threadId ? { threadId: tab.threadId } : {}),
    };
    if (tab.ownerKind === "human") {
      const reason = tab.handoffReason?.trim() || undefined;
      const isHandoff = Boolean(tab.pageCrashed || reason);
      // Only surface human-owned tabs that came from an agent handoff or an
      // interrupted agent tab; plain user tabs have ownerKind === "none".
      if (!isHandoff && tab.createdBy !== "agent") continue;
      const item: DesktopBrowserOrbItem = {
        tabId: tab.tabId,
        ...origin,
        group: "attention",
        ...page,
        ...(reason ? { handoffReason: reason } : {}),
        ...(tab.pageCrashed ? { pageCrashed: true } : {}),
        isHandoff,
        isTakenOver: !isHandoff,
        isActivelyOperating: false,
      };
      if (isHandoff) handoffItems.push(item);
      else takenOverItems.push(item);
      continue;
    }

    const isActivelyOperating = isTabMatchingActivity(tab, activity);
    runningItems.push({
      tabId: tab.tabId,
      ...origin,
      group: "running",
      ...page,
      isHandoff: false,
      isTakenOver: false,
      isActivelyOperating,
      ...(isActivelyOperating && activity?.method ? { actionMethod: activity.method } : {}),
    });
  }

  return assembleOrb([...handoffItems, ...takenOverItems], runningItems);
}

function assembleOrb(
  attentionItems: readonly DesktopBrowserOrbItem[],
  runningItems: readonly DesktopBrowserOrbItem[],
): DesktopBrowserOrbProjection {
  const totalCount = attentionItems.length + runningItems.length;
  if (totalCount === 0) return EMPTY_PROJECTION;

  const openableRunning = runningItems.filter((item) => item.canOpen);
  const activeRunning = openableRunning.find((item) => item.isActivelyOperating) ?? openableRunning[0];
  return {
    attentionItems,
    runningItems,
    totalCount,
    attentionCount: attentionItems.filter((item) => item.isHandoff).length,
    hasRunning: runningItems.length > 0,
    hasActiveOperation: runningItems.some((item) => item.isActivelyOperating),
    primaryTabId: attentionItems[0]?.tabId ?? activeRunning?.tabId ?? null,
  };
}

/**
 * Keeps, of the tabs that Agents control, those of a Thread at work, or in which a command runs now.
 * A Run that ended leaves its tabs behind, and a Thread whose state is not known does not count.
 * What waits for the user stays, whether or not the Run has stopped.
 */
export function keepWorkingOrb(
  projection: DesktopBrowserOrbProjection,
  workingThreadIds: readonly string[],
): DesktopBrowserOrbProjection {
  const runningItems = projection.runningItems.filter(
    (item) => item.isActivelyOperating || (item.threadId !== undefined && workingThreadIds.includes(item.threadId)),
  );
  return runningItems.length === projection.runningItems.length
    ? projection
    : assembleOrb(projection.attentionItems, runningItems);
}

/** Maps a desktop browser RPC method name to a `common.desktopBrowserOrb` action key. */
export type DesktopBrowserOrbActionKey =
  | "actionNavigate"
  | "actionInteract"
  | "actionFillForm"
  | "actionInspect"
  | "actionScreenshot"
  | "actionWait"
  | "actionScript"
  | "actionDialog"
  | "actionUpload"
  | "actionExport";

export function desktopBrowserOrbActionKey(
  method: string | undefined,
): DesktopBrowserOrbActionKey | null {
  switch (method) {
    case "open":
    case "navigate":
      return "actionNavigate";
    case "interact":
    case "click":
    case "type":
    case "scroll":
      return "actionInteract";
    case "fill_form":
      return "actionFillForm";
    case "snapshot":
    case "inspect":
      return "actionInspect";
    case "screenshot":
      return "actionScreenshot";
    case "wait_for":
      return "actionWait";
    case "run_script":
      return "actionScript";
    case "dialog":
      return "actionDialog";
    case "upload":
      return "actionUpload";
    case "export":
      return "actionExport";
    default:
      return null;
  }
}
