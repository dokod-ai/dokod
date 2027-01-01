import { readPaths } from "@dokod/sdk/read-paths";
import type { TelemetryProperties } from "@dokod/telemetry";
import type { WorkbenchSurface } from "../../../../modules/agent/contract";
import type { PageStart } from "../../signals.ts";

/** A page a startup can open: a Workbench page, or a task's transcript in a page of its own. */
export type BootSurface = WorkbenchSurface | "task_transcript";

/** The read each page shows its first content from. */
const PAGE_READS: Record<BootSurface, string> = {
  home: readPaths.assistantHome,
  assets: readPaths.driveChildren,
  automations: readPaths.automations,
  channels: readPaths.assistant,
  computers: readPaths.computers,
  connectors: readPaths.accountConnectors,
  task_transcript: readPaths.conversation,
  usage: readPaths.accountTokenUsage,
  workspaces: readPaths.computers,
};

/**
 * What the browser itself recorded about this page load up to `until`, on the same clock as the
 * startup steps. A step that did not happen, or that this browser does not record, is left out.
 */
export function readPageTimings(
  { entryUrl, startedAt }: Pick<PageStart, "entryUrl" | "startedAt">,
  surface: BootSurface,
  /** When the Workbench shell mounted; undefined without a session. */
  shellAt: number | undefined,
  until: number,
): TelemetryProperties {
  const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  const resources = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
    .filter(({ responseEnd }) => responseEnd <= until);
  const entry = resources.find(({ name }) => name === entryUrl);
  const account = lastAnswered(resources, readPaths.account);
  const data = lastAnswered(resources, PAGE_READS[surface]);
  const { connection } = navigator as Navigator & { connection?: { effectiveType?: string } };
  return {
    request_ms: milliseconds(navigation?.requestStart),
    html_ms: milliseconds(navigation?.responseStart),
    navigation_type: navigation?.type,
    fcp_ms: milliseconds(performance.getEntriesByName("first-contentful-paint", "paint")[0]?.startTime),
    assets_ms: milliseconds(startAssetsLoadedAt(resources, entryUrl, startedAt)),
    js_cached: entry && entry.transferSize === 0,
    account_request_ms: milliseconds(account?.requestStart),
    account_response_ms: milliseconds(account?.responseEnd),
    page_assets_ms: milliseconds(pageAssetsLoadedAt(resources, surface, startedAt, shellAt ?? until)),
    data_request_ms: milliseconds(data?.requestStart),
    data_response_ms: milliseconds(data?.responseEnd),
    network_type: connection?.effectiveType,
  };
}

/** When the last script or stylesheet the entry waits for arrived; the HTML names all of them. */
function startAssetsLoadedAt(
  resources: readonly PerformanceResourceTiming[],
  entryUrl: string,
  startedAt: number,
): number {
  const links = document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"], link[rel="stylesheet"]');
  const urls = new Set([entryUrl, ...Array.from(links, (link) => link.href)]);
  // Links added later belong to pages loaded on demand.
  return lastEnd(resources.filter(({ name, responseEnd }) => urls.has(name) && responseEnd <= startedAt));
}

/**
 * When the last script or stylesheet of the shell and the opened page arrived. The build names the
 * page's own; until the shell mounts, whatever else the app loads is the shell's. Later files may be
 * for dialogs and other pages, which this page does not wait for.
 */
function pageAssetsLoadedAt(
  resources: readonly PerformanceResourceTiming[],
  surface: BootSurface,
  startedAt: number,
  shellAt: number,
): number {
  // The build names no files for a transcript, which has no shell either: all that loads until it shows is its own.
  const named = surface === "task_transcript" ? undefined : window.__dokodSurfaceAssets?.[surface];
  const { js = [], css = [] } = named ?? {};
  const page = new Set([...js, ...css]);
  return lastEnd(resources.filter(({ name, startTime, responseEnd }) => {
    const { pathname } = new URL(name);
    return startTime >= startedAt
      && name !== import.meta.url
      && (page.has(pathname) || (responseEnd <= shellAt && /\.(?:js|css)$/.test(pathname)));
  }));
}

/**
 * The latest read of `path` the server answered: an earlier one was retried, or was for another
 * conversation. A cancelled or failed request also has an end, but no response.
 */
function lastAnswered(
  resources: readonly PerformanceResourceTiming[],
  path: string,
): PerformanceResourceTiming | undefined {
  const pattern = new RegExp(`^${path.replace(/\{\w+\}/g, "[^/]+")}$`);
  return resources.findLast(({ name, responseStart }) => responseStart > 0 && pattern.test(new URL(name).pathname));
}

function lastEnd(resources: readonly PerformanceResourceTiming[]): number {
  return Math.max(0, ...resources.map(({ responseEnd }) => responseEnd));
}

/** The browser writes 0 for a time it does not have. */
function milliseconds(value: number | undefined): number | undefined {
  return value ? Math.round(value) : undefined;
}
