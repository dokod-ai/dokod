import type { IpcMainInvokeEvent, WebContents } from "electron";
import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { isAbsolute, normalize } from "node:path";

import { getFromDokod, type DokodClientOptions, type DokodSession } from "../browser/dokod-client.ts";

/** A file the page saw a reply deliver. Every field is a claim until the Server confirms it. */
export interface RunFileRequest {
  readonly threadId: string;
  readonly messageId: string;
  readonly path: string;
}

export type RunFileFailure =
  | "INVALID_ARGUMENT"
  /** That reply did not deliver that file from this Mac. */
  | "PERMISSION_DENIED"
  | "NOT_FOUND"
  | "RESOURCE_EXHAUSTED"
  /** The Server or the disk could not answer now. */
  | "UNAVAILABLE";

/** Failures carry no path and no system error text. */
export type RunFileReply<T> =
  | { readonly code: "OK"; readonly data: T }
  | { readonly code: RunFileFailure };

export interface RunFilesDeps extends Pick<DokodClientOptions, "getSession" | "fetch"> {
  /** The ID the signed-in account registered this Mac under. */
  readonly computerId: () => Promise<string | undefined>;
}

/** What one reply delivered, and the computer its files are on. */
interface Delivery {
  readonly computerId: string;
  readonly paths: ReadonlySet<string>;
  readonly completedAtMs: number;
}

/** One reply carries the whole file, and Chromium refuses an IPC message over 128 MiB. */
export const runFileMaxBytes = 100 * 1024 * 1024;

const maxDeliveries = 256;
const maxPathLength = 4096;
/** How far the clocks of the Server and this Mac may be apart. */
const clockSkewMs = 60_000;
/** Darwin: opening fails when any component of the path is a symbolic link. Node has no name for it. */
const O_NOFOLLOW_ANY = 0x20000000;
const openFlags = constants.O_RDONLY | constants.O_NONBLOCK |
  (process.platform === "darwin" ? O_NOFOLLOW_ANY : constants.O_NOFOLLOW);

class RunFileError extends Error {
  readonly code: RunFileFailure;
  constructor(code: RunFileFailure) {
    super(code);
    this.code = code;
  }
}

function runFileRequest(raw: unknown): RunFileRequest {
  const { threadId, messageId, path } = (raw ?? {}) as Record<string, unknown>;
  const id = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,128}$/.test(value);
  if (!id(threadId) || !id(messageId) || typeof path !== "string" || path.length > maxPathLength ||
      path.includes("\0") || !isAbsolute(path) || normalize(path) !== path)
    throw new RunFileError("INVALID_ARGUMENT");
  return { threadId, messageId, path };
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
const records = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(record) : [];

/** Reads what the reply delivered out of the Server's own record of it. */
function deliveryOf(data: unknown, threadId: string, messageId: string): Delivery | undefined {
  const snapshot = record(data);
  const thread = record(snapshot.thread);
  // Guests write in the owner's guest conversations; the Server uploads nothing from the restricted ones either.
  if (thread.id !== threadId || !thread.origin || thread.origin === "guest") return undefined;
  const message = records(snapshot.messages).find(({ id }) => id === messageId);
  if (!message || message.threadId !== threadId || message.role !== "assistant" ||
      message.status !== "completed" || message.child) return undefined;
  const run = records(snapshot.runs).map(result => record(result.run)).find(({ id }) => id === message.runId);
  const paths = record(record(record(message.agentItem).item).assistantText).workspaceFiles;
  const completedAtMs = Number(message.updatedAtUnixMs);
  if (!run || run.threadId !== threadId || typeof run.workspaceComputerId !== "string" || !run.workspaceComputerId ||
      !Array.isArray(paths) || !(completedAtMs > 0)) return undefined;
  return {
    computerId: run.workspaceComputerId,
    paths: new Set(paths.filter(path => typeof path === "string")),
    completedAtMs,
  };
}

/** Files a reply delivered from this Mac, read straight from its disk. */
export function createRunFiles(deps: RunFilesDeps) {
  /** Kept so a file already confirmed stays readable while offline. A completed reply never changes. */
  const deliveries = new Map<string, Promise<Delivery>>();

  async function fetchDelivery(login: DokodSession, threadId: string, messageId: string): Promise<Delivery> {
    const reply = await getFromDokod(
      { getSession: async () => login, fetch: deps.fetch },
      `/v1/threads/${encodeURIComponent(threadId)}/conversation/messages/${encodeURIComponent(messageId)}/context?page_size=1`,
    );
    if (!reply.ok) throw new RunFileError(reply.answered ? "PERMISSION_DENIED" : "UNAVAILABLE");
    const delivery = deliveryOf(reply.data, threadId, messageId);
    if (!delivery) throw new RunFileError("PERMISSION_DENIED");
    return delivery;
  }

  function delivered(login: DokodSession, threadId: string, messageId: string): Promise<Delivery> {
    const key = [login.dokodOrigin, login.sessionId, threadId, messageId].join("\n");
    const known = deliveries.get(key);
    if (known) return known;
    const pending = fetchDelivery(login, threadId, messageId);
    deliveries.set(key, pending);
    pending.catch(() => { if (deliveries.get(key) === pending) deliveries.delete(key); });
    if (deliveries.size > maxDeliveries) deliveries.delete(deliveries.keys().next().value!);
    return pending;
  }

  async function authorize({ threadId, messageId, path }: RunFileRequest) {
    const login = await deps.getSession();
    if (!login) throw new RunFileError("PERMISSION_DENIED");
    const { computerId, paths, completedAtMs } = await delivered(login, threadId, messageId);
    if (!paths.has(path)) throw new RunFileError("PERMISSION_DENIED");
    const stillHere = async () => {
      const registered = await deps.computerId();
      // Last, so that nothing is waited for between seeing the login and answering.
      const current = await deps.getSession();
      if (current?.sessionId !== login.sessionId || !registered || computerId !== registered)
        throw new RunFileError("PERMISSION_DENIED");
    };
    // Asked after the Server answered: the account may have changed in between.
    await stillHere();
    return { completedAtMs, stillHere };
  }

  async function withFile<T>(raw: unknown, use: (file: FileHandle, size: number, modifiedAtMs: number) => Promise<T>): Promise<RunFileReply<T>> {
    let file: FileHandle | undefined;
    try {
      const request = runFileRequest(raw);
      const { completedAtMs, stillHere } = await authorize(request);
      file = await openDelivered(request.path);
      const info = await file.stat();
      if (!info.isFile()) throw new RunFileError("NOT_FOUND");
      // Written after the reply was done: the path now holds something the reply did not deliver.
      if (info.mtimeMs > completedAtMs + clockSkewMs) throw new RunFileError("NOT_FOUND");
      if (info.size > runFileMaxBytes) throw new RunFileError("RESOURCE_EXHAUSTED");
      const data = await use(file, info.size, info.mtimeMs);
      await file.close();
      // Last, with nothing left to wait for: whoever signed out while the file was read or closed gets nothing.
      await stillHere();
      return { code: "OK", data };
    } catch (error) {
      return { code: error instanceof RunFileError ? error.code : "UNAVAILABLE" };
    } finally {
      // Closing it again does nothing.
      await file?.close().catch(() => {});
    }
  }

  return {
    stat: (request: unknown) => withFile(request, async (_file, size) => ({ size })),
    read: (request: unknown) => withFile(request, async (file, size, modifiedAtMs) => {
      const bytes = new Uint8Array(size);
      for (let filled = 0; filled < size;) {
        const { bytesRead } = await file.read(bytes, filled, size - filled, filled);
        // Rewritten while being read; half a file is worse than waiting for the upload.
        if (bytesRead === 0) throw new RunFileError("UNAVAILABLE");
        filled += bytesRead;
      }
      return { bytes, modifiedAtMs };
    }),
  };
}

async function openDelivered(path: string): Promise<FileHandle> {
  // macOS ships these three as links into /private.
  const target = process.platform === "darwin" ? path.replace(/^\/(?=(?:tmp|var|etc)\/)/, "/private/") : path;
  try {
    return await open(target, openFlags);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    throw new RunFileError(code === "EMFILE" || code === "ENFILE" || code === "EIO" ? "UNAVAILABLE" : "NOT_FOUND");
  }
}

export function attachRunFiles(
  contents: WebContents,
  fromWorkbench: (event: Pick<IpcMainInvokeEvent, "senderFrame">) => boolean,
  deps: RunFilesDeps,
): void {
  const files = createRunFiles(deps);
  const refused = { code: "PERMISSION_DENIED" } as const;
  // Lets the page leave files of other computers alone; what it may read is decided above.
  contents.ipc.handle("run-files:computer-id", event => fromWorkbench(event) ? deps.computerId() : undefined);
  contents.ipc.handle("run-files:stat", (event, request: unknown) => fromWorkbench(event) ? files.stat(request) : refused);
  contents.ipc.handle("run-files:read", (event, request: unknown) => fromWorkbench(event) ? files.read(request) : refused);
}
