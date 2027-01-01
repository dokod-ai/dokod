import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";
import type { Schemas } from "../transport/http.generated.js";
import type { WorkspaceMetrics } from "../workspace/models.js";

/** `cloud` is a Cloud Computer; `local` is the owner's registered Mac. */
export type ComputerKind = "cloud" | "local";

/** Where a Cloud Computer is created, fixed for its life. */
export type WorkRegion = "us" | "eu" | "india";

/** Operating system platform of a computer. */
export type ComputerPlatform = "linux" | "macos";

/**
 * A Cloud Computer reports its sandbox state (`pending` … `failed`, `lost`); a local computer is `ready`
 * while its Mac is connected and `offline` otherwise. `ready` means online for both kinds.
 */
export type ComputerStatus =
  | "pending"
  | "creating"
  | "starting"
  | "waking"
  | "ready"
  | "pausing"
  | "paused"
  | "failed"
  | "lost"
  | "deleted"
  | "offline";

/** One of the owner's computers. Its ID also addresses its Workspace. */
export interface Computer {
  computerId: string;
  kind: ComputerKind;
  name: string;
  status: ComputerStatus;
  platform: ComputerPlatform | "";
  /** Operating system version and CPU architecture. Each is empty when unknown. */
  osVersion: string;
  cpuArch: string;
  /** Where a new Thread starts when no directory is chosen, relative to the Workspace root ("" is the root). */
  defaultCwd?: string;
  createdAt: string;
  failureCode: string;
  /** Allocation recorded at creation and after a disk resize. Zero means this computer has no stored shape. */
  cpuCount: number;
  memoryMib: number;
  diskMib: number;
  /** Its disk can be expanded (it may already be at the largest size); `workspace.disk()` has the terms. */
  diskResizable: boolean;
  /** Where its sandbox was created; empty for a local computer, before creation and on a backend without work regions. */
  workRegion: WorkRegion | "";
  /** Retained resource metrics included by `list()`. */
  readonly metrics?: WorkspaceMetrics;
  /** Cloud Computer only: its last report and the startup failure, if any. */
  lastSeen?: string;
  startupErrorCode?: string;
  startupErrorAt?: string;
  /** Cloud Computer only: the Agent service release it last reported. */
  agentServiceRelease?: string;
  /**
   * Cloud Computer only: its scheduled deletion, which removes its Workspace files too.
   * `plan_limit`: suspended past the plan's limits; it cannot start, and upgrading restores it.
   * `idle`: a Free computer asleep too long, shown from two days before; any use cancels it.
   */
  scheduledDeletion?: ScheduledDeletion;
}

export type ScheduledDeletionReason = "idle" | "plan_limit";

export interface ScheduledDeletion {
  reason: ScheduledDeletionReason;
  /** RFC 3339 time of the deletion. */
  deleteAt: string;
  /** `plan_limit` only: suspended for the number of computers alone, so `keep` can name it. */
  keepable?: boolean;
  /** `plan_limit` only: the cheapest plan that covers a computer past the current plan's disk or size limit. */
  requiredPlan?: string;
}

export interface ComputerPage {
  computers: Computer[];
  hasMore: boolean;
  /** First page without a query only: Cloud Computers a scheduled deletion removed in the last 30 days, latest first. */
  removed: RemovedComputer[];
  /** Projected from the current fleet during plan grace, before suspension. */
  pendingSuspension?: { computerIds: readonly string[]; suspendAt: string; earliestDeleteAt: string };
}

/** A Cloud Computer its scheduled deletion removed; one the owner deleted is never listed. */
export interface RemovedComputer {
  computerId: string;
  name: string;
  reason: ScheduledDeletionReason;
  /** RFC 3339 time of the deletion. */
  deletedAt: string;
}

export interface DeleteComputerOptions {
  /**
   * Set true to explicitly clear the account's RouterProfile when it targets
   * this Cloud Computer (conversations remain open).
   */
  readonly clearRouterProfile?: boolean;
}

export interface DeleteComputerResult {
  readonly routerDispositionApplied: "none" | "cleared";
}

/** dokod metadata reads never wake, renew or probe a computer. */
export interface ComputerClient {
  /** Both kinds. */
  list(offset: number, signal: AbortSignal, options?: { limit?: number; query?: string }): Promise<ComputerPage>;
  get(id: string, signal: AbortSignal): Promise<Computer>;
  /**
   * Creates a Cloud Computer of size (one of the account plans' computerSizes; the default size when
   * omitted) in workRegion (one of `workRegions`; the default region when omitted). A local computer is
   * registered by the Mac app.
   */
  create(name: string, signal: AbortSignal, size?: { cpuCount: number; memoryMib: number }, workRegion?: WorkRegion): Promise<Computer>;
  /** Regions `create` accepts, the default first. Empty means the deployment offers no choice. */
  workRegions(signal: AbortSignal): Promise<readonly WorkRegion[]>;
  /** Owner display name. Does not start, renew or inspect the computer. */
  rename(id: string, name: string, signal: AbortSignal): Promise<Computer>;
  /**
   * Chooses the Cloud Computers the plan keeps while it suspends others: exactly as many as it keeps. The ones left
   * out are suspended and deleted when the restored ones would have been. Starts none.
   */
  keep(ids: readonly string[], signal: AbortSignal): Promise<void>;
  /**
   * Deletes either kind. A Cloud Computer refuses if the account's RouterProfile
   * targets it unless clearRouterProfile is true; a local computer is unbound
   * from its Mac and ignores clearRouterProfile.
   */
  remove(id: string, signal: AbortSignal, options?: DeleteComputerOptions): Promise<DeleteComputerResult>;
}

function invalidComputer(): DokodClientError {
  return new DokodClientError("Invalid computer", 200, "INVALID_RESPONSE");
}

function recordedSize(value: number | undefined): number {
  return Number.isInteger(value) && value !== undefined && value > 0 ? value : 0;
}

export function computerRecord(value: Schemas["dokod.v1.Computer"] | null | undefined): Computer {
  const kind = value?.kind;
  if (!value?.computerId || (kind !== "cloud" && kind !== "local")) throw invalidComputer();
  return {
    computerId: value.computerId,
    kind,
    name: value.name?.trim() || "",
    status: (value.status ?? "") as ComputerStatus,
    platform: value.platform === "linux" || value.platform === "macos" ? value.platform : "",
    osVersion: value.osVersion ?? "",
    cpuArch: value.cpuArch ?? "",
    ...(value.defaultCwd ? { defaultCwd: value.defaultCwd } : {}),
    createdAt: value.createdAt ?? "",
    failureCode: value.failureCode ?? "",
    cpuCount: recordedSize(value.cpuCount),
    memoryMib: recordedSize(value.memoryMib),
    diskMib: recordedSize(value.diskMib),
    diskResizable: value.diskResizable === true,
    workRegion: isWorkRegion(value.workRegion) ? value.workRegion : "",
    ...(value.metrics == null ? {} : { metrics: workspaceMetrics(value.metrics, value.computerId) }),
    ...(value.lastSeen ? { lastSeen: value.lastSeen } : {}),
    ...(value.startupErrorCode ? { startupErrorCode: value.startupErrorCode } : {}),
    ...(value.startupErrorAt ? { startupErrorAt: value.startupErrorAt } : {}),
    ...(value.agentServiceRelease ? { agentServiceRelease: value.agentServiceRelease } : {}),
    ...scheduledDeletion(value.scheduledDeletion),
  };
}

function removedComputer(value: Schemas["dokod.v1.RemovedComputer"]): RemovedComputer[] {
  const { computerId, name = "", reason, deletedAt } = value;
  if (!computerId || !deletedAt || (reason !== "idle" && reason !== "plan_limit")) return [];
  return [{ computerId, name, reason, deletedAt }];
}

function scheduledDeletion(value: Schemas["dokod.v1.ComputerDeletion"] | null | undefined): { scheduledDeletion?: ScheduledDeletion } {
  const reason = value?.reason;
  if ((reason !== "idle" && reason !== "plan_limit") || !value?.deleteAt) return {};
  return {
    scheduledDeletion: {
      reason,
      deleteAt: value.deleteAt,
      ...(value.keepable === true ? { keepable: true } : {}),
      ...(value.requiredPlan ? { requiredPlan: value.requiredPlan } : {}),
    },
  };
}

export function workspaceMetrics(value: unknown, computerId: string): WorkspaceMetrics {
  const invalid = () =>
    new DokodClientError(
      "Invalid computer metrics",
      200,
      "INVALID_RESPONSE",
    );
  if (!value || typeof value !== "object") throw invalid();
  const wire = value as Record<string, unknown>;
  if (wire.computerId !== computerId || typeof wire.available !== "boolean")
    throw invalid();
  if (!wire.available) {
    if (
      typeof wire.unavailableReason !== "string" ||
      !wire.unavailableReason ||
      wire.observation != null
    )
      throw invalid();
    return { available: false, reason: wire.unavailableReason };
  }
  if (wire.observationOrigin !== "live" && wire.observationOrigin !== "snapshot") throw invalid();
  if (wire.stale !== undefined && typeof wire.stale !== "boolean")
    throw invalid();
  if (!wire.observation || typeof wire.observation !== "object")
    throw invalid();
  const sample = wire.observation as Record<string, unknown>;
  const integer = (key: string, minimum: number) => {
    const raw = sample[key];
    if (
      typeof raw !== "number" &&
      (typeof raw !== "string" || !/^\d+$/.test(raw))
    )
      throw invalid();
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed < minimum) throw invalid();
    return parsed;
  };
  const optionalInteger = (key: string, minimum: number) => {
    const raw = sample[key];
    if (raw === undefined || raw === null) return undefined;
    if (
      typeof raw !== "number" &&
      (typeof raw !== "string" || !/^\d+$/.test(raw))
    )
      throw invalid();
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed < minimum) throw invalid();
    return parsed;
  };
  const cpuUsedPct = sample.cpuUsedPct;
  if (
    typeof cpuUsedPct !== "number" ||
    !Number.isFinite(cpuUsedPct) ||
    cpuUsedPct < 0
  )
    throw invalid();
  const diskAvail = optionalInteger("diskAvailBytes", 0);
  const observation = {
    sampledAt: integer("sampledAtUnixMs", 1),
    cpuCount: integer("cpuCount", 1),
    cpuUsedPct,
    memoryUsed: integer("memUsedBytes", 0),
    memoryTotal: integer("memTotalBytes", 1),
    memoryCache: integer("memCacheBytes", 0),
    diskUsed: integer("diskUsedBytes", 0),
    diskTotal: integer("diskTotalBytes", 1),
    ...(diskAvail !== undefined ? { diskAvail } : {}),
  };
  if (
    observation.memoryUsed > observation.memoryTotal ||
    observation.diskUsed > observation.diskTotal ||
    (diskAvail !== undefined && diskAvail > observation.diskTotal)
  )
    throw invalid();
  return {
    available: true,
    observationOrigin: wire.observationOrigin,
    stale: wire.stale === true || wire.observationOrigin === "snapshot",
    observation,
  };
}

function isWorkRegion(value: unknown): value is WorkRegion {
  return value === "us" || value === "eu" || value === "india";
}

export function createComputerClient({ api }: DokodTransport<"computer">): ComputerClient {
  return {
    list: async (offset, signal, options) => {
      const page = await api.listComputers(signal, {
        query: { limit: options?.limit ?? 100, offset, query: options?.query || undefined },
      });
      const pending = page.pendingSuspension;
      const { computerIds, suspendAt, earliestDeleteAt } = pending ?? {};
      return {
        computers: (page.computers ?? []).map(computerRecord),
        hasMore: page.hasMore === true,
        removed: (page.removed ?? []).flatMap(removedComputer),
        ...(computerIds?.length && suspendAt && earliestDeleteAt && Date.parse(earliestDeleteAt) > Date.parse(suspendAt)
          ? { pendingSuspension: { computerIds, suspendAt, earliestDeleteAt } }
          : {}),
      };
    },
    get: async (id, signal) => {
      const value = computerRecord(await api.getComputer(signal, { path: { computerId: id } }));
      if (value.computerId !== id) throw invalidComputer();
      return value;
    },
    create: async (name, signal, size, workRegion) =>
      computerRecord(await api.createComputer(signal, {
        body: { name, ...(size ? { cpuCount: size.cpuCount, memoryMib: size.memoryMib } : {}), ...(workRegion ? { workRegion } : {}) },
      })),
    workRegions: async (signal) => {
      const offered = (await api.listWorkRegions(signal)).workRegions ?? [];
      if (!offered.every(isWorkRegion)) throw new DokodClientError("Invalid work regions", 200, "INVALID_RESPONSE");
      return offered;
    },
    rename: async (id, name, signal) =>
      computerRecord(await api.renameComputer(signal, { path: { computerId: id }, body: { name } })),
    keep: async (ids, signal) => {
      await api.keepComputers(signal, { body: { computerIds: [...ids] } });
    },
    remove: async (id, signal, options) => {
      const reply = await api.deleteComputer(signal, {
        path: { computerId: id },
        body: options?.clearRouterProfile ? { clearRouterProfile: true } : {},
      });
      const applied = reply?.routerDispositionApplied;
      return {
        routerDispositionApplied: applied === "cleared" ? "cleared" : "none",
      };
    },
  };
}
