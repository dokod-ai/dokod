/**
 * Reaches a proxy in a Workspace on another computer, through the tunnel of dokod. Each
 * connection is one WebSocket, as in the cloud Browser.
 */

import { request } from "node:http";
import { connect as connectTls, getCACertificates } from "node:tls";
import type { Duplex } from "node:stream";
import WebSocket, { createWebSocketStream } from "ws";

export interface Tunnel {
  readonly url: string;
  readonly token: string;
}

/** What Chromium would do for a URL, such as `PROXY 10.0.0.1:8080; DIRECT`. */
export type ResolveProxy = (url: string) => Promise<string>;

/** Only what the Server gives out: the token must not go anywhere else. */
export function isTunnelUrl(value: string): boolean {
  const url = URL.parse(value);
  return url !== null && url.pathname === "/relay" && !url.search && !url.hash && !url.username && !url.password
    && (url.protocol === "wss:" || (url.protocol === "ws:" && url.hostname === "127.0.0.1"));
}

// An explicit list replaces that of Node, and the keychain alone can lack public ones.
let authorities: string[] | undefined;
const trusted = () => (authorities ??= [...getCACertificates("default"), ...getCACertificates("system")]);

/** Opens a connection to the tunnel through a proxy of the user's network. */
function throughProxy(proxy: string, target: URL, signal: AbortSignal): Promise<Duplex> {
  const { hostname, port } = new URL(`http://${proxy}`);
  const authority = `${target.hostname}:${target.port || (target.protocol === "wss:" ? 443 : 80)}`;
  return new Promise((resolve, reject) => {
    const opening = request({ host: hostname.replace(/^\[|\]$/gu, ""), port: port || 80, method: "CONNECT", path: authority, headers: { Host: authority }, agent: false, signal });
    opening.once("error", reject);
    opening.once("response", (response) => {
      response.destroy();
      reject(new Error(`the proxy of the network answered ${response.statusCode}`));
    });
    opening.once("connect", (response, socket) => {
      if (response.statusCode === 200) return resolve(socket);
      socket.destroy();
      reject(new Error(`the proxy of the network answered ${response.statusCode}`));
    });
    opening.end();
  });
}

async function open(target: URL, token: string, proxy: string | undefined, signal: AbortSignal): Promise<Duplex> {
  const raw = proxy === undefined ? undefined : await throughProxy(proxy, target, signal);
  const secure = target.protocol === "wss:";
  const socket = new WebSocket(target, {
    headers: { Authorization: `Bearer ${token}` },
    perMessageDeflate: false,
    ...(secure ? { ca: trusted() } : {}),
    ...(raw ? { createConnection: () => (secure ? connectTls({ socket: raw, servername: target.hostname, ca: trusted() }) : raw) as never } : {}),
  });
  return new Promise((resolve, reject) => {
    const abort = () => socket.terminate();
    socket.on("error", (error) => {
      raw?.destroy();
      signal.removeEventListener("abort", abort);
      reject(error);
    });
    socket.once("open", () => {
      signal.removeEventListener("abort", abort);
      resolve(createWebSocketStream(socket));
    });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

/** Tries the ways that the user's system has for the tunnel, in their order. */
export async function dialTunnel(tunnel: Tunnel, port: number, resolveProxy: ResolveProxy, signal: AbortSignal): Promise<Duplex> {
  const target = new URL(tunnel.url);
  target.searchParams.set("port", String(port));
  const ways = (await resolveProxy(`${target.protocol === "wss:" ? "https" : "http"}://${target.host}/`)).split(";").map((way) => way.trim());
  let failure: unknown = new Error("this Mac has no way to the tunnel that dokod can use");
  for (const way of ways) {
    const proxy = /^PROXY (\S+)$/iu.exec(way)?.[1];
    if (!proxy && way.toUpperCase() !== "DIRECT") continue;
    try {
      return await open(target, tunnel.token, proxy, signal);
    } catch (error) {
      failure = error;
      if (signal.aborted) break;
    }
  }
  throw failure;
}
