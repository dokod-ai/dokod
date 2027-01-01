import { selectedRoute } from "./path-measure.ts";
import { createInterface } from "node:readline";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { getCACertificates } from "node:tls";
import { Agent, ProxyAgent, type Dispatcher } from "undici";

// Requests share one connection pool per route, like Go's http.Transport in
// Tailscale's control client: a stream rotation or a result reuses an open
// connection instead of a new TCP and TLS handshake. Probes measure a fresh
// path, so each gets its own.
const pools = new Map<string, Dispatcher>();
// Go's default IdleConnTimeout, well under Cloudflare's 400s idle limit.
const keepAliveTimeout = 90_000;

// Like Tailscale's tsdial on a new default route or proxy configuration:
// connections from the old network take no new requests. Requests in flight
// finish on theirs.
export function closeIdleConnections() {
  for (const pool of pools.values()) void pool.close().catch(() => {});
  pools.clear();
}

// The daemon is a Node SEA, including when launched without Electron.
// Both it and the VM use the same CFNetwork resolver in the signed app.
export function macFetch(resolve: (url: string, signal?: AbortSignal) => Promise<string>) {
  // An explicit ca replaces Node's roots. The Mac keychain alone can omit public CAs.
  const ca = [...getCACertificates("default"), ...getCACertificates("system")];
  const connect = (route: string) => route !== "DIRECT"
    ? new ProxyAgent({ uri: route, requestTls: { ca }, keepAliveTimeout })
    : new Agent({ connect: { ca }, keepAliveTimeout });
  return async (target: URL | string, init: RequestInit) => {
    const probe = init.method === "HEAD" ? init.signal ?? undefined : undefined;
    const routes = (await resolve(String(target), probe)).split("\n");
    let lastFailure;
    for (const route of routes) {
      init.signal?.throwIfAborted();
      selectedRoute(route);
      let dispatcher = probe ? connect(route) : pools.get(route);
      if (!dispatcher) pools.set(route, dispatcher = connect(route));
      try {
        const options = { ...init, redirect: "error" as const, dispatcher };
        return await fetch(target, options);
      } catch (error) {
        lastFailure = (error as Error).cause;
        // Only connection establishment can safely try a second proxy.
        const code = (error as NodeJS.ErrnoException).cause as NodeJS.ErrnoException | undefined;
        if (!["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(code?.code ?? ""))
          throw error;
      } finally {
        if (probe) void (probe.aborted ? dispatcher.destroy() : dispatcher.close()).catch(() => {});
      }
    }
    throw new Error("Mac proxy unavailable", { cause: lastFailure });
  };
}

export let computerFetch = (url: URL | string, init: RequestInit) => fetch(url, init);

let monitorHelper: string | undefined;

// Diagnostic requests require the signed resolver even if an embedder has not configured it.
export function diagnosticFetch(url: URL, init: RequestInit) {
  if (!monitorHelper) throw new Error("System policy unavailable");
  return computerFetch(url, init);
}

export function watchNetwork(receive: (line: string) => void) {
  if (!monitorHelper) return;
  const child = spawn(monitorHelper, ["--monitor"], { stdio: ["pipe", "pipe", "ignore"] });
  child.on("error", () => receive("unavailable"));
  if (!child.stdout) return;
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => {
    // Not "interface": it also reports the Agent VM's bridge and VPN tunnels.
    if (/^(route|proxy) /.test(line)) closeIdleConnections();
    receive(line);
  });
  child.once("close", () => receive("unavailable"));
  return () => {
    lines.close();
    child.kill();
  };
}

export function useSystemNetwork(helper: string) {
  monitorHelper = helper;
  const run = promisify(execFile);
  computerFetch = macFetch(async (url, signal) => (await run(helper, [url], { timeout: 9500, signal })).stdout);
}
