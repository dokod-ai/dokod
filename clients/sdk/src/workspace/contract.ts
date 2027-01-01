import type { Computer } from "../agent/computer.js";
import type {
  WorkspaceChanges,
  WorkspaceFileDiff,
  WorkspaceFileNode,
} from "./models.js";
import type { WorkspaceTerminalAccess } from "./terminal-contract.js";
import type {
  WorkspaceDisk,
  WorkspaceMetrics,
  WorkspaceUsagePage,
} from "./models.js";

/** The Workspace capability of a computer, addressed by its computer ID. Detail reads never ensure a runtime. */
export interface WorkspaceClient {
  /** How the Workspace's disk can be expanded, from the saved record. Never wakes or contacts the sandbox. */
  disk(id: string, signal: AbortSignal): Promise<WorkspaceDisk>;
  /**
   * Owner only. Grows the disk to diskMib in one restart. diskMib is the current size plus a whole number of
   * `disk().stepMib`, and no larger than `maxDiskMib`. The Workspace restarts, ending the work running in it; a
   * paused one is woken. A disk already at least that large succeeds unchanged when diskMib is on that step grid.
   * UNIMPLEMENTED when its disk cannot be expanded at all.
   */
  resizeDisk(id: string, diskMib: number, signal: AbortSignal): Promise<Computer>;
  /** Newest first. Pass an empty cursor to start from the latest usage. */
  usage(computerId: string, cursor: string, signal: AbortSignal): Promise<WorkspaceUsagePage>;
  /** Latest resource observation. Never wakes, renews or connects to the guest. */
  metrics(computerId: string, signal: AbortSignal): Promise<WorkspaceMetrics>;
  /**
   * One page of a running Workspace's directory, from the caller's view.
   * Never starts, renews or marks the Workspace active; a stopped Workspace
   * fails with WORKSPACE_NOT_RUNNING. `nextOffset` is 0 when finished.
   */
  files(
    computerId: string,
    path: string,
    offset: number,
    signal: AbortSignal,
  ): Promise<{ entries: WorkspaceFileNode[]; nextOffset: number }>;
  /**
   * Uncommitted git changes beneath an absolute directory of a running
   * Workspace. Never starts, renews or marks it active. Fails with
   * WORKSPACE_NOT_RUNNING, or NOT_REPOSITORY when the directory is not in a
   * repository (which is not the same as no changes).
   */
  changes(
    computerId: string,
    path: string,
    signal: AbortSignal,
  ): Promise<WorkspaceChanges>;
  /** One changed file's unified diff beneath `path`, under the same rule. */
  diff(
    computerId: string,
    path: string,
    file: string,
    signal: AbortSignal,
  ): Promise<WorkspaceFileDiff>;
  /** The user's explicit start: wakes the Workspace and prepares the caller's view. */
  prepareFiles(computerId: string, signal: AbortSignal): Promise<void>;
  /**
   * The user's explicit terminal connection. The server makes sure the
   * Workspace runs, waking it if needed, then grants one terminal stream.
   */
  openTerminal(
    computerId: string,
    signal: AbortSignal,
  ): Promise<WorkspaceTerminalAccess>;
}
