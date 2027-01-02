import { setTimeout as delay } from "node:timers/promises";
import { failure, rpcCode, uploadedBytes } from "./diagnostic-fields.js";
import type { NetworkDiagnostics } from "./network-diagnostics.js";
import { NodeError, type NodeFrame, type NodeResult } from "./node-transport.js";
import { ControlError } from "./control-contract.js";

type Call = Extract<NodeFrame, { type: "call" }>;
export type ComponentCall = Pick<Call, "method" | "deadline_unix_ms" | "request">;
export interface ComponentReply {
  reply?: unknown;
  error?: string;
  connectCode?: string;
  message?: string;
}

interface NodeChannel {
  diagnostics?: NetworkDiagnostics;
  clock: { now(localNow?: number): number };
  turnActivity(): void;
  snapshot(configuration: unknown): Promise<void>;
  execute(call: ComponentCall): Promise<ComponentReply>;
  record(state: "connected" | "disconnected", message?: string): void;
  log(message: string): void;
  open(signal: AbortSignal): Promise<AsyncGenerator<NodeFrame>>;
  post(result: NodeResult, signal: AbortSignal): Promise<void>;
}

export const describe = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

function isTransientControlError(error: unknown) {
  return (error instanceof ControlError && error.code === "UNAVAILABLE") ||
    (error instanceof NodeError && ["RESOURCE_EXHAUSTED", "ABORTED", "INTERNAL", "UNKNOWN", "UNAVAILABLE", "DEADLINE_EXCEEDED", "UNIMPLEMENTED", "NETWORK_UNCONFIRMED"].includes(error.reason));
}

/** Server no longer admits this version of the app. Nothing on this Mac can change that but an update. */
export const upgradeRequired = (error: unknown) => error instanceof NodeError && error.reason === "DESKTOP_UPGRADE_REQUIRED";

const jitter = (max: number) => Math.floor(Math.random() * max);
// The channel's reconnect backoff stays short: the node is offline in dokod
// until its next stream opens, so a restored network should not wait long.
const reconnectCap = 10_000;

// One run owns its in-flight calls across stream rotations. The component
// receives the RPC payload only. The original return route stays here.
export async function serveNodeChannel(node: NodeChannel, active: AbortSignal): Promise<never> {
  const trace = node.diagnostics;
  let backoff = 1000;
  // Long Agent turns and uploads must leave other Workspace calls available.
  const agent = { running: 0, limit: 8 };
  const workspace = { running: 0, limit: 4 };
  const putFile = { running: 0, limit: 4 };
  // Late uploads nobody waits for: one at a time, apart from the user's own.
  const putUntouchedFile = { running: 0, limit: 1 };

  async function post(result: NodeResult, deadline: number, generation: number, method: string) {
    const started = performance.now();
    let attempts = 0;
    let reason: string | undefined;
    const finish = (outcome: "ack" | "deadline" | "no_caller" | "failed") =>
      trace?.result(result.call_id, generation, outcome, method, Math.round(performance.now() - started), attempts, reason);
    // A lost acknowledgement can only repeat the result, never the RPC.
    for (let wait = 250; ; wait = Math.min(5000, wait * 2)) {
      const remaining = deadline - node.clock.now();
      if (remaining <= 0) return finish("deadline");
      const timeout = AbortSignal.timeout(Math.min(10_000, remaining));
      try {
        attempts++;
        trace?.posting();
        await node.post(result, timeout);
        finish("ack");
        return;
      } catch (error) {
        if (active.aborted) return;
        reason = timeout.aborted ? "timeout" : error instanceof NodeError ? rpcCode(error.reason)
          : error instanceof ControlError ? error.code : failure(error);
        if (error instanceof NodeError && error.reason === "NOT_FOUND") {
          finish("no_caller");
          node.log("call result has no waiting caller");
          return;
        }
        const pause = wait / 2 + jitter(wait / 2);
        if ((!timeout.aborted && !isTransientControlError(error)) || deadline - node.clock.now() <= pause) {
          finish(timeout.aborted ? "deadline" : "failed");
          node.log("call result not delivered");
          return;
        }
        await delay(pause, undefined, { signal: active }).catch(() => {});
        if (active.aborted) return;
      }
    }
  }

  async function forward({ call_id, route, method, deadline_unix_ms, request }: Call) {
    const localNow = Date.now();
    const remaining = deadline_unix_ms - node.clock.now(localNow);
    const generation = trace?.current ?? 0;
    const started = performance.now();
    const observed = (reason?: string, size?: number) =>
      trace?.rpc(call_id, method, generation, Math.round(performance.now() - started), reason, size);
    if (remaining <= 0) return observed("expired_before_dispatch");
    const deliver = (value: NodeResult) => post(value, deadline_unix_ms, generation, method);
    const service = method.startsWith("dokod.agent") ? agent
      : method === "dokod.workspace.v1.WorkspaceService/PutFile" ? putFile
      : method === "dokod.workspace.v1.WorkspaceService/PutUntouchedFile" ? putUntouchedFile : workspace;
    if (service.running >= service.limit) {
      observed("concurrency_limit");
      return deliver({ call_id, route, code: "ERROR", failure: { code: "ERROR_CODE_BUSY" }, errmsg: "Too many calls in progress" });
    }
    service.running++;
    let result: ComponentReply;
    let cause: string | undefined;
    try {
      // Component deadlines are local. Result delivery still uses the server deadline.
      result = await node.execute({ method, deadline_unix_ms: localNow + remaining, request });
    } catch (error) {
      cause = failure(error);
      result = { error: "ERROR_CODE_INTERNAL", message: describe(error) };
    } finally {
      service.running--;
    }
    // A delivered reply can itself be a refusal. Do not record request or reply data.
    const refusal = (result.reply as { failure?: { code?: unknown } } | undefined)?.failure;
    const code = result.connectCode ?? result.error ?? refusal?.code;
    observed(cause ?? (code || refusal ? rpcCode(code) : undefined), uploadedBytes(method, result.reply));
    if (result.connectCode) return deliver({ call_id, route, code: "CONNECT_ERROR", connect_code: result.connectCode, errmsg: result.message });
    return deliver(result.error
      ? { call_id, route, code: "ERROR", failure: { code: result.error }, errmsg: result.message }
      : { call_id, route, code: "OK", reply: result.reply });
  }

  for (;;) {
    active.throwIfAborted();
    let reason: Extract<NodeFrame, { type: "close" }>["reason"] | undefined;
    let frames: AsyncGenerator<NodeFrame> | undefined;
    try {
      trace?.begin();
      frames = await node.open(active);
      if (trace) trace.cause = "missing_snapshot";
      const first = await frames.next();
      if (first.done || first.value.type !== "snapshot")
        throw new ControlError("UNAVAILABLE", "Node channel opened without a snapshot");
      active.throwIfAborted();
      trace?.received(false);
      if (trace) trace.cause = "snapshot";
      await node.snapshot(first.value.configuration);
      if (trace) trace.cause = undefined;
      trace?.connected(first.value.connection_id);
      node.record("connected");
      backoff = 1000;
      for await (const frame of frames) {
        trace?.received(frame.type === "noop");
        if (frame.type === "close") { reason = frame.reason; break; }
        if (frame.type === "turn_activity") node.turnActivity();
        if (frame.type === "call") void forward(frame);
      }
    } catch (error) {
      active.throwIfAborted();
      if (!isTransientControlError(error)) {
        trace?.lost(error instanceof NodeError ? "rejected" : trace?.cause ?? "unknown");
        throw error;
      }
      const wait = jitter(backoff);
      trace?.lost(trace.cause ?? "eof", wait);
      node.record("disconnected", describe(error));
      await delay(wait, undefined, { signal: active });
      backoff = Math.min(backoff * 2, reconnectCap);
      continue;
    } finally {
      await frames?.return(undefined);
    }
    active.throwIfAborted();
    switch (reason) {
    // A rotation keeps this node's directory record until the next stream
    // replaces it: reconnect at once. Lifetimes keep the spread of the
    // opens, so there is no herd to break up.
    case "lifetime": trace?.lost("lifetime", 0); break;
    case "shutdown": {
      const wait = jitter(5000);
      trace?.lost("shutdown", wait);
      node.record("disconnected", "dokod server is restarting");
      await delay(wait, undefined, { signal: active });
      break;
    }
    // A revoked stream can mean a credential rotation or deletion.
    // Re-open to obtain the authenticated account's definitive outcome.
    case "revoked":
      trace?.lost("revoked", 0);
      node.record("disconnected", "Confirming Computer registration");
      break;
    default:
      // An ordinary stream end reconnects without restarting the component.
      const wait = jitter(backoff);
      trace?.lost("eof", wait);
      node.record("disconnected", "dokod connection ended");
      await delay(wait, undefined, { signal: active });
      backoff = Math.min(backoff * 2, reconnectCap);
    }
  }
}
