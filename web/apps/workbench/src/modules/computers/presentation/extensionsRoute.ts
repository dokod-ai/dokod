import { stripWorkbenchPrefix } from "../../../shared/workbenchBase.ts";
export type ExtensionsTab = "connectors" | "skills";
export type ConnectorSegment = "discover" | "connected" | "custom-mcp";

export interface ExtensionsRoute {
  readonly tab: ExtensionsTab;
  /** Active connector segment from the URL, or `null` when viewing Skills. */
  readonly segment: ConnectorSegment | null;
}

export interface ExtensionsRouteState {
  readonly tab: ExtensionsTab;
  readonly segment: ConnectorSegment;
}

export function readExtensionsRoute(
  pathname: string,
  search: string,
): ExtensionsRoute | null {
  const normalizedPathname = stripWorkbenchPrefix(pathname);
  if (
    normalizedPathname !== "/extensions" &&
    !normalizedPathname.startsWith("/extensions/")
  ) {
    return null;
  }
  const query = new URLSearchParams(search);
  if (
    normalizedPathname === "/extensions/skills" ||
    normalizedPathname.startsWith("/extensions/skills/") ||
    query.get("tab")?.trim().toLowerCase() === "skills"
  ) {
    return { tab: "skills", segment: null };
  }
  const view = query.get("view");
  const segment: ConnectorSegment =
    view === "connected" || view === "custom-mcp" ? view : "discover";
  return { tab: "connectors", segment };
}

export function resolveExtensionsRouteState(
  route: ExtensionsRoute | null,
  preserved: ExtensionsRouteState,
): ExtensionsRouteState {
  if (!route) {
    return preserved;
  }
  const nextTab = route.tab;
  const nextSegment = route.segment ?? preserved.segment;
  if (preserved.tab === nextTab && preserved.segment === nextSegment) {
    return preserved;
  }
  return {
    tab: nextTab,
    segment: nextSegment,
  };
}

export function buildExtensionsPath(
  tab: ExtensionsTab,
  segment: ConnectorSegment = "discover",
): string {
  if (tab === "skills") {
    return "/extensions/skills";
  }
  return segment === "discover"
    ? "/extensions/connectors"
    : `/extensions/connectors?view=${segment}`;
}
