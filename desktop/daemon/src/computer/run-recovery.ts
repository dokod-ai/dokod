import { rpcCode } from "../diagnostic-fields.js";
import type { DaemonLog } from "../log.js";
import type { ComponentReply } from "../node-channel.js";
import { NodeError } from "../node-transport.js";

type Host = { gone: AbortController; busy: boolean; checked: boolean; failedStarts: number; unanswered: boolean };

const maxFailedStarts = 3;

// A new Agent host starts with its VM stopped. A Run the previous one left
// open ends only when the VM's Journal reports it. Recover even if Desktop
// never opens. Ask dokod once per host, then start the VM if it is owed
// an end. No command is created or replayed here.
//
// The VM also stops when idle, and an undelivered report does not keep it busy.
// So an outage can leave a report behind in a stopped VM: check again after one.
export class RunRecovery {
  // The current host, until its VM has failed to start too often.
  private host?: Host;
  private connected = false;

  constructor(
    private readonly hasUnsettledRuns: (signal: AbortSignal) => Promise<boolean>,
    private readonly vm: { prewarm(): Promise<ComponentReply>; status(): Promise<ComponentReply> },
    private readonly log: DaemonLog,
  ) {}

  hostChanged(ready: boolean) {
    this.host?.gone.abort();
    this.host = ready ? { gone: new AbortController(), busy: false, checked: false, failedStarts: 0, unanswered: false } : undefined;
    void this.check(false);
  }

  // Every opened stream reports connected. It is the only retry of a check
  // that failed, so an outage or an older Server needs no timer of its own.
  // A normal rotation never reports disconnected in between.
  channelChanged(connected: boolean) {
    const reconnected = connected && !this.connected;
    this.connected = connected;
    void this.check(reconnected);
  }

  private async check(reconnected: boolean) {
    const host = this.host;
    if (!host || host.busy || !this.connected || (host.checked && !reconnected)) return;
    host.busy = true;
    if (!host.checked || await this.stopped()) host.checked = await this.recover(host);
    host.busy = false;
  }

  // Status never starts the VM. A running one delivers its own reports.
  private async stopped() {
    const { reply } = await this.vm.status().catch((): ComponentReply => ({}));
    const state = (reply as { state?: unknown } | undefined)?.state;
    return state === "STATE_STOPPED" || state === "STATE_STOPPING" || state === "STATE_FAILED";
  }

  // Whether dokod's question is answered and, if needed, the VM started.
  private async recover(host: Host) {
    const { signal } = host.gone;
    let unsettled;
    try {
      unsettled = await this.hasUnsettledRuns(AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    } catch (error) {
      // Streams reopen every minute. Record only the first refusal.
      if (!signal.aborted && !host.unanswered)
        this.record({ outcome: "unanswered", reason: error instanceof NodeError ? rpcCode(error.reason) : "unavailable" });
      host.unanswered = true;
      return false;
    }
    if (signal.aborted) return true;
    if (!unsettled) {
      this.record({ outcome: "not_needed" });
      return true;
    }
    const { error, connectCode } = await this.vm.prewarm().catch((): ComponentReply => ({ connectCode: "unavailable" }));
    if (signal.aborted) return true;
    if (!error && !connectCode) {
      this.record({ outcome: "started" });
      return true;
    }
    this.record({ outcome: "start_failed", reason: rpcCode(error ?? connectCode) });
    if (++host.failedStarts >= maxFailedStarts) this.host = undefined;
    return false;
  }

  private record(fields: Record<string, string>) {
    this.log.component({ event: "agent.recovery", component: "agent", ...fields });
  }
}
