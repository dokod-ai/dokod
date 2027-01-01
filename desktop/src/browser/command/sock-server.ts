import { chmod, lstat, mkdir, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { dirname, join } from "node:path";

import { ownerHomeDir } from "../download/artifacts.ts";

export const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export interface RpcErrorPayload {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly uncertain: boolean;
  readonly details?: Record<string, unknown>;
}

export type RpcResponseEnvelope =
  | {
      readonly ok: true;
      readonly space_id: string;
      readonly tab_id?: string;
      readonly data: unknown;
    }
  | {
      readonly ok: false;
      readonly error: RpcErrorPayload;
    };

export type RpcHandler = (
  body: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<RpcResponseEnvelope>;

export function defaultBrowserSockPath(homeDir = ownerHomeDir()): string {
  return join(homeDir, "Library", "Application Support", "ai.dokod.mac", "browser.sock");
}

/**
 * Probes `sockPath` before unlinking: only removes a stale socket when `dial`
 * fails with `ECONNREFUSED`, preventing an incoming instance from deleting an
 * active instance's socket.
 */
async function probeAndCleanStaleSocket(sockPath: string): Promise<void> {
  const existing = await lstat(sockPath).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (!existing) return;

  if (existing.isSymbolicLink() || !existing.isSocket()) {
    await rm(sockPath, { force: true });
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const socket = connect(sockPath);
    let settled = false;
    const timer = setTimeout(() => {
      finish(resolve);
    }, 1_500);
    timer.unref?.();
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn();
    };
    socket.once("connect", () => {
      finish(() => reject(new Error(`browser.sock is already active at ${sockPath}`)));
    });
    socket.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ECONNREFUSED" || err.code === "ENOENT") {
        finish(resolve);
      } else {
        finish(() => reject(err));
      }
    });
  });

  await rm(sockPath, { force: true });
}

export class BrowserSockServer {
  readonly sockPath: string;
  private readonly handler: RpcHandler;
  private server: Server | null = null;
  private listening = false;
  private closed = false;

  constructor(handler: RpcHandler, sockPath = defaultBrowserSockPath()) {
    this.handler = handler;
    this.sockPath = sockPath;
  }

  async start(): Promise<void> {
    await mkdir(dirname(this.sockPath), { recursive: true, mode: 0o700 });
    await chmod(dirname(this.sockPath), 0o700).catch(() => {});
    await probeAndCleanStaleSocket(this.sockPath);

    const srv = createServer((req, res) => {
      void this.handleHttp(req, res);
    });
    this.server = srv;

    await new Promise<void>((resolve, reject) => {
      const onErr = (err: Error) => reject(err);
      srv.once("error", onErr);
      srv.listen(this.sockPath, () => {
        srv.removeListener("error", onErr);
        this.listening = true;
        resolve();
      });
    });

    await chmod(this.sockPath, 0o600);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const wasListening = this.listening;
    this.listening = false;
    const srv = this.server;
    this.server = null;
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    if (wasListening) {
      await rm(this.sockPath, { force: true }).catch(() => {});
    }
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== "POST" || req.url !== "/v1/rpc") {
      res.statusCode = req.method !== "POST" ? 405 : 404;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: false, error: { code: "INVALID_ARGUMENT", message: "Only POST /v1/rpc is supported", retryable: false, uncertain: false } }));
      return;
    }

    const controller = new AbortController();
    const onDisconnect = () => {
      if (!res.writableFinished) controller.abort();
    };
    req.on("aborted", onDisconnect);
    res.on("close", onDisconnect);

    try {
      const contentLength = Number(req.headers["content-length"]);
      if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
        this.sendTooLarge(req, res);
        return;
      }
      const raw = await readLimitedBody(req, MAX_REQUEST_BYTES);
      if (raw === null) {
        this.sendTooLarge(req, res);
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString("utf8"));
      } catch {
        this.sendJson200(res, {
          ok: false,
          error: { code: "INVALID_ARGUMENT", message: "Invalid JSON request body", retryable: false, uncertain: false },
        });
        return;
      }

      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        this.sendJson200(res, {
          ok: false,
          error: { code: "INVALID_ARGUMENT", message: "Request body must be a JSON object", retryable: false, uncertain: false },
        });
        return;
      }

      const envelope = await this.handler(parsed as Record<string, unknown>, controller.signal);
      if (controller.signal.aborted || res.writableEnded) return;
      this.sendJson200(res, envelope);
    } catch (error) {
      if (controller.signal.aborted || res.writableEnded) return;
      const message = error instanceof Error ? error.message : String(error);
      this.sendJson200(res, {
        ok: false,
        error: { code: "INTERNAL_ERROR", message, retryable: false, uncertain: false },
      });
    } finally {
      req.off("aborted", onDisconnect);
      res.off("close", onDisconnect);
    }
  }

  /**
   * Discards the rest of the body and keeps the connection open: closing it while
   * the client is still writing would fail the client with EPIPE before it reads
   * the 413. Node's request timeout bounds how long a client can keep writing.
   */
  private sendTooLarge(req: IncomingMessage, res: ServerResponse): void {
    req.resume();
    res.statusCode = 413;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({ ok: false, error: { code: "INVALID_ARGUMENT", message: "Request body exceeds 8 MiB limit", retryable: false, uncertain: false } }),
    );
  }

  private sendJson200(res: ServerResponse, envelope: RpcResponseEnvelope): void {
    let payload = JSON.stringify(envelope);
    if (Buffer.byteLength(payload, "utf8") > MAX_RESPONSE_BYTES) {
      payload = JSON.stringify({
        ok: false,
        error: {
          code: "RESPONSE_TOO_LARGE",
          message: "Response exceeds 4 MiB hard limit",
          retryable: false,
          uncertain: false,
        },
      });
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(payload);
  }
}

function readLimitedBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("aborted", onAborted);
      fn();
    };
    const onData = (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > limit) {
        chunks.length = 0;
        finish(() => resolve(null));
        return;
      }
      chunks.push(buf);
    };
    const onEnd = () => finish(() => resolve(Buffer.concat(chunks, total)));
    const onError = (err: Error) => finish(() => reject(err));
    const onAborted = () => finish(() => reject(new Error("Request aborted")));

    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onAborted);
  });
}
