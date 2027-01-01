import type { WorkspaceUsagePage } from "@dokod/sdk";
import type {
  WorkspaceDisk,
  WorkspaceFileNode,
  Computer,
  WorkspaceTaskPage,
} from "../domain/workspace";
import type { WindowMinutes } from "../contract";
import type { WorkspaceTerminalAccess } from "./terminalTransport";
import type { WorkspaceMetrics } from "../domain/metrics";

/**
 * The Workspace capability addressed by computer ID. Detail reads never
 * ensure a runtime. Every request ends: a reply that does not arrive in time
 * fails with REQUEST_TIMEOUT (uncertain for changes).
 */
export interface WorkspacePort {
  /** Disk expansion terms from dokod metadata; never wakes or probes the sandbox. */
  disk(id: string, signal: AbortSignal): Promise<WorkspaceDisk>;
  /**
   * The owner's explicit disk growth to `diskMib` in one restart. `diskMib`
   * is the current size plus a whole number of steps, up to the maximum. The
   * Workspace restarts, waking it if paused; a size already reached on that
   * grid succeeds unchanged.
   */
  resizeDisk(id: string, diskMib: number, signal: AbortSignal): Promise<Computer>;
  usage(id: string, cursor: string, signal: AbortSignal): Promise<WorkspaceUsagePage>;
  /**
   * Machine minutes this Cloud Computer used in the account's current
   * allowance window, from the account's usage record; 0 minutes when it used none,
   * null while the account is not held to its allowance.
   * Never wakes or contacts the sandbox.
   */
  windowMinutes(computerId: string, signal: AbortSignal): Promise<WindowMinutes | null>;
  /** Whether the account's Cloud Computer time refuses work now. Never wakes or contacts the sandbox. */
  timeUsedUp(signal: AbortSignal): Promise<boolean>;
  /** Latest resource observation. Never wakes, renews or connects to the guest. */
  metrics(computerId: string, signal: AbortSignal): Promise<WorkspaceMetrics>;
  /** Cursor-paginated Threads recorded for this Workspace. */
  tasks(
    computerId: string,
    signal: AbortSignal,
    options?: { readonly cursor?: string; readonly limit?: number },
  ): Promise<WorkspaceTaskPage>;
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
  /** The user's explicit start: wakes the Workspace and prepares the caller's view. */
  prepareFiles(computerId: string, signal: AbortSignal): Promise<void>;
  /**
   * The user's explicit terminal connection. The server makes sure the
   * Workspace runs, waking it if needed, then grants one terminal stream.
   */
  openTerminal(computerId: string, signal: AbortSignal): Promise<WorkspaceTerminalAccess>;
}
