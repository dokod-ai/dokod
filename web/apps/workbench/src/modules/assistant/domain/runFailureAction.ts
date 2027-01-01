import type { TranscriptRun } from "../../../shared/chat/conversation";
import type { Thread } from "@dokod/sdk";
import type { WorkspaceDiskResizeRecord, WorkspaceMetrics } from "../../workspaces/contract";
import { isDiskPressureRecovered } from "../../../shared/diskPressure.ts";

const MIB_BYTES = 1024 ** 2;
/** Matches `MIN_OBSERVED_TO_SPEC_RATIO` in workspaces/domain/metrics.ts. */
const MIN_OBSERVED_TO_SPEC_RATIO = 0.85;

export type ThreadRunRef = Pick<TranscriptRun, "id" | "threadId" | "order">;

export interface RunFailureActionOptions {
  /** ID of the chronologically latest Run in this Thread. */
  readonly latestRunId?: string;
  /** True when the Agent's computer no longer has a full disk. */
  readonly storageResolved?: boolean;
  /** True for Router conversations where setup/source failures should open Assistant primary settings. */
  readonly preferAssistantSettings?: boolean;
  /** True when this conversation's model picker can be opened. */
  readonly canPickModel?: boolean;
}

export interface StorageFailureResolutionInput {
  readonly run: Pick<TranscriptRun, "createdAt" | "totalElapsedMs">;
  /** The Agent's computer as the computer directory records it. */
  readonly computer?: { readonly diskMib: number } | null;
  readonly diskResize?: WorkspaceDiskResizeRecord | null;
  readonly metrics?: WorkspaceMetrics | null;
}

/**
 * Returns the ID of the chronologically latest Run for `threadId` (comparing
 * numeric `order` so out-of-order historyFocus upserts never supersede newer Runs).
 */
export function latestThreadRunId(
  runs: readonly { readonly run: ThreadRunRef }[],
  threadId?: string,
): string | undefined {
  let latestId: string | undefined;
  let latestOrder = -Infinity;
  for (const { run } of runs) {
    if (threadId && run.threadId && run.threadId !== threadId) continue;
    const order = Number(run.order);
    if (Number.isFinite(order)) {
      if (latestId === undefined || order >= latestOrder) {
        latestId = run.id;
        latestOrder = order;
      }
    } else if (latestId === undefined || latestOrder === -Infinity) {
      latestId = run.id;
    }
  }
  return latestId;
}

function hasHealthyFreeDisk(
  diskUsed: number,
  diskTotal: number,
  diskAvail?: number,
): boolean {
  if (!Number.isFinite(diskUsed) || !Number.isFinite(diskTotal) || diskTotal <= 0 || diskUsed < 0) {
    return false;
  }
  return isDiskPressureRecovered({ diskUsed, diskTotal, diskAvail });
}

function runTimingMs(run: Pick<TranscriptRun, "createdAt" | "totalElapsedMs">) {
  const createdAtMs = run.createdAt ? Date.parse(run.createdAt) : Number.NaN;
  const elapsedRaw = Number(run.totalElapsedMs ?? 0);
  const elapsedMs = Number.isFinite(elapsedRaw) && elapsedRaw > 0 ? elapsedRaw : 0;
  const endedAtMs = Number.isFinite(createdAtMs) ? createdAtMs + elapsedMs : Number.NaN;
  return { createdAtMs, endedAtMs };
}

/**
 * Returns true when already-loaded Workspace state proves the disk-full failure
 * on `run` has been resolved (either via an in-session disk expansion or
 * post-failure read-only metrics/capacity without waking paused sandboxes).
 */
export function isStorageFailureResolved(input: StorageFailureResolutionInput): boolean {
  const { run, computer, diskResize } = input;
  const { createdAtMs, endedAtMs } = runTimingMs(run);

  if (
    diskResize &&
    diskResize.newDiskMib > diskResize.oldDiskMib &&
    (!Number.isFinite(createdAtMs) || diskResize.resizedAt >= createdAtMs)
  ) {
    return true;
  }

  const metrics = input.metrics ?? null;
  if (metrics?.available) {
    const { diskUsed, diskTotal, diskAvail, sampledAt } = metrics.observation;
    const sampledAfterFailure =
      Number.isFinite(endedAtMs) &&
      Number.isFinite(sampledAt) &&
      sampledAt >= endedAtMs;
    const freshLiveWithoutRunTimestamp =
      !Number.isFinite(endedAtMs) &&
      metrics.observationOrigin === "live" &&
      !metrics.stale;
    if ((sampledAfterFailure || freshLiveWithoutRunTimestamp) && hasHealthyFreeDisk(diskUsed, diskTotal, diskAvail)) {
      return true;
    }

    const specDiskBytes =
      computer && Number.isFinite(computer.diskMib) && computer.diskMib > 0
        ? computer.diskMib * MIB_BYTES
        : 0;
    if (
      specDiskBytes > 0 &&
      Number.isFinite(diskTotal) &&
      diskTotal > 0 &&
      diskTotal < specDiskBytes * MIN_OBSERVED_TO_SPEC_RATIO &&
      hasHealthyFreeDisk(diskUsed, specDiskBytes)
    ) {
      return true;
    }
  }

  return false;
}

export function runFailureAction(
  run: Pick<TranscriptRun, "errorClass" | "agentKey" | "workspaceComputerId" | "agentComputerId"> & {
    readonly id?: string;
  },
  thread: Pick<Thread, "agentKey" | "workspaceComputerId" | "agentComputerId">,
  options?: RunFailureActionOptions,
) {
  const agentComputerId = run.agentComputerId || thread.agentComputerId;
  switch (run.errorClass) {
    case "FAILURE_CLASS_AUTHENTICATION":
      return { kind: "agent", computerId: agentComputerId, agentKey: run.agentKey || thread.agentKey } as const;
    case "FAILURE_CLASS_AGENT_SETUP_REQUIRED":
    case "FAILURE_CLASS_MODEL_SOURCE":
      return options?.preferAssistantSettings
        ? ({ kind: "assistantSettings" } as const)
        : ({ kind: "agent", computerId: agentComputerId, agentKey: run.agentKey || thread.agentKey } as const);
    // Another model, or the same one after its limit resets or its balance is topped up, gets the next message through.
    case "FAILURE_CLASS_USAGE_LIMIT":
    case "FAILURE_CLASS_BALANCE_INSUFFICIENT":
    case "FAILURE_CLASS_REGION_UNSUPPORTED":
      if (options?.latestRunId && run.id && run.id !== options.latestRunId) return null;
      return options?.preferAssistantSettings
        ? ({ kind: "assistantSettings" } as const)
        : ({ kind: "agent", computerId: agentComputerId, agentKey: run.agentKey || thread.agentKey } as const);
    // The Agent's own computer filled up, whichever Workspace the Run worked in.
    case "FAILURE_CLASS_COMPUTER_STORAGE_FULL":
      if (options?.storageResolved) return null;
      if (options?.latestRunId && run.id && run.id !== options.latestRunId) return null;
      return { kind: "storage", computerId: agentComputerId } as const;
    // The external Workspace computer filled up; direct recovery to that computer.
    case "FAILURE_CLASS_WORKSPACE_STORAGE_FULL": {
      if (options?.storageResolved) return null;
      if (options?.latestRunId && run.id && run.id !== options.latestRunId) return null;
      const workspaceComputerId = run.workspaceComputerId || thread.workspaceComputerId;
      if (!workspaceComputerId) return null;
      return { kind: "storage", computerId: workspaceComputerId } as const;
    }
    // The Agent's own computer could not be reached, whichever Workspace the Run worked in.
    case "FAILURE_CLASS_COMPUTER_UNAVAILABLE":
      if (options?.latestRunId && run.id && run.id !== options.latestRunId) return null;
      return { kind: "workspace", computerId: agentComputerId } as const;
    case "FAILURE_CLASS_WORKSPACE_UNAVAILABLE":
    // The offline Mac is the Workspace, also when the Agent runs on that Mac.
    case "FAILURE_CLASS_LOCAL_COMPUTER_OFFLINE":
      return { kind: "workspace", computerId: run.workspaceComputerId || thread.workspaceComputerId } as const;
    case "FAILURE_CLASS_MODEL_UNAVAILABLE":
      if (!options?.canPickModel || (options.latestRunId && run.id && run.id !== options.latestRunId)) return null;
      return { kind: "model" } as const;
    // Machine minutes are used up: a better plan, credits (paid plans) or the local computer gets the Run going.
    case "FAILURE_CLASS_COMPUTER_QUOTA":
      if (options?.latestRunId && run.id && run.id !== options.latestRunId) return null;
      return { kind: "quota" } as const;
    // The plan's running Cloud Computers limit refused the wake: a better plan lifts it.
    case "FAILURE_CLASS_PLAN_LIMIT":
      if (options?.latestRunId && run.id && run.id !== options.latestRunId) return null;
      return { kind: "plan" } as const;
    default:
      return null;
  }
}
