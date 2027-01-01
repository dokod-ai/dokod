import { channel, version, type ErrorCode } from "../contract.ts";
import { BridgeError } from "./core.ts";

const operations = new Set(["measure", "pick", "snapshot", "validate", "release", "render"]);

export function installConnection(role: "source" | "renderer", parentOrigin: string, ready: () => Record<string, unknown>, handler: (message: Record<string, unknown>, signal: AbortSignal) => Promise<unknown> | unknown, invalidate?: (notify: (message: unknown) => void) => () => void): void {
  let disconnect: (() => void) | undefined;
  window.addEventListener("message", (event: MessageEvent) => {
    const data = event.data;
    if (event.source !== window.parent || event.origin !== parentOrigin || !data || data.channel !== channel || data.version !== version || data.kind !== "connect" || data.role !== role || event.ports.length !== 1) return;
    disconnect?.();
    const port = event.ports[0];
    const pending = new Map<string, AbortController>();
    const cleanupInvalidation = invalidate?.((message) => port.postMessage(message));
    disconnect = () => {
      for (const controller of pending.values()) controller.abort();
      pending.clear();
      cleanupInvalidation?.();
      port.onmessage = null;
      port.close();
    };
    port.onmessage = (incoming: MessageEvent) => {
      const message = incoming.data;
      if (!message || typeof message !== "object") return;
      if (message.kind === "disconnect") { disconnect?.(); return; }
      if (typeof message.requestId !== "string" || !message.requestId || message.requestId.length > 128) return;
      if (message.kind === "cancel") { pending.get(message.requestId)?.abort(); return; }
      if (pending.has(message.requestId)) { port.postMessage({ kind: "error", requestId: message.requestId, code: "INVALID_REQUEST" }); return; }
      const controller = new AbortController();
      pending.set(message.requestId, controller);
      Promise.resolve().then(() => handler(message, controller.signal)).then((result) => {
        if (controller.signal.aborted) return;
        const transfer = result && typeof result === "object" && "bytes" in result && result.bytes instanceof ArrayBuffer ? [result.bytes] : [];
        port.postMessage({ kind: "result", requestId: message.requestId, data: result }, transfer);
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const code: ErrorCode = error instanceof BridgeError ? error.code : "CAPTURE_FAILED";
        console.error("[website-annotations] " + JSON.stringify({ event: "rpc_failed", role, operation: typeof message.kind === "string" && operations.has(message.kind) ? message.kind : "unknown", code, ...(error instanceof BridgeError ? { reason: error.reason, details: error.details } : {}) }));
        port.postMessage({ kind: "error", requestId: message.requestId, code });
      }).finally(() => pending.delete(message.requestId));
    };
    port.start();
    port.postMessage({ kind: "ready", role, ...ready() });
  });
}

export function configuredParentOrigin(value = (document.currentScript as HTMLScriptElement | null)?.dataset.cloudParentOrigin): string {
  if (!value) throw new BridgeError("INVALID_REQUEST");
  const url = new URL(value);
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.origin !== value || (url.protocol !== "https:" && !local)) throw new BridgeError("INVALID_REQUEST");
  return value;
}
