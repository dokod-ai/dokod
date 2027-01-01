import { DokodClientError } from "../transport/errors.js";
import type { DokodTransport } from "../transport/client.js";
import { computerRecord, workspaceMetrics } from "../agent/computer.js";
import type {
  WorkspaceChange,
  WorkspaceChangeKind,
  WorkspaceChanges,
  WorkspaceDisk,
  WorkspaceFileDiff,
  WorkspaceFileKind,
  WorkspaceFileNode,
  WorkspaceUsageEntry,
} from "./models.js";
import type { WorkspaceTerminalAccess } from "./terminal-contract.js";
import type { WorkspaceClient } from "./contract.js";

const workspaceFileKinds: readonly WorkspaceFileKind[] = [
  "file",
  "directory",
  "symlink",
  "special",
];

const workspaceChangeKinds: readonly WorkspaceChangeKind[] = [
  "modified",
  "added",
  "deleted",
  "renamed",
  "untracked",
  "conflicted",
];

function invalidChanges(): DokodClientError {
  return new DokodClientError("Invalid Workspace changes", 200, "INVALID_RESPONSE");
}

function changes(value: unknown): WorkspaceChanges {
  const wire = value as { root?: unknown; entries?: unknown; truncated?: unknown } | null;
  if (!wire || typeof wire.root !== "string" || !wire.root) throw invalidChanges();
  const entries: WorkspaceChange[] = [];
  for (const raw of Array.isArray(wire.entries) ? wire.entries : []) {
    const entry = raw as { path?: unknown; previousPath?: unknown; change?: unknown };
    const change = workspaceChangeKinds.find((kind) => kind === entry?.change);
    if (typeof entry?.path !== "string" || !entry.path || !change) throw invalidChanges();
    entries.push({
      path: entry.path,
      previousPath: typeof entry.previousPath === "string" ? entry.previousPath : "",
      change,
    });
  }
  return { root: wire.root, entries, truncated: wire.truncated === true };
}

function fileDiff(value: unknown, file: string): WorkspaceFileDiff {
  const wire = value as { file?: unknown; diff?: unknown; truncated?: unknown } | null;
  if (!wire || wire.file !== file) throw invalidChanges();
  return {
    file,
    diff: typeof wire.diff === "string" ? wire.diff : "",
    truncated: wire.truncated === true,
  };
}

function recordedSize(value: number | undefined): number {
  return Number.isInteger(value) && value !== undefined && value > 0
    ? value
    : 0;
}

interface WorkspaceDiskWire {
  diskMib?: number;
  resizable?: boolean;
  stepMib?: number;
  maxDiskMib?: number;
  nextDiskMib?: number;
  plan?: string;
  requiredPlan?: string;
  requiredMaxDiskMib?: number;
  planLimit?: string;
  accountUsedMib?: number;
  accountTotalMib?: number;
}

const mibPerGib = 1024;

function disk(value: WorkspaceDiskWire | null | undefined): WorkspaceDisk {
  const resizable = value?.resizable === true;
  const maxDiskMib = resizable ? recordedSize(value?.maxDiskMib) : 0;
  const nextDiskMib = resizable ? recordedSize(value?.nextDiskMib) : 0;
  const plan = typeof value?.plan === "string" ? value.plan : "";
  const requiredPlan = typeof value?.requiredPlan === "string" ? value.requiredPlan : "";
  const requiredMaxDiskMib = requiredPlan ? recordedSize(value?.requiredMaxDiskMib) : 0;
  const accountTotalMib = recordedSize(value?.accountTotalMib);
  const kind = value?.planLimit === "disk_total" ? "disk_total" : "disk";
  return {
    diskMib: recordedSize(value?.diskMib),
    resizable,
    stepMib: resizable ? recordedSize(value?.stepMib) : 0,
    maxDiskMib,
    nextDiskMib,
    planLimit:
      plan && maxDiskMib > 0 && nextDiskMib === 0
        ? {
            kind,
            plan,
            limit: Math.floor((kind === "disk_total" ? accountTotalMib : maxDiskMib) / mibPerGib),
            requiredPlan: requiredMaxDiskMib > 0 ? requiredPlan : "",
            requiredLimit: Math.floor(requiredMaxDiskMib / mibPerGib),
          }
        : null,
    accountUsedMib: accountTotalMib > 0 ? recordedSize(value?.accountUsedMib) : 0,
    accountTotalMib,
  };
}

export function createWorkspaceClient(
  transport: DokodTransport<"workspace">,
): WorkspaceClient {
  const { api } = transport;
  return {
    disk: async (id, signal) =>
      disk(await api.getWorkspaceDisk<WorkspaceDiskWire>(signal, { path: { computerId: id } })),
    resizeDisk: async (id, diskMib, signal) =>
      computerRecord(await api.resizeWorkspaceDisk(signal, { path: { computerId: id }, body: { diskMib } })),
    usage: async (id, cursor, signal) => {
      const page = await api.listWorkspaceUsage(signal, { path: { computerId: id }, query: { cursor } });
      const invalid = () => new DokodClientError("Invalid Workspace usage", 200, "INVALID_RESPONSE");
      const observedAt = Date.parse(page?.observedAt ?? "");
      if (!Number.isFinite(observedAt)) throw invalid();
      const entries = (page.entries ?? []).map((row): WorkspaceUsageEntry => {
        const { target, action } = row;
        const createdAt = Date.parse(row.createdAt ?? "");
        const inUseUntil = row.inUseUntil ? Date.parse(row.inUseUntil) : 0;
        if (!Number.isFinite(createdAt) || !Number.isFinite(inUseUntil) || !action ||
            (target !== "in_use" && target !== "renewed" && target !== "standby" && target !== "sleeping")) {
          throw invalid();
        }
        return { target, action, createdAt, inUseUntil };
      });
      return { entries, observedAt, nextCursor: page.nextCursor ?? "" };
    },
    metrics: async (computerId, signal) =>
      workspaceMetrics(
        await api.getWorkspaceMetrics(signal, { path: { computerId } }),
        computerId,
      ),
    files: async (computerId, path, offset, signal) => {
      const page = await api.getWorkspaceFileMetadata<{
        entries?: { name?: string; path?: string; type?: string }[];
        nextOffset?: number;
      }>(signal, { path: { computerId }, query: { path, offset, limit: 200 } });
      const entries = (page.entries ?? []).flatMap((entry) => {
        const name = entry.name?.trim();
        const entryPath = entry.path?.trim();
        const kind = workspaceFileKinds.find((value) => value === entry.type);
        if (!name || !entryPath || !kind) return [];
        const node: WorkspaceFileNode = { name, path: entryPath, kind };
        return [node];
      });
      const next = page.nextOffset ?? 0;
      return {
        entries,
        nextOffset: Number.isInteger(next) && next > offset ? next : 0,
      };
    },
    changes: async (computerId, path, signal) =>
      changes(
        await api.listWorkspaceFileChanges(signal, { path: { computerId }, query: { path } }),
      ),
    diff: async (computerId, path, file, signal) =>
      fileDiff(
        await api.getWorkspaceFileDiff(signal, { path: { computerId }, query: { path, file } }),
        file,
      ),
    prepareFiles: async (computerId, signal) => {
      await api.prepareWorkspaceDirectoryView(signal, { path: { computerId }, body: {} });
    },
    openTerminal: async (computerId, signal) => {
      const access = await api.openWorkspaceTerminal<{
        url?: string;
        token?: string;
        expiresAt?: string;
      }>(signal, { path: { computerId }, body: {} });
      const { url, token } = access;
      if (!token || !url || !/^wss?:\/\//.test(url)) {
        throw new DokodClientError(
          "Invalid terminal access",
          200,
          "INVALID_RESPONSE",
        );
      }
      const opened: WorkspaceTerminalAccess = {
        url,
        token,
        expiresAt: access.expiresAt ?? "",
      };
      return opened;
    },
  };
}
