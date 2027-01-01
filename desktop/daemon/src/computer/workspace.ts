import { EventEmitter, once } from "node:events";
import type { DaemonLog } from "../log.js";
import type { ComponentCall } from "../node-channel.js";
import { RPCService } from "./rpc.js";

const service = "dokod.workspace.v1.WorkspaceService";
const previewMethod = service + "/ApplyPreviewPorts";

// The snapshot's preview is already an ApplyPreviewPorts request. Only keep
// it until startup completes. Never replay an old snapshot after a live RPC.
export class WorkspaceService extends RPCService {
  private pending?: object;
  private workspaceReady = false;
  private ownerReady = false;
  private applying?: Promise<void>;

  private gatewayPort = 0;
  private channel?: AbortController;
  private readonly events = new EventEmitter();
  private initialized = false;
  private needsSync = true;

  constructor(socket: string, private log: DaemonLog, private signal: AbortSignal,
    private reportGateway: () => void, private environmentChanged?: (ready: boolean) => void) { super(service, socket); }

  // Only a new Computer run starts closed. The gateway restores its own
  // copy on child restart, and a channel drop does not retire the listener.
  async waitForFirstApply(signal: AbortSignal) {
    if (!this.initialized) await once(this.events, "applied", { signal });
    signal.throwIfAborted();
  }

  channelChanged(connected: boolean) {
    if (!connected) {
      this.channel?.abort();
      this.channel = undefined;
      this.needsSync = true;
      this.environmentChanged?.(false);
      return;
    }
    this.channel ??= new AbortController();
    if (this.gatewayPort && this.needsSync) this.reportGateway();
  }

  gatewayChanged(port: number) {
    this.gatewayPort = port;
    this.needsSync = true;
    if (!port) { this.environmentChanged?.(false); return; }
    this.events.emit("ready");
    if (this.channel) this.reportGateway();
  }

  changed(name: "workspace" | "owner", ready: boolean) {
    if (name === "workspace") {
      this.workspaceReady = ready;
      if (ready) this.events.emit("ready");
    } else this.ownerReady = ready;
    if (ready) this.restore();
  }

  snapshot(preview: object) {
    this.pending = preview;
    this.restore();
  }

  private restore() {
    if (!this.pending || !this.workspaceReady || !this.ownerReady || this.applying) return;
    const request = this.pending;
    this.pending = undefined;
    this.applying = super.call({ method: previewMethod, request, deadline_unix_ms: Date.now() + 10_000 })
      .then(result => {
        if (result.error || result.connectCode || (result.reply as { failure?: unknown })?.failure)
          this.log.write("workspace", "Preview update failed; waiting for the next snapshot");
      })
      .catch(error => this.log.error("workspace preview", error))
      .finally(() => {
        this.applying = undefined;
        this.restore();
      });
  }

  override async call(call: ComponentCall) {
    if (call.method === service + "/ApplyEnvironmentVariables") {
      // The channel can open before either child is listening. Only this RPC
      // needs both, and its node deadline already bounds the gateway update.
      const channel = this.channel;
      if (!channel) return { error: "ERROR_CODE_BUSY" };
      const signal = AbortSignal.any([this.signal, channel.signal, AbortSignal.timeout(Math.max(0, call.deadline_unix_ms - Date.now()))]);
      while (!this.workspaceReady || !this.gatewayPort) await once(this.events, "ready", { signal });
      signal.throwIfAborted();
      const request = { ...call.request as object, deadlineUnixMs: String(call.deadline_unix_ms) };
      const port = this.gatewayPort;
      const result = await super.call({ ...call, request }, port);
      if (!channel.signal.aborted && port === this.gatewayPort && result.reply && !(result.reply as { failure?: unknown }).failure) {
        this.needsSync = false;
        this.environmentChanged?.(true);
        this.initialized = true;
        this.events.emit("applied");
      }
      return result;
    }
    if (call.method === previewMethod) {
      this.pending = undefined;
      await this.applying;
    }
    return super.call(call);
  }
}
