import { isBlankUrl } from "./hibernation.ts";

interface StripTab {
  readonly tabId: string;
  readonly isEphemeral: boolean;
  readonly ownerKind: "none" | "agent" | "human";
}

/** A private tab stays in the panel's tab strip while controlled by an Agent or the user. */
export function isInTabStrip(tab: Pick<StripTab, "isEphemeral" | "ownerKind">): boolean {
  return !tab.isEphemeral || tab.ownerKind !== "none";
}

/**
 * Whether a tab that an agent opens, claims or navigates becomes the active one.
 * It never replaces the tab that the user is looking at. The panel does not open
 * by itself either: the workbench shows that an agent is running or needs help.
 */
export function activatesAgentTab(input: { readonly isEphemeral: boolean; readonly hasActiveTab: boolean }): boolean {
  return !input.hasActiveTab;
}

/** The tab to show when the active one is absent or leaves the strip: `preferred`, or else the most recent. */
export function pickFallbackActiveTabId(tabs: readonly StripTab[], preferred: string | null = null): string | null {
  const shown = tabs.filter(isInTabStrip);
  return (shown.find(({ tabId }) => tabId === preferred) ?? shown.at(-1))?.tabId ?? null;
}

/**
 * The neighbor to activate when `closingTabId` is closed: the next visible tab
 * to its right, or the one immediately to its left if it was the last tab.
 */
export function pickAdjacentTabId(tabs: readonly StripTab[], closingTabId: string): string | null {
  const shown = tabs.filter(isInTabStrip);
  const index = shown.findIndex(({ tabId }) => tabId === closingTabId);
  if (index < 0) return null;
  return shown[index + 1]?.tabId ?? shown[index - 1]?.tabId ?? null;
}

/** The next or previous visible tab in the strip, wrapping around. */
export function pickCycledTabId(
  tabs: readonly StripTab[],
  activeTabId: string | null,
  direction: 1 | -1,
): string | null {
  const shown = tabs.filter(isInTabStrip);
  if (shown.length < 2) return null;
  const index = activeTabId ? shown.findIndex(({ tabId }) => tabId === activeTabId) : -1;
  if (index < 0) return (direction === 1 ? shown[0] : shown.at(-1))?.tabId ?? null;
  const nextIndex = (index + direction + shown.length) % shown.length;
  return shown[nextIndex]?.tabId ?? null;
}

/**
 * A person's tab that has no page yet. The workbench draws its own empty state
 * for it, so the native view must stay out of the way: Chromium paints
 * `about:blank` near-black when the system is dark, whatever theme the
 * workbench uses. An agent's blank tab stays as it is, since the agent may be
 * writing into that document.
 */
export function isEmptyUserTab(tab: {
  readonly url: string;
  readonly createdBy: "user" | "agent";
  readonly ownerKind: "none" | "agent" | "human";
}): boolean {
  return tab.createdBy === "user" && tab.ownerKind !== "agent" && isBlankUrl(tab.url);
}
