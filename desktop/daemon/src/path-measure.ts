import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import type { Socket } from "node:net";
import { failure } from "./diagnostic-fields.ts";

type Timing = number | "unknown";
function stages() {
  return { dns_ms: "unknown" as Timing, tcp_ms: "unknown" as Timing, tunnel_ms: "unknown" as Timing,
    tls_ms: "unknown" as Timing, https_ms: "unknown" as Timing };
}

export class PathMeasure {
  private start = performance.now();
  private previous = this.start;
  private timing = stages();
  private route = "unknown";
  private attempts = 0;
  private phase = "policy";
  private end?: number;
  private status?: number;
  private proxyStatus?: number;
  private reason?: string;
  private policy: Timing = "unknown";
  private connected = false;
  private reused?: boolean;

  select(route: string) {
    this.route = route === "DIRECT" ? "direct" : route.startsWith("socks") ? "socks_proxy" : "http_proxy";
    if (!this.attempts++) this.policy = Math.round(performance.now() - this.start);
    this.timing = stages();
    this.proxyStatus = undefined;
    this.connected = false;
    this.reused = undefined;
    this.previous = performance.now();
    this.phase = "connect";
  }

  private mark(key: keyof ReturnType<typeof stages>, next: string) {
    if (this.timing[key] !== "unknown") return;
    const now = performance.now();
    this.timing[key] = Math.round(now - this.previous);
    this.previous = now;
    this.phase = next;
  }

  private socket(socket: Socket) {
    socket.once("lookup", error => {
      if (error) this.phase = "dns";
      else this.mark("dns_ms", "tcp");
    });
    socket.once("connect", () => this.mark("tcp_ms", this.route === "direct" ? "tls" : "proxy"));
  }

  async run(request: () => Promise<Response>) {
    // Only listen during this request. Async context separates concurrent probes and RPCs.
    type Message = { request: { method: string }; socket: Socket & { encrypted?: boolean }; response: { statusCode: number } };
    const listeners: [string, (value: Message) => void][] = [
      ["net.client.socket", ({ socket }) => { this.connected = true; this.socket(socket); }],
      ["undici:request:headers", ({ request, response }) => {
        if (request.method === "CONNECT") {
          this.proxyStatus = response.statusCode;
          if (response.statusCode !== 200) this.reason = "proxy_rejected";
        }
      }],
      ["undici:proxy:connected", () => this.mark("tunnel_ms", "tls")],
      ["undici:client:sendHeaders", ({ request, socket }) => {
        if (request.method !== "CONNECT") {
          // A pooled connection sends without opening a socket for this request.
          this.reused ??= !this.connected;
          if (socket.encrypted && this.phase === "tls") this.mark("tls_ms", "https");
          else this.phase = socket.encrypted ? "https" : "http";
        }
      }],
    ];
    const hooks = listeners.map(([name, listen]) => {
      const events = channel(name);
      const hook = (value: unknown) => {
        if (context.getStore() !== this) return;
        // diagnostics_channel rethrows listener errors as uncaught exceptions.
        try { listen(value as Message); } catch { /* Leave unsupported stages unknown. */ }
      };
      events.subscribe(hook);
      return () => events.unsubscribe(hook);
    });
    try {
      const response = await context.run(this, request);
      this.status = response.status;
      if (this.phase === "https") this.mark("https_ms", "response");
      this.phase = "response";
      return response;
    } catch (error) {
      this.reason ??= failure(error);
      throw error;
    } finally {
      this.end = performance.now();
      for (const remove of hooks) remove();
    }
  }

  summary() {
    return { route: this.route, attempts: this.attempts, policy_ms: this.policy, ...this.timing,
      phase: this.phase, reused: this.reused, proxy_status: this.proxyStatus, status: this.status, reason: this.reason, elapsed_ms: Math.round((this.end ?? performance.now()) - this.start) };
  }
}

const context = new AsyncLocalStorage<PathMeasure>();
export const selectedRoute = (route: string) => context.getStore()?.select(route);

export async function measure(request: (url: URL, init: RequestInit) => Promise<Response>, url: URL, signal: AbortSignal) {
  const path = new PathMeasure();
  try {
    const response = await path.run(() => request(url, { method: "HEAD", signal, credentials: "omit", redirect: "error" }));
    void response.body?.cancel().catch(() => {});
  } catch { /* Only the classified failure may leave this boundary. */ }
  const summary = path.summary();
  if (signal.aborted && !summary.status) summary.reason = failure(signal.reason);
  return summary;
}
