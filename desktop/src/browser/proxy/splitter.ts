/**
 * The proxy that Chromium uses for the hosts of a session's rules. It sends each to the
 * proxy that its rule names, such as Whistle in a Workspace, and answers 502 when that one
 * does not. It takes requests from this Mac only, with a password that only the session has.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { pipeline, type Duplex } from "node:stream";

import { comparePatterns, findPattern, normalizeHost } from "./rules.ts";

export const SPLITTER_REALM = "dokod-browser-proxy";
const DIAL_TIMEOUT_MS = 10_000;

export interface Upstream {
  /** Connections close when the key of their host changes. */
  readonly key: string;
  dial(signal: AbortSignal): Promise<Duplex>;
}

/** Headers for one connection, which the next one must not get. */
const HOP_HEADERS = new Set(["proxy-connection", "proxy-authorization", "proxy-authenticate", "connection", "keep-alive"]);

function forwardedHeaders({ rawHeaders }: IncomingMessage): string[] {
  const out: string[] = [];
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (!HOP_HEADERS.has(rawHeaders[i]!.toLowerCase())) out.push(rawHeaders[i]!, rawHeaders[i + 1]!);
  }
  return [...out, "Connection", "close"];
}

const statusLines: Record<number, string> = { 400: "Bad Request", 407: "Proxy Authentication Required", 502: "Bad Gateway" };

export class ProxySplitter {
  readonly username = "dokod";
  readonly password = randomBytes(32).toString("base64url");
  port = 0;
  private readonly authorization = Buffer.from(`Basic ${Buffer.from(`${this.username}:${this.password}`).toString("base64")}`);
  private readonly server: Server;
  private readonly sockets = new Set<Duplex>();
  private readonly active = new Set<{ readonly host: string; readonly key: string; readonly socket: Duplex }>();
  private rules: ReadonlyMap<string, Upstream> = new Map();

  constructor() {
    this.server = createServer((request, response) => void this.forward(request, response));
    this.server.on("connection", (socket) => {
      this.sockets.add(socket);
      socket.once("close", () => this.sockets.delete(socket));
    });
    this.server.on("connect", (request, socket: Duplex, head: Buffer) => void this.tunnel(request, socket, head));
    // Chromium sends every WebSocket through CONNECT.
    this.server.on("upgrade", (_request, socket: Duplex) => socket.destroy());
    this.server.on("clientError", (_error, socket) => socket.destroy());
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", resolve);
    });
    this.port = (this.server.address() as AddressInfo).port;
  }

  /** Replaces the rules, by pattern, and ends the connections that now belong elsewhere. */
  setRules(rules: ReadonlyMap<string, Upstream>): void {
    this.rules = new Map([...rules].sort(([a], [b]) => comparePatterns(a, b)));
    for (const { host, key, socket } of this.active) if (this.upstreamOf(host)?.key !== key) socket.destroy();
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private upstreamOf(host: string): Upstream | undefined {
    const pattern = findPattern(this.rules.keys(), host);
    return pattern === undefined ? undefined : this.rules.get(pattern);
  }

  private authorized({ headers }: IncomingMessage): boolean {
    const given = Buffer.from(headers["proxy-authorization"] ?? "");
    return given.length === this.authorization.length && timingSafeEqual(given, this.authorization);
  }

  /** Connects to the proxy of the host's rule. The connection ends with `socket`, or when the rule changes. */
  private async dial(host: string, socket: Duplex): Promise<Duplex> {
    const upstream = this.upstreamOf(host);
    if (!upstream) throw new Error("no rule for this host");
    const entry = { host, key: upstream.key, socket };
    const gone = new AbortController();
    this.active.add(entry);
    socket.once("close", () => {
      this.active.delete(entry);
      gone.abort();
    });
    const remote = await upstream.dial(AbortSignal.any([gone.signal, AbortSignal.timeout(DIAL_TIMEOUT_MS)]));
    remote.on("error", () => {});
    if (socket.destroyed) remote.destroy();
    else socket.once("close", () => remote.destroy());
    return remote;
  }

  private async tunnel(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on("error", () => {});
    const refuse = (status: number, headers = "") =>
      socket.end(`HTTP/1.1 ${status} ${statusLines[status]}\r\n${headers}Content-Length: 0\r\nConnection: close\r\n\r\n`);
    if (!this.authorized(request)) return void refuse(407, `Proxy-Authenticate: Basic realm="${SPLITTER_REALM}"\r\n`);
    const target = request.url ?? "";
    const host = /^(.+):\d+$/u.exec(target)?.[1];
    if (!host) return void refuse(400);
    try {
      const remote = await this.dial(normalizeHost(host), socket);
      const opening = httpRequest({ method: "CONNECT", path: target, headers: { Host: target }, createConnection: () => remote });
      opening.once("error", () => refuse(502));
      opening.once("connect", (response, opened: Duplex, rest: Buffer) => {
        if (response.statusCode !== 200) {
          opened.destroy();
          return void refuse(502);
        }
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (rest.length > 0) socket.write(rest);
        if (head.length > 0) opened.write(head);
        opened.once("close", () => socket.destroy());
        opened.pipe(socket).pipe(opened);
      });
      opening.end();
    } catch {
      refuse(502);
    }
  }

  private async forward(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const refuse = (status: number, headers: OutgoingHttpHeaders = {}) => {
      request.resume();
      if (response.headersSent) return void response.destroy();
      response.writeHead(status, { "Content-Length": 0, Connection: "close", ...headers }).end();
    };
    // Anything else is a request to this port itself.
    const url = /^http:\/\//iu.test(request.url ?? "") ? URL.parse(request.url!) : null;
    if (!url) return refuse(400);
    if (!this.authorized(request)) return refuse(407, { "Proxy-Authenticate": `Basic realm="${SPLITTER_REALM}"` });
    try {
      const remote = await this.dial(normalizeHost(url.hostname), request.socket);
      const outgoing = httpRequest(
        { method: request.method, path: request.url, headers: forwardedHeaders(request), createConnection: () => remote },
        (reply) => {
          // Chromium would take a 407 for one of this proxy, and ask the user for its password.
          if (reply.statusCode === 407) {
            reply.resume();
            return refuse(502);
          }
          response.writeHead(reply.statusCode ?? 502, reply.statusMessage, forwardedHeaders(reply));
          pipeline(reply, response, () => {});
        },
      );
      outgoing.on("error", () => refuse(502));
      pipeline(request, outgoing, () => {});
    } catch {
      refuse(502);
    }
  }
}
