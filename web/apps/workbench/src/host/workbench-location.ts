import { legacyWorkbenchPrefix, stripWorkbenchPrefix, workbenchBase } from "../shared/workbenchBase.ts";
import { htmlPreviewPageTarget } from "../shared/htmlPreviewPage.ts";
import type { WorkbenchLocation, WorkbenchLocationTab, WorkbenchSurface } from "../modules/agent/contract";
import { PAYMENT_RETURN_PATH, parsePaymentReturn, type PaymentReturn } from "../shared/paymentReturn.ts";
import { isMemorySettingsAlias, resolveAssistantSettingsSection } from "../modules/assistant/contract";

const VALID_WORKSPACE_TABS = new Set<WorkbenchLocationTab>([
  "tasks",
  "status",
  "usage",
  "files",
  "terminal",
]);

function parseLocationTab(raw: string | null): WorkbenchLocationTab | undefined {
  if (!raw) return undefined;
  return VALID_WORKSPACE_TABS.has(raw as WorkbenchLocationTab)
    ? (raw as WorkbenchLocationTab)
    : undefined;
}

const WORKBENCH_ROOT_PREFIXES = [
  "/tasks",
  "/activity",
  "/drive",
  "/usage",
  "/computers",
  "/workspaces",
  "/channels",
  "/extensions",
  "/automations",
  "/html-preview",
  "/ui-showcase",
] as const;

export const AUTH_POPUP_START_PATH = `${workbenchBase}auth-popup/start`;
export const AUTH_POPUP_COMPLETE_PATH = `${workbenchBase}auth-popup/complete`;

export function isAuthPopupPathname(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "");
  return (
    normalized === AUTH_POPUP_START_PATH ||
    normalized === AUTH_POPUP_COMPLETE_PATH ||
    normalized === "/auth-popup/start" ||
    normalized === "/auth-popup/complete"
  );
}

export function isWorkbenchPathname(pathname: string): boolean {
  if (pathname === "/" || legacyWorkbenchPrefix.test(pathname)) {
    return true;
  }
  return WORKBENCH_ROOT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

// A modal leaves the address intact for both in-place account refresh and OAuth return.
export function signedOutEntry(pathname: string, search: string, desktop: boolean, base = workbenchBase) {
  const route = readWorkbenchLocation(pathname, search);
  const needsAccount = !route || route.surface !== "home" || Boolean(route.assistantSettings);
  if (base === "/") return needsAccount && isWorkbenchPathname(pathname) ? "sign-in" : "home";
  return needsAccount || (desktop && pathname === "/") ? "redirect" : "home";
}

const paths: Record<WorkbenchSurface, string> = {
  home: "/", automations: "/automations",
  assets: "/drive", usage: "/usage", computers: "/computers", workspaces: "/workspaces",
  channels: "/channels", connectors: "/extensions",
};
export function workbenchPath(location: WorkbenchLocation): string {
  const base = paths[location.surface];
  if (location.surface === "connectors") {
    return location.extensionsTab === "skills" ? `${base}/skills` : base;
  }
  const query = new URLSearchParams();
  if (location.surface === "home" && location.assistantSettings) {
    if (isMemorySettingsAlias(location.assistantSettings)) {
      query.set("assistantSettings", "memory");
      if (location.memoryPath) query.set("memoryPath", location.memoryPath);
    } else {
      query.set("assistantSettings", resolveAssistantSettingsSection(location.assistantSettings));
    }
  }
  else if (location.surface === "computers" && location.computerId) {
    query.set("computer", location.computerId);
    if (location.agentKey) query.set("agent", location.agentKey);
  }
  else if (location.surface === "workspaces" && location.computerId) {
    query.set("computer", location.computerId);
    if (location.tab) query.set("tab", location.tab);
  }
  else if (location.surface === "automations" && location.automationId) query.set("automation", location.automationId);
  if (location.surface === "computers" && location.tab === "status") query.set("tab", "status");
  return query.size ? `${base}?${query}` : base;
}
/** The payment page that returned to this address, or null when this is not such a return. */
export function readPaymentReturn(pathname: string, search: string): PaymentReturn | null {
  return search && pathname === PAYMENT_RETURN_PATH ? parsePaymentReturn(search) : null;
}

export function readWorkbenchLocation(pathname: string, search: string): WorkbenchLocation | null {
  // Normalize legacy /workbench and /workbench/* paths to canonical root routes
  // so old bookmarks, backend links, and signed-out /workbench/ entry all resolve.
  const normalizedPathname = stripWorkbenchPrefix(pathname);
  const query = new URLSearchParams(search);
  const surface = normalizedPathname.startsWith("/drive/")
    ? "assets"
    : normalizedPathname === "/extensions" || normalizedPathname.startsWith("/extensions/")
      ? "connectors"
      : (Object.keys(paths) as WorkbenchSurface[]).find(surface => paths[surface] === normalizedPathname);
  if (!surface) return null;
  if (surface === "home") {
    const rawSection = query.get("assistantSettings");
    if (rawSection !== null) {
      const normalized = rawSection.trim().toLowerCase();
      if (normalized === "channels" || normalized === "im" || normalized === "platforms") {
        return { surface: "channels" };
      }
      if (isMemorySettingsAlias(rawSection)) {
        const memoryPath = query.get("memoryPath")?.trim() || "";
        return {
          surface: "home",
          assistantSettings: "memory",
          ...(memoryPath ? { memoryPath } : {}),
        };
      }
      return { surface: "home", assistantSettings: resolveAssistantSettingsSection(rawSection) };
    }
    return { surface: "home" };
  }
  const parsedTab = parseLocationTab(query.get("tab"));
  const status = parsedTab === "status" ? { tab: "status" as const } : {};
  if (surface === "computers") {
    const computerId = query.get("computer") || "";
    const agentKey = query.get("agent") || "";
    return {
      surface,
      ...(computerId ? { computerId } : {}),
      ...(computerId && agentKey ? { agentKey } : {}),
      ...status,
    };
  }
  if (surface === "workspaces") {
    const computerId = query.get("computer") || "";
    return {
      surface,
      ...(computerId ? { computerId } : {}),
      ...(computerId && parsedTab ? { tab: parsedTab } : {}),
    };
  }
  if (surface === "automations") return { surface, ...(query.get("automation")?.trim() ? { automationId: query.get("automation")!.trim() } : {}) };
  if (surface === "connectors") {
    const tabParam = query.get("tab")?.trim().toLowerCase();
    const isSkillsPath =
      normalizedPathname === "/extensions/skills" ||
      normalizedPathname.startsWith("/extensions/skills/");
    return isSkillsPath || tabParam === "skills"
      ? { surface, extensionsTab: "skills" }
      : { surface };
  }
  return { surface };
}

/** A marked link never falls back to another thread, even if the target is invalid. */
export function taskTranscriptTarget(pathname: string, search: string): string | null {
  const path = stripWorkbenchPrefix(pathname);
  if (path !== "/tasks" && path !== "/tasks/") return null;
  const params = new URLSearchParams(search);
  if (params.get("view") !== "transcript") return null;
  const ids = params.getAll("thread");
  const id = ids[0] ?? "";
  return ids.length === 1 && /^[a-zA-Z0-9_-]+$/.test(id) ? id : "";
}

export interface BootRouteTarget {
  readonly isWorkbench: boolean;
  readonly isHome: boolean;
  readonly surface: WorkbenchSurface | null;
  readonly isLegacyTasksDeepLink: boolean;
  readonly threadId: string;
}

/**
 * Single source of truth for classifying the initial URL during boot prefetch
 * and loading shell rendering. Matches `readWorkbenchLocation` and router
 * redirects (including `?assistantSettings=channels|im|platforms` -> channels).
 */
export function resolveBootTarget(pathname: string, search = ""): BootRouteTarget {
  const rawPath = pathname || "/";
  const normalizedPath = stripWorkbenchPrefix(rawPath);
  const isLegacyTasksDeepLink =
    normalizedPath === "/tasks" || normalizedPath === "/tasks/";
  if (taskTranscriptTarget(pathname, search) !== null || htmlPreviewPageTarget(pathname, search) !== null) {
    return { isWorkbench: false, isHome: false, surface: null, isLegacyTasksDeepLink: false, threadId: "" };
  }
  if (isLegacyTasksDeepLink) {
    const threadId = new URLSearchParams(search).get("thread")?.trim() || "";
    return {
      isWorkbench: true,
      isHome: true,
      surface: "home",
      isLegacyTasksDeepLink: true,
      threadId,
    };
  }
  if (normalizedPath === "/activity") {
    return {
      isWorkbench: true,
      isHome: true,
      surface: "home",
      isLegacyTasksDeepLink: false,
      threadId: "",
    };
  }
  const route = readWorkbenchLocation(normalizedPath, search);
  if (route) {
    return {
      isWorkbench: true,
      isHome: route.surface === "home",
      surface: route.surface,
      isLegacyTasksDeepLink: false,
      threadId: "",
    };
  }
  const isWorkbench = isWorkbenchPathname(rawPath);
  return {
    isWorkbench,
    isHome: false,
    surface: null,
    isLegacyTasksDeepLink: false,
    threadId: "",
  };
}

export interface SyncedWorkbenchLocationInput {
  readonly current: WorkbenchLocation;
  readonly focusedAgentKey: string;
  readonly computerId: string;
  /** The computer whose Workspace the Workspaces page shows. */
  readonly workspaceComputerId: string;
  readonly workspaceTab: WorkbenchLocationTab;
}

function parseFocusedAgentKey(key: string): { computerId: string; agentKey: string } | null {
  if (!key) return null;
  try {
    const parsed: unknown = JSON.parse(key);
    if (
      Array.isArray(parsed) &&
      typeof parsed[0] === "string" &&
      parsed[0] &&
      typeof parsed[1] === "string" &&
      parsed[1]
    ) {
      return { computerId: parsed[0], agentKey: parsed[1] };
    }
  } catch {
    // Ignore malformed focus keys.
  }
  return null;
}

/**
 * Derives the canonical WorkbenchLocation from live workbench/computer/workspace
 * store state. Agent and Computer detail drawers are mutually exclusive and
 * always serialize onto their canonical route so deep links,
 * hard reloads, and browser Back/Forward stay deterministic.
 */
export function resolveSyncedWorkbenchLocation(
  input: SyncedWorkbenchLocationInput,
): WorkbenchLocation {
  const { current } = input;
  if (current.surface === "computers" || current.surface === "workspaces") {
    const focusedAgent = parseFocusedAgentKey(input.focusedAgentKey);
    if (focusedAgent) {
      return {
        surface: "computers",
        computerId: focusedAgent.computerId,
        agentKey: focusedAgent.agentKey,
      };
    }
    const workspaceComputerId = input.workspaceComputerId || undefined;
    if (workspaceComputerId) {
      return {
        surface: "workspaces",
        computerId: workspaceComputerId,
        tab: input.workspaceTab,
      };
    }
    if (current.surface === "computers") {
      const computerId = input.computerId || undefined;
      return { ...current, computerId };
    }
    return { surface: "workspaces" };
  }
  return current;
}
