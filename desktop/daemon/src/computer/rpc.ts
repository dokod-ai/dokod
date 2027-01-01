import { request } from "node:http";
import { rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import type { ComponentCall, ComponentReply } from "../node-channel.js";
import { failure, rpcCode } from "../diagnostic-fields.js";
import type { DaemonLog } from "../log.js";
import { runChild, supervise, untilStopped, type Program } from "../service-process.js";

// A unary Connect request on a private socket. The daemon supplies the local
// gateway port for environment updates. Never pass the node return route.
export function connectRPC(socketPath: string, call: ComponentCall, signal: AbortSignal, gatewayPort?: number): Promise<ComponentReply> {
  const timeout = call.deadline_unix_ms - Date.now();
  if (timeout <= 0) return Promise.reject(new Error("RPC deadline exceeded"));
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath, path: "/" + call.method, method: "POST", agent: false,
      headers: { "Content-Type": "application/json", "Connect-Protocol-Version": "1", "Connect-Timeout-Ms": timeout,
        ...(gatewayPort ? { "Dokod-Gateway-Port": gatewayPort } : {}) },
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    }, async res => {
      try {
        res.setEncoding("utf8");
        let body = "";
        for await (const chunk of res) body += chunk;
        if (res.statusCode === 404 && !res.headers["content-type"]?.includes("json")) return resolve({ error: "ERROR_CODE_UNSUPPORTED" });
        const value = JSON.parse(body);
        if (res.statusCode === 200) resolve({ reply: value });
        else if (typeof value.code === "string") resolve({ connectCode: value.code, message: value.message });
        else resolve({ error: "ERROR_CODE_INTERNAL", message: value.message });
      } catch (error) { reject(error); }
    });
    req.on("error", reject);
    req.end(JSON.stringify(call.request ?? {}));
  });
}

export class RPCService {
  private active?: AbortSignal;

  constructor(readonly service: string, readonly socket: string, private readonly probe = service + "/Describe") {}

  call(call: ComponentCall, gatewayPort?: number): Promise<ComponentReply> {
    if (!this.active) return Promise.resolve({ error: "ERROR_CODE_BUSY", message: "Service is not ready" });
    return connectRPC(this.socket, call, this.active, gatewayPort);
  }

  start(program: Program, log: DaemonLog, signal: AbortSignal, changed: (value: boolean) => void) {
    return supervise(program.name, log, signal, async ready => {
      // A crash can leave the pathname behind in this run's private directory.
      await rm(this.socket, { force: true });
      await runChild(program, log, signal, async (child, active) => {
        program.input?.(child.stdin, active);
        log.capture(program.name, child.stdout);
        const deadline = Date.now() + 20_000;
        let refusal: string | undefined;
        for (;;) {
          try {
            const result = await connectRPC(this.socket,
              { method: this.probe, request: {}, deadline_unix_ms: deadline }, active);
            if (result.error || result.connectCode) {
              refusal = rpcCode(result.error ?? result.connectCode);
              throw new Error(this.probe + " failed");
            }
            break;
          } catch (error) {
            active.throwIfAborted();
            if ((error as NodeJS.ErrnoException).code !== "ENOENT" || Date.now() >= deadline) {
              log.component({ event: "component.probe_failed", component: program.name,
                reason: refusal ?? failure(error) });
              throw error;
            }
            await delay(50, undefined, { signal: active });
          }
        }
        this.active = active;
        ready();
        changed(true);
        try { await untilStopped(active); }
        finally { this.active = undefined; changed(false); }
      });
    });
  }
}
