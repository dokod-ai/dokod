import type { httpServices } from "./http.generated.js";
import {
  bindOperations,
  type BindOperation,
  type DokodRequestObserver,
  type DokodRequestOptions,
  dokodRequestTimeoutMs,
  createDokodRequest,
} from "./http.js";

/** The host owns identity acquisition. fetch is the already-authorized dokod transport. */
export interface DokodClientOptions {
  fetch: typeof fetch;
  /** dokod origin. Omit only when the host fetch resolves relative URLs (e.g. Web). */
  baseUrl?: string;
  /** Explicit host policy; SDK clients default to no ambient cookies. */
  credentials?: RequestInit["credentials"];
  /** dokod JSON request deadline; defaults to dokodRequestTimeoutMs. */
  requestTimeoutMs?: number;
  /** Raw transport for signed object URLs. Must not inject dokod credentials. */
  transferFetch?: typeof fetch;
  /**
   * The computer the user is at, for a host that runs on one: dokod.app gives its own Mac. Every
   * message this client sends carries it. Omit it anywhere else.
   */
  clientComputerId?: () => Promise<string | undefined>;
  /** Optional host observer invoked once each bound JSON RPC settles. Errors thrown by it are ignored. */
  onRequest?: DokodRequestObserver;
}

export interface DokodTransport<Group extends keyof typeof httpServices> {
  api: ReturnType<(typeof httpServices)[Group]>;
  transfer: typeof fetch;
}

export type FromUser = ReturnType<typeof createTransport>["fromUser"];

export function createTransport(options: DokodClientOptions) {
  // Invoke host functions without an options/transport receiver. Native browser
  // fetch accepts an unbound call, but rejects an arbitrary object as `this`.
  const serviceFetch = options.fetch;
  const transferFetch = options.transferFetch ?? globalThis.fetch;
  let origin: string | undefined;
  if (options.baseUrl) {
    const parsed = new URL(options.baseUrl);
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      parsed.pathname !== "/"
    )
      throw new Error("dokod baseUrl must be an HTTP(S) origin");
    origin = parsed.origin;
  }
  function fetch(path: string, init?: RequestInit) {
    if (!path.startsWith("/") || path.startsWith("//"))
      throw new Error("dokod requests require a service-relative path");
    return serviceFetch(origin ? new URL(path, origin).href : path, {
      ...init,
      credentials: options.credentials ?? "omit",
    });
  }
  const request = createDokodRequest(fetch, { timeoutMs: options.requestTimeoutMs ?? dokodRequestTimeoutMs });
  function service<API>(operations: (bind: BindOperation) => API, defaults?: DokodRequestOptions) {
    return {
      api: operations(bindOperations(request, defaults, options.onRequest)),
      transfer: (input: RequestInfo | URL, init?: RequestInit) => transferFetch(input, init),
    };
  }
  /** Adds the computer the user is at to the body of a message they send. */
  async function fromUser<Body extends object>(body: Body): Promise<Body & { clientComputerId?: string }> {
    const clientComputerId = await options.clientComputerId?.();
    return clientComputerId ? { ...body, clientComputerId } : body;
  }
  return { service, fetch, fromUser };
}
