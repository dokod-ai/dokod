import type { Computer, ComputerPage, DeleteComputerOptions, RemovedComputer, WorkspaceMetrics, WorkRegion } from "@dokod/sdk";
import { createDecorator } from "@dokod/infra/di";
import { isCloudComputer, type ComputerRecord } from "./domain/computer";
import type { PlanRefusal } from "../../shared/planUpgrade";
import type { ComputerChangeHints } from "./ports/computerChangeHints";
import type { CloudComputerSize } from "./ports/computerDirectoryPort";

export type { ComputerRecord } from "./domain/computer";
export type { ComputerChangeHints } from "./ports/computerChangeHints";
export type { CloudComputerSize } from "./ports/computerDirectoryPort";
export {
  acceptedComputerName,
  computerDirectoryGroups,
  computerLabel,
  computerName,
  computerTitle,
  computerUnavailable,
  type ComputerUnavailable,
  isCloudComputer,
  isLocalComputer,
  mostRecentComputer,
  nextComputerName,
} from "./domain/computer";
export { computerShortNames } from "./domain/computerShortNames";
export {
  computerChoice,
  deletionDaysLeft,
  deletionShown,
  retentionBanner,
  retentionNotices,
  type ComputerChoice,
  type RetentionBanner,
} from "./domain/retention";

export type ReadonlyState<T> = T extends readonly (infer Value)[]
  ? readonly ReadonlyState<Value>[]
  : T extends object
    ? { readonly [Key in keyof T]: ReadonlyState<T[Key]> }
    : T;

export type LocalConnectionPathKind = "direct" | "relay";

export interface LocalConnectionPath {
  direct: number;
  relay: number;
  last?: LocalConnectionPathKind;
}

export interface LocalMacState {
  name: string;
  computerId: string;
  progress: number | null;
  phase: "checking" | "initializing" | "started" | "standby" | "failed" | "readFailed";
  disk: "unknown" | "granted" | "denied" | "opening";
  connectionPath?: LocalConnectionPath;
}

export interface LocalMacController {
  readonly store: Readonly<LocalMacState>;
  watch(): () => void;
  retry(): Promise<void>;
  openDiskSettings(): Promise<void>;
  refreshConnectionPath(): Promise<void>;
}

export interface ComputerDirectoryState {
  localMac?: LocalMacState;
  directory: {
    /** loading until the first read or cached snapshot; failed when the first read failed. */
    phase: "loading" | "ready" | "failed";
    /** True once `computers` reflects a server read rather than only the cached snapshot. */
    synced: boolean;
    /** A read is in flight; the previous directory stays visible. */
    refreshing: boolean;
    /** Last read failure. Cleared by the next successful read. */
    error: string;
    /** Computers whose latest targeted refresh failed; retained status may be stale. */
    staleIds?: Record<string, true>;
    /**
     * Computers whose latest targeted read answered (a record, or NOT_FOUND) since the last
     * full list read: their entry, or its absence, is current even while `error` reports a
     * failed list read.
     */
    answeredIds?: Record<string, true>;
    /** Both kinds in creation order; each ID also addresses its Workspace. */
    computers: ComputerRecord[];
    /** Cloud Computers their scheduled deletion removed lately, latest first; from the server only, never cached. */
    removed: RemovedComputer[];
    pendingSuspension?: ComputerPage["pendingSuspension"];
  };
  /** Card metrics from the last full list read; per-computer reads carry none. */
  listed: {
    /** Bumped by every applied full list read. */
    revision: number;
    metrics: Record<string, WorkspaceMetrics | undefined>;
  };
  activity: {
    creating: boolean;
    /** Why the last create, or the start it began, failed. */
    createError: string;
    /** What the plan refused the last create for when upgrading or topping up lifts it; "" otherwise. */
    createRefusal: PlanRefusal;
    /** The last create was refused by the plan, a limit no higher plan lifts included. */
    createPlanRefused: boolean;
    /** The last create hit the computer count or a plan limit, so its error warns instead of reporting a fault. */
    createLimitReached: boolean;
    deletingId: string;
    deleteError: string;
    /** The choice of which computers the plan keeps is being saved. */
    keeping: boolean;
    /** Why the last such choice failed. */
    keepError: string;
    /** Computer whose last rename failed. Empty after a later success. */
    renameTargetId: string;
    renameError: string;
  };
}

/**
 * The account's one computer directory. Every page that lists, picks or names
 * a computer reads it; every create, rename and delete goes through it.
 * Reads are dokod metadata only and never wake a computer.
 */
export interface IComputerDirectory {
  readonly localMac?: LocalMacController;
  readonly _serviceBrand: undefined;
  readonly store: ReadonlyState<ComputerDirectoryState>;
  /** Joins the read in flight, or reads when nothing has been read yet or the last read failed. */
  load(): Promise<void>;
  /**
   * Reads the whole directory again; a call during a read queues one more read after it.
   * When a `background` read fails, the listed computers turn stale, as after a failed
   * `refreshComputer`, and no directory error is reported.
   */
  refresh(options?: { background?: boolean }): Promise<void>;
  /** Reads one record again. A computer that no longer exists leaves the directory. */
  refreshComputer(id: string, signal?: AbortSignal): Promise<ComputerRecord | null>;
  find(id: string): ComputerRecord | undefined;
  /** Takes the record a Workspace change returned (disk resize), keeping a name renamed meanwhile. */
  accept(record: Computer): void;
  /** Clears a previous rename failure before the rename dialog opens. */
  prepareRename(): void;
  /** Saves a display name. False when the name is rejected or the save fails. */
  rename(id: string, name: string): Promise<boolean>;
  /**
   * Records a new Cloud Computer of size (the default size when omitted) in workRegion (that of the most
   * recently used one, else the default region, when omitted). Null when it was not confirmed;
   * `activity.createError` says why.
   */
  createCloud(name: string, size?: CloudComputerSize, workRegion?: WorkRegion): Promise<ComputerRecord | null>;
  /** Forgets a create refusal another surface has already shown, so it is shown once. */
  dismissCreateError(): void;
  /**
   * Waits for a Cloud Computer that is starting: the record once it is no longer
   * starting; null when its start failed, it was deleted or the start deadline
   * passed (which also sets `activity.createError`). Hints bring every change;
   * nothing polls.
   */
  started(id: string): Promise<ComputerRecord | null>;
  /** Clears a previous failure before the choice of kept computers opens. */
  prepareKeep(): void;
  /**
   * Keeps exactly these Cloud Computers on the plan and suspends the others. True once saved;
   * otherwise `activity.keepError` says why.
   */
  keep(ids: readonly string[]): Promise<boolean>;
  /** Clears a previous delete failure before confirmation opens. */
  prepareRemove(): void;
  /** Deletes a computer of either kind. True once it left the directory. */
  remove(id: string, options?: DeleteComputerOptions): Promise<boolean>;
  /** Applies `dokod.computer.changed` hints until the returned function is called. */
  follow(hints: ComputerChangeHints): () => void;
}

export const IComputerDirectory = createDecorator<IComputerDirectory>("dokod-computer-directory");

/**
 * Whether the directory's entry for a computer, or its absence, comes from a current read:
 * a successful full list read the computer's own later read did not fail, or that computer's
 * own latest read answering after a failed list read.
 */
export function computerEntryCurrent(
  directory: ReadonlyState<ComputerDirectoryState["directory"]>,
  computerId: string,
): boolean {
  if (!computerId) return false;
  if (directory.answeredIds?.[computerId]) return true;
  return directory.synced && !directory.error && !directory.staleIds?.[computerId];
}

/** Cloud Computers only, for cloud-specific operations. */
export function cloudComputers(state: ReadonlyState<ComputerDirectoryState>): readonly ComputerRecord[] {
  return state.directory.computers.filter((computer) => isCloudComputer(computer.kind));
}
