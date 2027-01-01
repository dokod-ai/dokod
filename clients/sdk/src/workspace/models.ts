import type { PlanLimit } from "../transport/errors.js";
/** How a Workspace's disk can be expanded, in MiB. Step, max and next are zero when it cannot be expanded. */
export interface WorkspaceDisk {
  diskMib: number;
  resizable: boolean;
  /** Distance between legal sizes. One confirmation may grow by any whole number of steps up to maxDiskMib. */
  stepMib: number;
  /** The largest size the disk can reach. */
  maxDiskMib: number;
  /** Smallest larger size; zero once that would pass maxDiskMib. Larger aligned sizes up to maxDiskMib are also legal. */
  nextDiskMib: number;
  /**
   * The plan limit that leaves the owner no larger size (limits in GiB): this disk's cap (`kind` "disk") or the total
   * of all its Cloud Computers' disks ("disk_total"), with the cheapest tier allowing more (`requiredPlan` empty at
   * the top tier); null while a larger size is left or when no plan bounds the disk.
   */
  planLimit: PlanLimit | null;
  /** The owner's Cloud Computers' disks together, and the most its plan allows them; both zero without such a total. */
  accountUsedMib: number;
  accountTotalMib: number;
}
/** Entry types the Workspace file listing reports (the Workspace service files command). */
export type WorkspaceFileKind = "file" | "directory" | "symlink" | "special";
export interface WorkspaceFileNode {
  name: string;
  path: string;
  kind: WorkspaceFileKind;
}
/** How a path differs from HEAD (the Workspace service files command). */
export type WorkspaceChangeKind =
  | "modified"
  | "added"
  | "deleted"
  | "renamed"
  | "untracked"
  | "conflicted";
export interface WorkspaceChange {
  /** Absolute path inside the Workspace root (/workspace on a Cloud Computer, /Users on a local Mac). */
  path: string;
  /** Set for a renamed file; empty otherwise. */
  previousPath: string;
  change: WorkspaceChangeKind;
}
export interface WorkspaceChanges {
  /** The repository's top-level directory. */
  root: string;
  entries: WorkspaceChange[];
  /** More changes exist than were returned. */
  truncated: boolean;
}
export interface WorkspaceFileDiff {
  file: string;
  /** Unified diff text; empty when the file has no change. */
  diff: string;
  /** The diff was cut at a line boundary. */
  truncated: boolean;
}
export interface WorkspaceMetricsObservation {
  sampledAt: number;
  cpuCount: number;
  cpuUsedPct: number;
  memoryUsed: number;
  memoryTotal: number;
  memoryCache: number;
  diskUsed: number;
  diskTotal: number;
  /** Unprivileged available disk bytes when reported by the backend; undefined when unobserved. */
  diskAvail?: number;
}
export type WorkspaceMetrics =
  | { available: false; reason: string }
  | {
      available: true;
      observationOrigin: "live" | "snapshot";
      stale: boolean;
      observation: WorkspaceMetricsObservation;
    };
export interface WorkspaceUsageEntry {
  readonly createdAt: number;
  readonly action: string;
  readonly target: "in_use" | "standby" | "renewed" | "sleeping";
  /** Owner deadline in Unix milliseconds, or zero when none is set. */
  readonly inUseUntil: number;
}

export interface WorkspaceUsagePage {
  readonly entries: readonly WorkspaceUsageEntry[];
  readonly nextCursor: string;
  readonly observedAt: number;
}
