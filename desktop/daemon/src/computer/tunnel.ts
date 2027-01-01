import { isDeepStrictEqual } from "node:util";
import { createConnection } from "node:net";
import { addAbortSignal, type Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { failure, ownerRecord } from "../diagnostic-fields.js";
import type { DaemonLog } from "../log.js";
import { runChild, supervise } from "../service-process.js";
import type { ConnectionPath, ConnectionPathKind } from "./control.js";
import type { Configuration } from "./entry.js";

function frame(message: unknown) {
  const data = Buffer.from(JSON.stringify(message));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([size, data]);
}

async function* replies(stream: Readable, onEvent?: (message: Record<string, unknown>) => void) {
  let pending = Buffer.alloc(0);
  for await (const data of stream) {
    pending = Buffer.concat([pending, data]);
    while (pending.length >= 4) {
      const end = 4 + pending.readUInt32BE();
      if (pending.length < end) break;
      const message = JSON.parse(pending.toString("utf8", 4, end));
      pending = pending.subarray(end);
      if (message.type === "reply") yield message as { code: string; addresses?: string[] };
      else if (message.type === "event") onEvent?.(message);
    }
  }
}

export type TunnelPathKind = "direct_v4" | "direct_v6" | "relay" | "other";
export type TunnelPathCloseReason = "local" | "remote" | "timed_out" | "other";
export type TunnelPathReport =
  | { event: "selected"; path: TunnelPathKind; punch_ms?: number }
  | { event: "closed"; path: TunnelPathKind | "none"; reason: TunnelPathCloseReason };
export type OwnerPathCallbacks = {
  onChange?: (path: ConnectionPath) => void;
  onReport?: (event: TunnelPathReport, signal: AbortSignal) => Promise<void>;
};

function normalizeTunnelPathKind(raw: unknown): TunnelPathKind {
  return raw === "direct_v4" || raw === "direct_v6" || raw === "relay" ? raw : "other";
}

function normalizeCloseReason(raw: unknown): TunnelPathCloseReason {
  return raw === "local" || raw === "remote" || raw === "timed_out" ? raw : "other";
}

// A disconnected relay doesn't retire the Owner or the local declarations.
export function runOwner(binary: string, directory: string, socket: string, config: Configuration,
  log: DaemonLog, signal: AbortSignal, online: (value: boolean) => void,
  report: (addresses: string[], signal: AbortSignal) => Promise<void>,
  paths?: OwnerPathCallbacks) {
  let refresh: (() => void) | undefined;
  let reported: string[] | undefined;
  let current: AbortController | undefined;
  let channelConnected = true;
  let lastReportError: string | undefined;
  let lastPath: ConnectionPathKind | undefined;
  const done = supervise("owner", log, signal, ready => {
    current = new AbortController();
    return runChild({ name: "owner", binary, args: [] }, log, AbortSignal.any([signal, current.signal]), async (child, active) => {
      const connections = new Map<number, { openedAt?: number; punched: boolean; kind?: TunnelPathKind }>();
      const emitPathEvent = (event: TunnelPathReport) => {
        if (!paths?.onReport || !channelConnected) return;
        void paths.onReport(event, AbortSignal.any([active, AbortSignal.timeout(5_000)])).catch(() => {});
      };
      const publishPath = () => {
        if (!paths?.onChange) return;
        let direct = 0;
        let relay = 0;
        for (const conn of connections.values()) {
          if (conn.kind === "direct_v4" || conn.kind === "direct_v6") direct++;
          else if (conn.kind === "relay") relay++;
        }
        paths.onChange({ direct, relay, ...(lastPath ? { last: lastPath } : {}) });
      };
      const output = replies(addAbortSignal(active, child.stdout), message => {
        const record = ownerRecord(message);
        if (!record) return;
        log.component(record);
        if (typeof message.connection !== "number") return;
        if (message.event === "connection_opened") {
          connections.set(message.connection, { openedAt: performance.now(), punched: false });
          return;
        }
        if (message.event === "path_selected") {
          const rawKind = normalizeTunnelPathKind(message.kind);
          const conn = connections.get(message.connection) ?? { punched: false };
          connections.set(message.connection, conn);
          const isDirect = rawKind === "direct_v4" || rawKind === "direct_v6";
          if (conn.kind !== rawKind) {
            let punch_ms: number | undefined;
            if (!conn.punched && isDirect) {
              conn.punched = true;
              if (conn.openedAt !== undefined) {
                punch_ms = Math.round(performance.now() - conn.openedAt);
              }
            }
            conn.kind = rawKind;
            emitPathEvent({ event: "selected", path: rawKind, ...(punch_ms !== undefined ? { punch_ms } : {}) });
          }
          if (!isDirect && rawKind !== "relay") return;
          lastPath = isDirect ? "direct" : "relay";
          publishPath();
        } else if (message.event === "connection_closed") {
          const conn = connections.get(message.connection);
          connections.delete(message.connection);
          emitPathEvent({ event: "closed", path: conn?.kind ?? "none", reason: normalizeCloseReason(message.reason) });
          if (conn?.kind === "direct_v4" || conn?.kind === "direct_v6" || conn?.kind === "relay") {
            publishPath();
          }
        }
      });
      let keys: Configuration["relayKeys"] | undefined = config.relayKeys;
      child.stdin.write(frame({
        relay_url: config.relayUrl, key_file: join(directory, "owner.key"),
        endpoint: { mode: "owner", tunnel: config.tunnelId, issuer: config.relayIssuer, jwks: keys, socket },
      }));
      if ((await output.next()).value?.code !== "ok") throw new Error("Tunnel Owner startup failed");
      ready();
      // Only the parent pipe accepts keys and address. Keep a single reader
      // across the online handshake, subsequent snapshots and path events.
      const updateKeys = () => {
        if (isDeepStrictEqual(config.relayKeys, keys)) return;
        keys = config.relayKeys;
        child.stdin.write(frame({ op: "keys", jwks: keys }));
      };
      let addressTimer: NodeJS.Timeout | undefined;
      try {
        child.stdin.write(frame({ op: "online" }));
        for await (const reply of output) {
          if (reply.code === "relay_unavailable") {
            log.write("owner", "relay is temporarily unavailable");
            await delay(1000, undefined, { signal: active });
            updateKeys();
            child.stdin.write(frame({ op: "online" }));
            continue;
          }
          if (reply.code !== "ok") {
            keys = undefined;
            log.write("owner", "Owner rejected configuration");
            continue;
          }
          // Online and address return addresses. A keys acknowledgement does not.
          if (!reply.addresses) continue;
          if (!refresh) {
            updateKeys();
            refresh = () => {
              updateKeys();
              child.stdin.write(frame({ op: "address" }));
            };
            addressTimer = setInterval(() => {
              if (channelConnected) refresh?.();
            }, 15_000).unref();
            online(true);
            if (!lastPath && connections.size === 0) publishPath();
          }
          if (!channelConnected) continue;
          const addresses = reply.addresses.sort();
          if (isDeepStrictEqual(addresses, reported)) continue;
          try {
            await report(addresses, AbortSignal.any([active, AbortSignal.timeout(10_000)]));
            reported = addresses;
            lastReportError = undefined;
          } catch (error) {
            const reason = failure(error);
            if (!active.aborted && reason !== lastReportError) {
              lastReportError = reason;
              log.write("direct address report", reason);
            }
          }
        }
      } finally {
        clearInterval(addressTimer);
        if (connections.size > 0) {
          connections.clear();
          publishPath();
        }
        refresh = undefined;
        online(false);
      }
    });
  });
  return {
    done,
    refresh: () => refresh?.(),
    channelChanged(connected: boolean) {
      const resumed = connected && !channelConnected;
      channelConnected = connected;
      if (resumed) {
        lastReportError = undefined;
        refresh?.();
      }
    },
    restart: () => current?.abort(),
  };
}

// One control connection owns exactly this Gateway address. Closing it
// withdraws the declaration. Owner restart closes it from the other end.
export function publishGateway(socket: string, config: Configuration, address: string, log: DaemonLog,
  signal: AbortSignal, published: (value: boolean) => void) {
  return supervise("gateway mapping", log, signal, async ready => {
    const conn = createConnection({ path: socket, signal });
    try {
      conn.write(frame({ op: "declare", service: config.service, addresses: [address] }));
      for await (const { code } of replies(conn)) {
        if (code !== "ok") throw new Error("Gateway declaration failed: " + code);
        ready();
        published(true);
      }
    } finally {
      conn.destroy();
      published(false);
    }
  });
}
