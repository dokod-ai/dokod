import type { NetworkDiagnostics } from "./network-diagnostics.js";
import { ServerClock } from "./server-clock.js";
import { computerFetch } from "./mac-fetch.js";
import type { Session } from "@dokod/auth";
import { ControlError } from "./control-contract.js";

export type NodeFrame =
  | { type: "snapshot"; connection_id?: string; server_unix_ms?: number; configuration: unknown }
  | { type: "call"; call_id: string; method: string; deadline_unix_ms: number; request: unknown; route: string }
  | { type: "turn_activity" }
  | { type: "noop"; server_unix_ms?: number }
  | { type: "close"; reason: "lifetime" | "revoked" | "shutdown" };
export type NodeResult = { call_id: string; route: string } & (
  | { code: "OK"; reply: unknown }
  | { code: "CONNECT_ERROR"; connect_code: string; errmsg?: string }
  | { code: "ERROR"; failure: { code: string }; errmsg?: string }
);

export class NodeError extends Error {
  constructor(readonly reason: string) { super("Node request failed (" + reason + ")"); }
}

export type NodeEndpoint = { path: string; credential: string };

const unavailable = () => new ControlError("UNAVAILABLE", "Node connection interrupted");

export async function nodeData(response: Response) {
  const value = await response.json().catch(() => null);
  if (typeof value?.code === "string" && value.code !== "OK") throw new NodeError(value.code);
  if (!response.ok || value?.code !== "OK") throw unavailable();
  return value.data;
}

export type SessionSource = Session | (() => Session);

// Only the host constructs HTTP requests. Never pass the session over the
// local RPC connection or follow a redirect with the account or node credentials.
export function nodeTransport(login: SessionSource, release: string, diagnostics?: NetworkDiagnostics) {
  const current = () => (typeof login === "function" ? login() : login);
  // Only opening the stream also needs the account session.
  async function send(path: string, kind: "stream" | "read" | "write", signal: AbortSignal, credential: string, body?: unknown) {
    const session = current();
    const url = new URL(path, session.dokodOrigin);
    if (url.origin !== session.dokodOrigin) throw new Error("Invalid node endpoint");
    const headers = new Headers();
    headers.set("X-Dokod-Node-Credential", credential);
    if (kind === "stream") {
      headers.set("Cookie", "session_id=" + session.sessionId);
      headers.set("accept", "application/x-ndjson");
    } else if (kind === "write") headers.set("content-type", "application/json");
    try {
      const request = () => computerFetch(url, { method: kind === "write" ? "POST" : "GET", headers, body: JSON.stringify(body), signal, redirect: "error", credentials: "omit" });
      if (kind === "stream" && diagnostics?.path) return await diagnostics.path.run(request);
      return await request();
    } catch {
      if (kind === "stream" && diagnostics) diagnostics.cause ??= "request";
      signal.throwIfAborted();
      throw unavailable();
    }
  }
  return {
    channel({ path, credential }: NodeEndpoint) {
      const query = new URLSearchParams({ release });
      const clock = new ServerClock();
      return {
        clock,
        async open(signal: AbortSignal): Promise<AsyncGenerator<NodeFrame>> {
          const idle = new AbortController();
          const active = AbortSignal.any([signal, idle.signal]);
          let timer: NodeJS.Timeout | undefined;
          // Allow two missed 10s heartbeats plus jitter. Leave time to
          // reconnect within 30s, including when opening a stream stalls.
          function arm(ms = 22_000) {
            timer = setTimeout(() => {
              if (diagnostics) diagnostics.cause = ms === 10_000 ? "open_timeout" : "idle";
              idle.abort(unavailable());
            }, ms);
          }
          arm(10_000);
          try {
            const response = await send(path + "/channel?" + query, "stream", active, credential);
            if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("application/x-ndjson")) {
              if (diagnostics) diagnostics.cause = response.ok ? "content_type" : "http";
              await nodeData(response);
              throw unavailable();
            }
            return frames(response.body, clock, active, arm, () => clearTimeout(timer), diagnostics);
          } finally { clearTimeout(timer); }
        },
        async report(body: unknown, signal: AbortSignal) {
          await nodeData(await send(path + "/report", "write", signal, credential, body));
        },
        async hasUnsettledRuns(signal: AbortSignal): Promise<boolean> {
          const data = await nodeData(await send(path + "/unsettled-runs", "read", signal, credential));
          if (typeof data?.has_unsettled_runs !== "boolean") throw unavailable();
          return data.has_unsettled_runs;
        },
        async post(body: NodeResult, signal: AbortSignal) {
          await nodeData(await send(path + "/channel/results", "write", signal, credential, body));
        },
      };
    },
  };
}

// A frame may span chunks. The idle timeout measures only time
// waiting on the network.
async function* frames(body: ReadableStream<Uint8Array>, clock: ServerClock, signal: AbortSignal, arm: () => void, clear: () => void, diagnostics?: NetworkDiagnostics): AsyncGenerator<NodeFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let closed = false;
  try {
    for (;;) {
      arm();
      const part = await reader.read().catch(() => {
        signal.throwIfAborted();
        if (diagnostics) diagnostics.cause = "read";
        throw unavailable();
      });
      clear();
      if (part.done) return;
      const received = performance.now();
      pending += decoder.decode(part.value, { stream: true });
      for (;;) {
        const end = pending.indexOf("\n");
        if (end < 0) break;
        const line = pending.slice(0, end).trim();
        pending = pending.slice(end + 1);
        if (!line) continue;
        let frame: NodeFrame;
        try { frame = JSON.parse(line); } catch {
          if (diagnostics) diagnostics.cause = "invalid_frame";
          throw unavailable();
        }
        if (frame.type === "snapshot" || frame.type === "noop")
          clock.update(frame.server_unix_ms, received);
        closed = frame.type === "close";
        yield frame;
      }
      if (pending.length > 2 << 20) {
        if (diagnostics) diagnostics.cause = "oversize";
        throw unavailable();
      }
    }
  } finally {
    clear();
    // The Server ends the response right after close. Reading that end keeps
    // the connection for the next stream. Waiting longer would cut into the
    // 15s the Server keeps the node online for the rotation.
    if (closed) {
      const timer = setTimeout(() => void reader.cancel().catch(() => {}), 1000);
      await reader.read().catch(() => {});
      clearTimeout(timer);
    }
    await reader.cancel().catch(() => {});
  }
}
