import { parseShortcuts, type ShortcutOverrides } from "../../../shared/shortcuts.ts";
import { parseCallVoice, type CallVoice } from "./callVoices.ts";

export const preferenceOptions = {
  theme: ["light", "dark", "system"],
  transcriptSize: ["small", "medium", "large"],
  transcriptWidth: ["narrow", "medium", "wide"],
  assistantMessageStyle: ["bubbles", "plain"],
} as const;

export const allNavigationSurfaces = [
  "home",
  "computers",
  "channels",
  "automations",
  "assets",
  "usage",
  "connectors",
  "workspaces",
] as const;

export type NavigationSurface = (typeof allNavigationSurfaces)[number];

/** Runtime surfaces live together in the RUNTIME section of the sidebar. */
export const agentNavigationSurfaces = [
  "computers",
] as const satisfies readonly NavigationSurface[];

/** Tool surfaces shown in the lower sidebar group, or in the account menu when moved there. */
export const toolNavigationSurfaces = [
  "channels",
  "automations",
  "connectors",
  "workspaces",
] as const satisfies readonly NavigationSurface[];

const agentNavigationSurfaceSet = new Set<NavigationSurface>(agentNavigationSurfaces);
const toolNavigationSurfaceSet = new Set<NavigationSurface>(toolNavigationSurfaces);

export type NavigationSidebarRegion = "general" | "agent" | "tools";

export function navigationSurfaceRegion(surface: NavigationSurface): NavigationSidebarRegion {
  if (agentNavigationSurfaceSet.has(surface)) return "agent";
  if (toolNavigationSurfaceSet.has(surface)) return "tools";
  return "general";
}

/** Surfaces pinned to the sidebar that cannot be moved into the account menu. */
export const sidebarLockedNavigationSurfaces = [
  "home",
  ...agentNavigationSurfaces,
] as const satisfies readonly NavigationSurface[];

const sidebarLockedNavigationSurfaceSet = new Set<NavigationSurface>(
  sidebarLockedNavigationSurfaces,
);

export function isSidebarLockedNavigationSurface(surface: NavigationSurface): boolean {
  return sidebarLockedNavigationSurfaceSet.has(surface);
}

export function partitionSidebarSurfaces(list: readonly NavigationSurface[]): {
  readonly general: NavigationSurface[];
  readonly agent: NavigationSurface[];
  readonly tools: NavigationSurface[];
} {
  const general: NavigationSurface[] = [];
  const agent: NavigationSurface[] = [];
  const tools: NavigationSurface[] = [];
  for (const item of list) {
    const region = navigationSurfaceRegion(item);
    if (region === "agent") {
      agent.push(item);
    } else if (region === "tools") {
      tools.push(item);
    } else {
      general.push(item);
    }
  }
  return { general, agent, tools };
}

/**
 * Reorders only the currently visible sidebar surfaces while keeping any hidden
 * surfaces (such as `workspaces`)
 * pinned at their original index slots.
 */
export function mergeVisibleSidebarOrder(
  currentSidebar: readonly NavigationSurface[],
  nextVisibleSidebar: readonly NavigationSurface[],
): NavigationSurface[] {
  const visibleSet = new Set(nextVisibleSidebar);
  const queue = [...nextVisibleSidebar];
  const merged: NavigationSurface[] = [];
  let cursor = 0;
  for (const surface of currentSidebar) {
    if (visibleSet.has(surface)) {
      if (cursor < queue.length) {
        merged.push(queue[cursor++]!);
      }
    } else {
      merged.push(surface);
    }
  }
  while (cursor < queue.length) {
    merged.push(queue[cursor++]!);
  }
  return merged;
}

/** Moves a surface between the sidebar and the account menu; a returning surface takes its default position. */
export function placeNavigationSurface(
  navigation: NavigationPreferences,
  surface: NavigationSurface,
  area: keyof NavigationPreferences,
): NavigationPreferences {
  const rank = (item: NavigationSurface) => defaultNavigationPreferences.sidebar.indexOf(item);
  const sidebar = navigation.sidebar.filter(item => item !== surface);
  const accountMenu = navigation.accountMenu.filter(item => item !== surface);
  if (area === "sidebar") {
    const next = sidebar.findIndex(item => rank(item) > rank(surface));
    sidebar.splice(next < 0 ? sidebar.length : next, 0, surface);
  } else {
    accountMenu.push(surface);
    accountMenu.sort((a, b) => rank(a) - rank(b));
  }
  return { sidebar, accountMenu };
}

function orderSidebarByRegion(list: readonly NavigationSurface[]): NavigationSurface[] {
  const { general, agent, tools } = partitionSidebarSurfaces(list);
  return [...general, ...agent, ...tools];
}

export const CURRENT_NAVIGATION_VERSION = 6;

export interface NavigationPreferences {
  readonly sidebar: readonly NavigationSurface[];
  readonly accountMenu: readonly NavigationSurface[];
}

export const defaultNavigationPreferences: NavigationPreferences = {
  sidebar: ["home", "computers", "channels", "automations", "connectors", "workspaces"],
  accountMenu: ["assets", "usage"],
};

const navigationSurfaceSet = new Set<string>(allNavigationSurfaces);

function isNavigationSurface(value: unknown): value is NavigationSurface {
  return typeof value === "string" && navigationSurfaceSet.has(value);
}

export function normalizeNavigationPreferences(value: unknown): NavigationPreferences {
  const defaults: NavigationPreferences = {
    sidebar: [...defaultNavigationPreferences.sidebar],
    accountMenu: [...defaultNavigationPreferences.accountMenu],
  };
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return defaults;
  }
  const raw = value as Record<string, unknown>;
  // Keep Drive first below Settings even when a saved sidebar order includes it.
  const seen = new Set<NavigationSurface>(defaults.accountMenu);
  const sidebar: NavigationSurface[] = [];
  const accountMenu = [...defaults.accountMenu];

  if (Array.isArray(raw.sidebar)) {
    for (const item of raw.sidebar) {
      if (isNavigationSurface(item) && !seen.has(item)) {
        seen.add(item);
        sidebar.push(item);
      }
    }
  }
  if (Array.isArray(raw.accountMenu)) {
    for (const item of raw.accountMenu) {
      if (isNavigationSurface(item) && !seen.has(item)) {
        seen.add(item);
        if (isSidebarLockedNavigationSurface(item)) {
          sidebar.push(item);
        } else {
          accountMenu.push(item);
        }
      }
    }
  }

  // Ensure any newly introduced or omitted surface remains reachable in its default area.
  for (const item of defaults.sidebar) {
    if (!seen.has(item)) {
      seen.add(item);
      sidebar.push(item);
    }
  }

  // Keep at least one item in the left navigation bar.
  if (sidebar.length === 0 && accountMenu.length > 0) {
    const fallbackIndex = accountMenu.indexOf("home");
    const [moved] = accountMenu.splice(fallbackIndex >= 0 ? fallbackIndex : 0, 1);
    if (moved) sidebar.push(moved);
  }

  return { sidebar: orderSidebarByRegion(sidebar), accountMenu };
}

export function reorderNavigationList(
  list: readonly NavigationSurface[],
  from: NavigationSurface,
  to: NavigationSurface,
  position: "before" | "after",
): NavigationSurface[] {
  if (from === to) return [...list];
  if (navigationSurfaceRegion(from) !== navigationSurfaceRegion(to)) {
    return [...list];
  }
  const filtered = list.filter(item => item !== from);
  const targetIndex = filtered.indexOf(to);
  if (targetIndex < 0) return [...list];
  const insertAt = position === "before" ? targetIndex : targetIndex + 1;
  filtered.splice(insertAt, 0, from);
  return orderSidebarByRegion(filtered);
}

/** The composer buttons that open the `@`, `$` and `/` palettes. */
export const composerTriggers = ["mention", "workflow", "slash"] as const;
export type ComposerTrigger = (typeof composerTriggers)[number];

export type Preferences = {
  readonly [Key in keyof typeof preferenceOptions]: (typeof preferenceOptions)[Key][number];
} & {
  readonly showDetailedUsage: boolean;
  /** Opt-in Labs view replacing the Tasks rail with Matters & Progress timeline. */
  readonly mattersEnabled: boolean;
  /** The voice doko calls with. Null leaves it to the server. */
  readonly callVoice: CallVoice | null;
  readonly uiSoundEnabled: boolean;
  readonly taskCompletionSoundEnabled: boolean;
  readonly showHomeOutputsTab: boolean;
  readonly navigation: NavigationPreferences;
  /** Hides only the buttons; typing the character still opens its palette. */
  readonly hiddenComposerTriggers: readonly ComposerTrigger[];
  readonly shortcuts: ShortcutOverrides;
  readonly navigationCustomized?: boolean;
  readonly navigationVersion?: number;
};

export const defaultPreferences: Preferences = {
  theme: "light",
  shortcuts: {},
  transcriptSize: "small",
  transcriptWidth: "medium",
  assistantMessageStyle: "bubbles",
  showDetailedUsage: false,
  mattersEnabled: false,
  callVoice: null,
  uiSoundEnabled: false,
  taskCompletionSoundEnabled: false,
  showHomeOutputsTab: false,
  navigation: {
    sidebar: [...defaultNavigationPreferences.sidebar],
    accountMenu: [...defaultNavigationPreferences.accountMenu],
  },
  hiddenComposerTriggers: [],
  navigationVersion: CURRENT_NAVIGATION_VERSION,
};

function parseOption<Key extends keyof typeof preferenceOptions>(
  key: Key,
  value: unknown,
): Preferences[Key] {
  return (
    (preferenceOptions[key] as readonly unknown[]).includes(value)
      ? value
      : defaultPreferences[key]
  ) as Preferences[Key];
}

export const GENERAL_PREFERENCES_STORAGE_KEY = "dokod.settings.general.v1";

/**
 * Whether the Home right-rail Outputs tab should be shown.
 * Enabling Matters hides the Outputs tab while preserving the saved classic-view preference.
 */
export function isHomeOutputsTabVisible(
  preferences: Pick<Preferences, "mattersEnabled" | "showHomeOutputsTab">,
): boolean {
  return !preferences.mattersEnabled && preferences.showHomeOutputsTab;
}

export function parsePreferences(value: unknown): Preferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid stored settings format");
  const stored = value as Record<string, unknown>;
  const navigationCustomized =
    stored.navigationCustomized === true &&
    stored.navigationVersion === CURRENT_NAVIGATION_VERSION;
  const navigation = navigationCustomized
    ? normalizeNavigationPreferences(stored.navigation)
    : {
        sidebar: [...defaultNavigationPreferences.sidebar],
        accountMenu: [...defaultNavigationPreferences.accountMenu],
      };
  const hiddenTriggers: readonly unknown[] = Array.isArray(stored.hiddenComposerTriggers)
    ? stored.hiddenComposerTriggers
    : [];
  return {
    theme: parseOption("theme", stored.theme),
    shortcuts: parseShortcuts(stored.shortcuts),
    transcriptSize: parseOption("transcriptSize", stored.transcriptSize),
    transcriptWidth: parseOption("transcriptWidth", stored.transcriptWidth),
    assistantMessageStyle: parseOption("assistantMessageStyle", stored.assistantMessageStyle),
    showDetailedUsage: stored.showDetailedUsage === true,
    mattersEnabled: stored.mattersEnabled === true,
    callVoice: parseCallVoice(stored.callVoice),
    uiSoundEnabled: stored.uiSoundEnabled === true,
    taskCompletionSoundEnabled: stored.taskCompletionSoundEnabled === true,
    showHomeOutputsTab: stored.showHomeOutputsTab === true,
    navigation,
    hiddenComposerTriggers: composerTriggers.filter(trigger => hiddenTriggers.includes(trigger)),
    navigationCustomized,
    navigationVersion: CURRENT_NAVIGATION_VERSION,
  };
}
