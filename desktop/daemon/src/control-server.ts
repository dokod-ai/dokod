import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { chmod, lstat, rm } from "node:fs/promises";
import { describe } from "./node-channel.js";
import { AuthError } from "@dokod/auth";
import { NodeError } from "./node-transport.js";
import type { Computer } from "./computer/computer.js";
import { ControlError, type ControlCode, type ControlReply, type Route, type Routes, type Handlers } from "./control-contract.js";
import type { DaemonLog } from "./log.js";

const bodyLimit = 64 * 1024;

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > bodyLimit) throw new ControlError("INVALID_ARGUMENT", "Request body too large");
    chunks.push(chunk as Buffer);
  }
  if (!size) return undefined;
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new ControlError("INVALID_ARGUMENT", "Request body is not JSON"); }
}

const send = (response: ServerResponse, reply: ControlReply<unknown>) => {
  response.writeHead(200, { connection: "close", "content-type": "application/json" });
  response.end(JSON.stringify(reply));
};

/**
 * DokodDaemon's local control interface: HTTP on an owner-private Unix socket
 * in its 0700 data directory. Writes queue in order; status never waits.
 */
export async function serveControl(socket: string, computer: Computer, options: {
  version: string;
  log: DaemonLog;
  onIdle?: () => void;
}) {
  const { log, onIdle } = options;
  const routes: Handlers = {
    "GET /components/computer": () => computer.status(),
    "POST /components/computer/start": (account, signal) => computer.start(account, signal),
    "POST /components/computer/stop": () => computer.stop(),
    "GET /status": async () => ({ version: options.version, exiting: shutdown.signal.aborted,
      ...(tail && !shutdown.signal.aborted ? { busy: true } : {}) }),
    "POST /resume": (_, signal) => computer.resume(signal),
    "POST /exit": () => computer.exit(),
  };
  function dispatch<R extends Route>(route: R, body: Routes[R]["request"], signal: AbortSignal) {
    return routes[route](body, signal);
  }
  let tail: Promise<unknown> | undefined;
  const shutdown = new AbortController();
  let starts = new AbortController();
  // At system login launchd can start us with nothing enabled. Allow a
  // Desktop-initiated launch to deliver its install/start request first.
  let timer: NodeJS.Timeout | undefined;
  function idleTimeout() {
    if (onIdle && !tail && !shutdown.signal.aborted && !computer.running) timer = setTimeout(onIdle, 15_000).unref();
  }
  const server = createServer(async (request, response) => {
    // Once accepted, a start belongs to the daemon even if Desktop quits.
    const abort = new AbortController();
    response.once("close", () => { if (!response.writableFinished) abort.abort(); });
    const route = `${request.method} ${new URL(request.url ?? "/", "http://dokod").pathname}` as Route;
    try {
      if (!Object.hasOwn(routes, route)) throw new ControlError("NOT_FOUND", `Unknown route ${route}`);
      const body = await readBody(request);
      let data: unknown;
      if (request.method === "GET") data = await dispatch(route, body, abort.signal);
      else if (route === "POST /exit") {
        shutdown.abort(new ControlError("UNAVAILABLE", "Daemon is exiting"));
        await tail;
        data = await dispatch(route, body, abort.signal);
      } else {
        clearTimeout(timer);
        if (route === "POST /components/computer/stop") {
          starts.abort(new ControlError("UNAVAILABLE", "Computer start cancelled"));
          starts = new AbortController();
        }
        const caller = route === "POST /components/computer/start" ? starts : abort;
        const signal = AbortSignal.any([caller.signal, shutdown.signal]);
        const run = (tail ?? Promise.resolve()).then(() => {
          signal.throwIfAborted();
          return dispatch(route, body, signal);
        });
        const pending = run.catch(() => {});
        tail = pending;
        try { data = await run; }
        finally {
          if (tail === pending) tail = undefined;
          idleTimeout();
        }
      }
      send(response, { code: "OK", data });
    } catch (error) {
      const failure = controlFailure(error);
      if (failure.code === "INTERNAL") log.error("control", error);
      send(response, failure);
    }
  });
  // Only a stale socket file of an earlier DokodDaemon can be in the way.
  const existing = await lstat(socket).catch(() => undefined);
  if (existing?.isSocket()) await rm(socket);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socket, () => { server.off("error", reject); resolve(); });
  });
  await chmod(socket, 0o600);
  idleTimeout();
  return {
    close: () => new Promise<void>(resolve => {
      clearTimeout(timer);
      shutdown.abort();
      // A successful stop must reach the caller before the process exits.
      server.close(() => resolve());
    }),
  };
}

/** Maps a failure to the control contract's stable codes. */
export function controlFailure(error: unknown): { code: Exclude<ControlCode, "OK">; errmsg: string } {
  if (error instanceof ControlError) return { code: error.code, errmsg: error.message };
  if (error instanceof AuthError)
    return { code: error.code === "STORAGE" ? "UNAVAILABLE" : "UNAUTHENTICATED", errmsg: error.message };
  if (error instanceof NodeError) {
    const passed = ["UNAUTHENTICATED", "NOT_FOUND", "INVALID_ARGUMENT", "FAILED_PRECONDITION", "UNAVAILABLE"] as const;
    const code = passed.find(value => value === error.reason) ?? "INTERNAL";
    return { code, errmsg: error.message };
  }
  return { code: "INTERNAL", errmsg: describe(error) };
}
