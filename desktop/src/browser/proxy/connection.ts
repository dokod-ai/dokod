import { BrowserRpcError } from "../command/sock-rpc.ts";
import { postToDokod, type DokodClientOptions } from "../dokod-client.ts";
import { isTunnelUrl, type Tunnel } from "./tunnel.ts";

/** Where a published Workspace proxy listens, and the tunnel to it from any other computer. */
export interface ProxyConnection {
  readonly computerId: string;
  readonly port: number;
  readonly tunnel: Tunnel;
}

/** The proxy has ended: it was withdrawn, is too old, or belongs to another account. */
export class ProxyEndedError extends BrowserRpcError {
  constructor() {
    super("PROXY_UNAVAILABLE", "This proxy_id does not work any more. Publish the port again with workspace_proxy, and use the new proxy_id.");
  }
}

const ENDED = new Set(["FAILED_PRECONDITION", "PERMISSION_DENIED", "NOT_FOUND", "INVALID_ARGUMENT", "UNAUTHENTICATED"]);

export async function connectProxy(options: DokodClientOptions, proxyId: string): Promise<ProxyConnection> {
  const reply = await postToDokod(options, "/v1/browser/proxy-connections", { proxyId });
  if (!reply.ok) {
    if (reply.answered && ENDED.has(reply.reason)) throw new ProxyEndedError();
    throw new BrowserRpcError("PROXY_CHECK_FAILED", `dokod could not look up the proxy_id (${reply.reason}). Try again.`, { retryable: true });
  }
  const { computerId, port, relayUrl, token } = reply.data ?? {};
  if (typeof computerId !== "string" || !computerId || typeof port !== "number" || typeof relayUrl !== "string" || !isTunnelUrl(relayUrl) || typeof token !== "string" || !token) {
    throw new BrowserRpcError("PROXY_CHECK_FAILED", "dokod gave an incomplete answer about the proxy_id.");
  }
  return { computerId, port, tunnel: { url: relayUrl, token } };
}
