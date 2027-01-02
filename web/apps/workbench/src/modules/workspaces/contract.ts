import type { WorkspaceUsageEntry } from "@dokod/sdk";
import { createDecorator } from "@dokod/infra/di";
import type { LiveTelemetryEntry } from "./domain/liveTelemetry";
import type { ResourceAssessment, WorkspaceMetrics } from "./domain/metrics";
import type { CompanionSidebarContent } from "../companion-sidebar/contract";
import type { WorkspacePort } from "./ports/workspacePort";
import type { PlanRefusal } from "../../shared/planUpgrade";
import type { WorkspaceTelemetryHistory } from "./domain/telemetrySparkline";
import type {
  WorkspaceDisk,
  WorkspaceFileNode,
  WorkspaceTab,
  WorkspaceTask,
} from "./domain/workspace";

export type {
  ComputerPlatform,
  Computer,
  WorkspaceTab
} from "./domain/workspace";
export type { DiskPressureLevel, WorkspaceMetrics } from "./domain/metrics";
export { canExpandDisk } from "./domain/disk";
export {
  classifyDiskPressure,
  effectiveDiskAvailBytes,
  formatBytes,
  isDiskPressureRecovered,
  selectFreshestAvailableMetrics,
} from "./domain/metrics";
export {
  workspaceCapacityLabel,
  workspaceDefaultDirectory,
  workspaceDirectory,
  workspaceIsRunning,
  workspacePlatformLabel,
  workspaceRootFor,
  workspaceStatusLabel
} from "./domain/workspace";

export interface WorkspaceSlice<T> {
  phase: "idle" | "loading" | "ready" | "error";
  error: string;
  refreshing: boolean;
  items: T;
}

/** What a Cloud Computer used of the account's current window. */
export interface WindowMinutes {
  readonly minutes: number;
  /** Its size (like `4C8G`) and the machine minutes one minute of it counts; null while it used none or its size is unknown. */
  readonly rate: { readonly spec: string; readonly weight: number } | null;
}

export interface WorkspaceDetail {
  computerId: string;
  usage: WorkspaceSlice<WorkspaceUsageEntry[]> & {
    cursor: string;
    observedAt: number;
    olderError: string;
    /** Machine minutes used in the account's current window; null while unknown. */
    windowMinutes: WindowMinutes | null;
  };
  tasks: WorkspaceSlice<WorkspaceTask[]> & { cursor: string; olderError: string };
  metrics: WorkspaceSlice<WorkspaceMetrics | null> & { assessment: ResourceAssessment };
}

export interface WorkspaceActivity {
  /** The disk expansion this page is confirming. */
  diskResize: WorkspaceDiskResizeState;
}

/** The owner's disk expansion being confirmed; computerId is empty when none is open. */
export interface WorkspaceDiskResizeState {
  computerId: string;
  /** Expansion terms read when it opened; null while loading or after a failed read. */
  terms: WorkspaceDisk | null;
  loading: boolean;
  /** Target in MiB while expanding, otherwise zero. */
  pendingMib: number;
  /** The size last asked for, so a refused expansion comes back with it chosen; zero before. */
  askedMib: number;
  /** Why reading the terms failed, or why the plan refused the expansion. */
  error: string;
}

/** Top-level entries of a running Workspace, read without starting it. */
export interface WorkspaceFiles {
  computerId: string;
  /** Absolute directory this view is reading. Empty until one is shown. */
  path: string;
  /** stopped: the Workspace is not running; only the user's start reads it. */
  phase: "idle" | "loading" | "ready" | "stopped" | "error";
  error: string;
  /** The plan refused it, so the error offers the ways past that refusal. */
  refusal: PlanRefusal;
  entries: WorkspaceFileNode[];
  /**
   * This page's own start request for `computerId` is in flight. A persisted
   * starting/waking status is not this: it never blocks the user's start.
   */
  waking: boolean;
}

/**
 * One terminal, opened only by the user's connect action. It stays open
 * while other tabs are shown and ends with the shell or the connection.
 */
export interface WorkspaceTerminal {
  computerId: string;
  /** Absolute directory of the open shell. Empty until the user connects. */
  directory: string;
  /** error covers a failed connect and a connection lost afterwards. */
  phase: "idle" | "connecting" | "open" | "exited" | "error";
  error: string;
  /** The plan refused it, so the error offers the ways past that refusal. */
  refusal: PlanRefusal;
  /** Exit status of the last shell. */
  exitCode: number | null;
  /** The connect in flight also wakes the Workspace. */
  waking: boolean;
}

/** Receives terminal output. `reset` clears the screen before a new shell starts. */
export interface WorkspaceTerminalSink {
  write(bytes: Uint8Array): void;
  reset(): void;
}

/** Most recent confirmed disk expansion recorded for a Workspace in this session. */
export interface WorkspaceDiskResizeRecord {
  readonly resizedAt: number;
  readonly oldDiskMib: number;
  readonly newDiskMib: number;
}

/** One place showing a computer: the computer and tab it is on, and what was read for them. */
export interface ComputerViewSnapshot {
  /** Empty until a Workspace is chosen; the detail column then shows the first one. */
  readonly view: { computerId: string; tab: WorkspaceTab };
  /** Observations for the Workspace currently shown. Reads never start it. */
  readonly detail: WorkspaceDetail;
  readonly files: WorkspaceFiles;
}

/** The Workspace page for the computers in the computer directory. */
export interface WorkspaceSnapshot extends ComputerViewSnapshot {
  readonly activity: WorkspaceActivity;
  /** Read-only resource observations keyed by Workspace id for card display. */
  readonly cardMetrics: Record<string, WorkspaceMetrics | undefined>;
  readonly cardMetricsRefreshing: Record<string, true | undefined>;
  /** In-memory ring-buffered telemetry history keyed by Workspace id for card sparklines. */
  readonly cardMetricsHistory: Record<string, WorkspaceTelemetryHistory | undefined>;
  /** Confirmed disk expansions keyed by Workspace id observed in this session. */
  readonly diskResizes: Record<string, WorkspaceDiskResizeRecord | undefined>;
  readonly terminal: WorkspaceTerminal;
}

export interface IComputerView {
  readonly store: ComputerViewSnapshot;
  /** Shows this Workspace in the detail column. */
  select(id: string): void;
  /** Loads the current tab. Opening a tab never starts the Workspace. */
  inspect(computerId: string): void;
  loadOlderUsage(): void;
  loadOlderTasks(): void;
  /** Switches the detail tab. Showing a tab never starts the Workspace. */
  showTab(tab: WorkspaceTab, directory?: string): void;
  /**
   * Shows one directory. `directory` is a thread cwd or an absolute path
   * inside the Workspace root (/workspace on a Cloud Computer, /Users on a
   * local Mac); omitted means the Workspace's default directory. Never starts it.
   */
  showFiles(id: string, directory?: string): void;
  /** The user's start for the file view: wakes the Workspace and prepares the caller's view. */
  wakeFiles(id: string, directory?: string): Promise<void>;
  /** Reads the file view again. Never starts the Workspace. */
  refreshFiles(): void;
}

/** The Computers & Agents page's own view, and what every view of a computer shares. */
export interface IWorkspaceCatalog extends IComputerView {
  readonly _serviceBrand: undefined;
  readonly store: WorkspaceSnapshot;
  /** The computer shown beside the assistant chat. Independent of the page's own selection. */
  readonly chatView: IComputerView;
  /** One page of a running computer's directory, apart from the file views. Never starts it. */
  readDirectory: WorkspacePort["files"];
  /** The user's start for browsing folders: wakes the computer and prepares the caller's view. */
  wakeDirectory(id: string): Promise<void>;
  /** Refreshes one card's resource observations without starting the Workspace. */
  refreshCardMetrics(computerId: string): Promise<"updated" | "unchanged" | "failed" | undefined>;
  /**
   * The user's connect, wake or reconnect action for the terminal. The server
   * makes sure the Workspace runs, then grants one terminal. `directory` is
   * where the shell starts; omitted means the Workspace's default directory.
   * Showing a tab never calls it. A previous terminal is closed first.
   */
  connectTerminal(id: string, directory?: string): Promise<void>;
  /**
   * Replays the current terminal's output, then streams new output until the
   * returned function is called. Subscribing never opens a terminal.
   */
  subscribeTerminal(sink: WorkspaceTerminalSink): () => void;
  /** Input for the open terminal. Dropped otherwise. */
  writeTerminal(bytes: Uint8Array): void;
  /** The view's size. Applied to the open terminal and used for the next one. */
  resizeTerminal(cols: number, rows: number): void;
  /**
   * Opens the disk expansion of a Workspace whose disk is resizable and reads
   * its terms (current, next and largest size). The read never wakes it.
   */
  openDiskResize(id: string): void;
  /** Closes the disk expansion unless it is running. */
  closeDiskResize(): void;
  /**
   * The owner's confirmed expansion of the open Workspace's disk to diskMib
   * in one restart. diskMib is a step-aligned size above the current capacity
   * and no larger than the terms' maximum. The Workspace restarts (waking it
   * if paused), ending the work running in it. Confirmation closes the dialog.
   * The card shows progress and a toast reports the outcome.
   */
  resizeDisk(diskMib: number): Promise<boolean>;
}

export const IWorkspaceCatalog = createDecorator<IWorkspaceCatalog>(
  "workspace-catalog",
);

/** One computer shown in the companion sidebar beside the assistant chat. */
export const COMPUTER_SIDEBAR_KIND = "computer" as const;

export interface ComputerSidebarPayload {
  readonly computerId: string;
  /** The tab it is on, so going Back to it returns there. */
  readonly tab: WorkspaceTab;
  /** Opening the computer again reads it again. */
  readonly openedAt: number;
}

/** Opens a computer on its Status tab. */
export function createComputerSidebarContent(
  computerId: string,
): CompanionSidebarContent<typeof COMPUTER_SIDEBAR_KIND, ComputerSidebarPayload> {
  return { kind: COMPUTER_SIDEBAR_KIND, key: computerId, payload: { computerId, tab: "status", openedAt: Date.now() } };
}

export type LiveWallLayout = "matrix" | "grouped" | "detail";

export interface LiveThreadTileSnapshot {
  phase: "loading" | "ready" | "error";
  error: string;
  observed: boolean;
  entries: readonly LiveTelemetryEntry[];
  subagents: readonly string[];
  pulseRevision: number;
}

export interface LiveWorkspaceThreadsSnapshot {
  open: boolean;
  layout: LiveWallLayout;
  tick: number;
  observedCount: number;
  tiles: Record<string, LiveThreadTileSnapshot | undefined>;
}

export interface IWorkspaceLiveThreads {
  readonly _serviceBrand: undefined;
  readonly store: LiveWorkspaceThreadsSnapshot;
  /** Activates read-only progress counts without waking any sandbox. */
  ensureCounts(): void;
  /** Opens the running-threads Live Wall and observes visible running Threads. */
  openWall(): void;
  /** Closes the Live Wall and releases all LiveDemand leases immediately. */
  closeWall(): void;
  setLayout(layout: LiveWallLayout): void;
  /** Reports viewport visibility for a tile so only on-screen tiles hold LiveDemand leases. */
  setTileVisible(threadId: string, visible: boolean): void;
  retry(): void;
}

export const IWorkspaceLiveThreads = createDecorator<IWorkspaceLiveThreads>(
  "workspace-live-threads",
);

export type { LiveTelemetryEntry, LiveTelemetryKind } from "./domain/liveTelemetry";
export type { WorkspaceTelemetryHistory } from "./domain/telemetrySparkline";
export {
  elapsedSecondsSince,
  formatCompactTokens,
  formatElapsedTimer,
  isThreadWorking,
  selectWorkingThreads,
  MAX_LIVE_OBSERVED_THREADS,
} from "./domain/liveTelemetry";
