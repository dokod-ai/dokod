import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";

export const MEMORY_USER_PROFILE_PATH = "user/profile.md";
export const MEMORY_USER_GENERAL_PATH = "user/general.md";
export const MEMORY_USER_DENOISE_PATH = "user/denoise.md";
export const MEMORY_USER_FILES = [
  MEMORY_USER_PROFILE_PATH,
  MEMORY_USER_GENERAL_PATH,
  MEMORY_USER_DENOISE_PATH,
] as const;

export interface MemoryFileEntry {
  path: string;
  sha256: string;
  size: number;
}

export interface MemoryFileList {
  revision: number;
  files: MemoryFileEntry[];
  updatedAt: string;
}

export interface MemoryFile {
  path: string;
  content: string;
  size: number;
  /** The file's current version; write it back as `expectedSha256`. */
  sha256: string;
}

export interface MemoryFilesReply {
  revision: number;
  files: MemoryFile[];
  updatedAt: string;
  /** Present when requested with `{ includeManifest: true }`. */
  manifestFiles?: MemoryFileEntry[];
}

/**
 * Each file is written only if its current version is `expectedSha256`
 * (`""` for a file that must not exist yet). If any file changed meanwhile,
 * nothing is written and the call fails with `MEMORY_VERSION_CONFLICT`.
 */
export interface WriteMemoryFilesInput {
  files: Array<{ path: string; content: string; expectedSha256: string }>;
}

export interface DeleteMemoryFileInput {
  path: string;
  expectedSha256: string;
  /** Also remove the file from the retained memory history. */
  purgeHistory?: boolean;
}

export interface MemoryRevisionReply {
  revision: number;
  changedPaths: string[];
  updatedAt: string;
  /** New versions of the written files; deleted files are absent. */
  files: MemoryFileEntry[];
}

export interface RevertMemoryRevisionInput {
  revision: number;
  paths?: string[];
}

export type MemoryEditScope = "personal" | "project" | "denoise";

export type MemoryEditJobStatus = "running" | "completed" | "no_change" | "failed" | "timeout";

export interface StartMemoryEditInput {
  scope: MemoryEditScope;
  projectKey?: string;
  instruction: string;
}

export interface MemoryEditJob {
  id: string;
  scope: MemoryEditScope;
  projectKey: string;
  status: MemoryEditJobStatus;
  errorCode: string;
  errorMessage: string;
  resultRevision: number;
  changedPaths: string[];
  createdAt: string;
  finishedAt: string;
}

/**
 * Memory file-tree operations backed by dokod storage. None of these endpoints
 * ever wake, create, resume, or renew a sandbox.
 */
export function createMemoryClient({ api }: DokodTransport<"memory">) {
  return {
    async listFiles(
      query: { prefix?: string } | undefined,
      signal: AbortSignal,
    ): Promise<MemoryFileList> {
      return parseFileList(
        await api.listMemoryFiles(signal, {
          query: query?.prefix ? { prefix: query.prefix } : undefined,
        }),
      );
    },

    async readFiles(
      paths: string[],
      signal: AbortSignal,
      options?: { readonly includeManifest?: boolean },
    ): Promise<MemoryFilesReply> {
      const includeManifest = options?.includeManifest === true;
      return parseFilesReply(
        await api.readMemoryFiles(signal, {
          query: {
            paths,
            ...(includeManifest ? { includeManifest: true } : {}),
          },
        }),
        includeManifest,
      );
    },

    async writeFiles(
      input: WriteMemoryFilesInput,
      signal: AbortSignal,
    ): Promise<MemoryRevisionReply> {
      return parseRevisionReply(
        await api.writeMemoryFiles(signal, {
          body: {
            files: input.files.map((f) => ({
              path: f.path,
              content: f.content,
              expectedSha256: f.expectedSha256,
            })),
          },
        }),
      );
    },

    async deleteFile(
      input: DeleteMemoryFileInput,
      signal: AbortSignal,
    ): Promise<MemoryRevisionReply> {
      return parseRevisionReply(
        await api.deleteMemoryFile(signal, {
          query: {
            path: input.path,
            expectedSha256: input.expectedSha256,
            ...(input.purgeHistory ? { purgeHistory: true } : {}),
          },
        }),
      );
    },

    async revertRevision(
      input: RevertMemoryRevisionInput,
      signal: AbortSignal,
    ): Promise<MemoryRevisionReply> {
      return parseRevisionReply(
        await api.revertMemoryRevision(signal, {
          path: { revision: String(input.revision) },
          body: input.paths?.length ? { paths: input.paths } : {},
        }),
      );
    },

    async startEdit(input: StartMemoryEditInput, signal: AbortSignal): Promise<MemoryEditJob> {
      return parseEditJob(
        await api.startMemoryEdit(signal, {
          body: {
            scope: memoryEditScopeToProto(input.scope),
            ...(input.projectKey ? { projectKey: input.projectKey } : {}),
            instruction: input.instruction,
          },
        }),
      );
    },

    async getEdit(id: string, signal: AbortSignal): Promise<MemoryEditJob> {
      return parseEditJob(
        await api.getMemoryEdit(signal, {
          path: { id },
        }),
      );
    },

    async listActiveEdits(signal: AbortSignal): Promise<MemoryEditJob[]> {
      const res = object(await api.listActiveMemoryEdits(signal));
      return arrayOrEmpty(res.jobs).map(parseEditJob);
    },
  };
}

export type MemoryClient = ReturnType<typeof createMemoryClient>;

function invalid(): never {
  throw new DokodClientError("Invalid memory response", 200, "INVALID_RESPONSE", true);
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : invalid();
}

function arrayOrEmpty(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : invalid();
}

function reqString(value: unknown): string {
  return typeof value === "string" ? value : invalid();
}

function optString(value: unknown): string {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : invalid();
}

function optInteger(value: unknown): number {
  if (value === undefined || value === null || value === "") return 0;
  const parsed =
    typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value) ? Number(value) : value;
  return typeof parsed === "number" && Number.isSafeInteger(parsed) && parsed >= 0
    ? parsed
    : invalid();
}

function parseFileEntry(value: unknown): MemoryFileEntry {
  const v = object(value);
  return {
    path: reqString(v.path),
    sha256: reqString(v.sha256),
    size: optInteger(v.size),
  };
}

function parseFileList(value: unknown): MemoryFileList {
  const v = object(value);
  return {
    revision: optInteger(v.revision),
    files: arrayOrEmpty(v.files).map(parseFileEntry),
    updatedAt: optString(v.updatedAt),
  };
}

function parseFile(value: unknown): MemoryFile {
  const v = object(value);
  const content = optString(v.content);
  return {
    path: reqString(v.path),
    content,
    size: v.size === undefined ? content.length : optInteger(v.size),
    sha256: reqString(v.sha256),
  };
}

function parseFilesReply(value: unknown, includeManifest = false): MemoryFilesReply {
  const v = object(value);
  return {
    revision: optInteger(v.revision),
    files: arrayOrEmpty(v.files).map(parseFile),
    updatedAt: optString(v.updatedAt),
    ...(includeManifest ? { manifestFiles: arrayOrEmpty(v.manifestFiles).map(parseFileEntry) } : {}),
  };
}

function parseRevisionReply(value: unknown): MemoryRevisionReply {
  const v = object(value);
  return {
    revision: optInteger(v.revision),
    changedPaths: arrayOrEmpty(v.changedPaths).map(reqString),
    updatedAt: optString(v.updatedAt),
    files: arrayOrEmpty(v.files).map(parseFileEntry),
  };
}

function memoryEditScopeToProto(scope: MemoryEditScope) {
  switch (scope) {
    case "personal":
      return "MEMORY_EDIT_SCOPE_PERSONAL" as const;
    case "project":
      return "MEMORY_EDIT_SCOPE_PROJECT" as const;
    case "denoise":
      return "MEMORY_EDIT_SCOPE_DENOISE" as const;
  }
}

export function parseMemoryEditScope(value: unknown): MemoryEditScope | null {
  switch (value) {
    case "MEMORY_EDIT_SCOPE_PERSONAL":
    case "personal":
      return "personal";
    case "MEMORY_EDIT_SCOPE_PROJECT":
    case "project":
      return "project";
    case "MEMORY_EDIT_SCOPE_DENOISE":
    case "denoise":
      return "denoise";
    default:
      return null;
  }
}

function parseEditJobStatus(value: unknown): MemoryEditJobStatus {
  if (
    value === "running" ||
    value === "completed" ||
    value === "no_change" ||
    value === "failed" ||
    value === "timeout"
  ) {
    return value;
  }
  return invalid();
}

function parseEditJob(value: unknown): MemoryEditJob {
  const v = object(value);
  const scope = parseMemoryEditScope(v.scope);
  if (!scope) invalid();
  return {
    id: reqString(v.id),
    scope,
    projectKey: optString(v.projectKey),
    status: parseEditJobStatus(v.status),
    errorCode: optString(v.errorCode),
    errorMessage: optString(v.errorMessage),
    resultRevision: optInteger(v.resultRevision),
    changedPaths: arrayOrEmpty(v.changedPaths).map(reqString),
    createdAt: optString(v.createdAt),
    finishedAt: optString(v.finishedAt),
  };
}
