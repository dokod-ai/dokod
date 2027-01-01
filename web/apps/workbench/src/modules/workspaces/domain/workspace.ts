import type { Computer, ComputerPlatform, WorkspaceMetricsObservation } from '@dokod/sdk';
import { t } from "../../../i18n";
import { isLocalComputer } from "../../computer-directory/contract";

export type {
  Computer,
  ComputerKind,
  ComputerPage,
  ComputerPlatform,
  WorkspaceDisk,
  WorkspaceFileNode,
} from '@dokod/sdk';

function formatGigabytes(mib: number): string {
  const gigabytes = Math.round((mib / 1024) * 10) / 10;
  const text = Number.isInteger(gigabytes) ? String(gigabytes) : gigabytes.toFixed(1);
  return t("workspaces.capacity.gb", { value: text });
}

/** CPU, memory and disk specifications, supplemented by the latest observation. */
export function workspaceCapacityLabel(workspace: {
  cpuCount: number;
  memoryMib: number;
  diskMib: number;
}, observation?: WorkspaceMetricsObservation): string {
  const cpuCount = workspace.cpuCount || observation?.cpuCount || 0;
  const memoryMib = workspace.memoryMib || (observation?.memoryTotal ?? 0) / 1024 ** 2;
  const diskMib = workspace.diskMib || (observation?.diskTotal ?? 0) / 1024 ** 2;
  if (cpuCount <= 0 || memoryMib <= 0 || diskMib <= 0) {
    return "";
  }
  return t("workspaces.capacity.summary", {
    cpu: cpuCount,
    memory: formatGigabytes(memoryMib),
    disk: formatGigabytes(diskMib),
  });
}

export const linuxWorkspaceRoot = "/workspace";
export const macOSWorkspaceRoot = "/Users";

type WorkspaceLocation = Pick<Computer, "kind" | "platform"> & {
  readonly defaultCwd?: string;
};

/** Root for the Workspace filesystem (matches backend Record.Root()). */
export function workspaceRootFor(
  workspace: WorkspaceLocation | null | undefined,
): string {
  return isLocalComputer(workspace?.kind ?? "") ? macOSWorkspaceRoot : linuxWorkspaceRoot;
}

/** Default directory for the Workspace file browser and terminal. */
export function workspaceDefaultDirectory(
  workspace: WorkspaceLocation | null | undefined,
): string {
  if (isLocalComputer(workspace?.kind ?? "")) {
    const defaultCwd = workspace?.defaultCwd?.trim();
    if (defaultCwd && defaultCwd !== ".") {
      return defaultCwd.startsWith(`${macOSWorkspaceRoot}/`)
        ? defaultCwd
        : `${macOSWorkspaceRoot}/${defaultCwd.replace(/^\/+/, "")}`;
    }
    return macOSWorkspaceRoot;
  }
  return linuxWorkspaceRoot;
}

export function workspacePlatformLabel(
  platform: ComputerPlatform | "" | undefined,
): string {
  if (platform === "macos") return "macOS";
  if (platform === "linux") return "Linux";
  return "";
}

/**
 * The Workspace default directory, root, or a directory beneath the root for a
 * thread cwd. `.` and an empty value resolve to the Workspace's default
 * directory (/workspace on a Cloud Computer, the owner's directory on a local
 * Mac). A path that could
 * leave the Workspace root is refused rather than rewritten.
 */
export function workspaceDirectory(
  cwd: string,
  workspace?: WorkspaceLocation | null,
): string | null {
  const root = workspaceRootFor(workspace);
  const defaultDir = workspaceDefaultDirectory(workspace);
  if (cwd === "" || cwd === ".") return defaultDir;
  if (cwd === root) return root;
  const relative = cwd.startsWith(`${root}/`)
    ? cwd.slice(root.length + 1)
    : cwd;
  if (
    relative.startsWith("/") ||
    relative.includes("\\") ||
    relative.includes("\u0000") ||
    relative.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    return null;
  }
  return `${root}/${relative}`;
}

/** A running Workspace can accept a direct sandbox connection. */
export function workspaceIsRunning(status: string): boolean {
  return status === "ready";
}

/** Display sort priority: running → starting/waking → paused → offline → other. */
function workspaceCreatedAtMs(createdAt: string): number {
  if (!createdAt) return Number.MAX_SAFE_INTEGER;
  const parsed = Date.parse(createdAt);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

/** Stable creation-order sort (earliest created first, tie-broken by computer ID). */
export function sortComputersByCreatedAt<
  T extends Pick<Computer, "computerId" | "createdAt">,
>(computers: readonly T[]): T[] {
  return [...computers].sort((left, right) => {
    const diff =
      workspaceCreatedAtMs(left.createdAt) - workspaceCreatedAtMs(right.createdAt);
    return diff !== 0 ? diff : left.computerId.localeCompare(right.computerId);
  });
}

export function workspaceStatusLabel(status: string): string {
  switch (status) {
    case "unknown":
      return t("workspaces.status.unknown");
    case "ready":
      return t("workspaces.status.ready");
    case "paused":
      return t("workspaces.status.paused");
    case "pausing":
      return t("workspaces.status.pausing");
    // Only a Cloud Computer whose sandbox is not created yet is pending: it is still initializing.
    case "pending":
    case "creating":
      return t("workspaces.status.creating");
    case "starting":
      return t("workspaces.status.starting");
    case "waking":
      return t("workspaces.status.waking");
    case "failed":
      return t("workspaces.status.failed");
    case "lost":
      return t("workspaces.status.error");
    case "offline":
      return t("workspaces.status.offline");
    default:
      return status || t("workspaces.status.unknown");
  }
}

export type WorkspaceTab = "tasks" | "files" | "terminal" | "status" | "usage";

const localWorkspaceTabs = ["tasks", "status"] as const;
const cloudWorkspaceTabs = ["tasks", "status", "usage", "files", "terminal"] as const;

export function workspaceDetailTabs(kind: string): readonly [WorkspaceTab, ...WorkspaceTab[]] {
  return isLocalComputer(kind) ? localWorkspaceTabs : cloudWorkspaceTabs;
}

export interface WorkspaceTask {
  id: string;
  title: string;
  /** Thread lifecycle: open, closed. */
  status: string;
  /** Current Run state; empty before the first input. */
  runState: string;
  createdAt: string;
  agentKey?: string;
}

export interface WorkspaceTaskPage {
  items: WorkspaceTask[];
  nextCursor: string;
}

/** An open Thread says nothing about running work; the current Run does. */
export function workspaceTaskStatusLabel(
  task: Pick<WorkspaceTask, "status" | "runState">,
): string {
  if (task.status === "closed") {
    return t("workspaces.taskStatus.closed");
  }
  switch (task.runState) {
    case "":
      return t("workspaces.taskStatus.notStarted");
    case "pending":
      return t("workspaces.taskStatus.queued");
    case "running":
      return t("workspaces.taskStatus.running");
    case "cancel_requested":
      return t("workspaces.taskStatus.stopping");
    case "completed":
      return t("workspaces.taskStatus.completed");
    case "failed":
      return t("workspaces.taskStatus.failed");
    case "canceled":
      return t("workspaces.taskStatus.stopped");
    case "interrupted":
      return t("workspaces.taskStatus.interrupted");
    default:
      return t("workspaces.taskStatus.unknown");
  }
}

export function workspaceStatusTone(
  status: string,
): "success" | "warning" | "pending" | "destructive" | "muted" {
  switch (status) {
    case "ready":
      return "success";
    case "pending":
    case "creating":
    case "starting":
    case "waking":
      return "pending";
    case "failed":
    case "lost":
      return "destructive";
    case "paused":
    case "pausing":
    default:
      return "muted";
  }
}
