import type { vmRecord } from "./diagnostic-fields.js";

// A break this short is a network flap that ends by itself.
const offlineAfterMs = 15_000;

const causes: Record<string, "server" | "network"> = {
  shutdown: "server", http: "server",
  request: "network", open_timeout: "network", idle: "network", read: "network", eof: "network", content_type: "network",
};

// Hands out what dokod counts about a local Computer, in the form
// `POST /v1/local-computers/{id}/report` takes. Nothing is kept or sent again.
export class Telemetry {
  report?: (fact: object) => void;
  private open = false;
  private lastFrame = 0;
  private outage?: { since: number; reason?: string; slept: boolean };
  // Undefined until the power monitor says anything.
  private asleep?: boolean;
  private slept = false;

  constructor(private readonly now: () => number = Date.now) {}

  // Other lines also arrive while the Mac sleeps with its network up.
  power(line: string) {
    if (line === "unavailable") this.asleep = undefined;
    else if (line === "wake" || line.startsWith("initial ")) this.asleep = false;
    else if (line === "sleep") {
      this.asleep = this.slept = true;
      if (this.outage) this.outage.slept = true;
    }
  }

  received() {
    this.lastFrame = this.now();
    this.slept = this.asleep ?? false;
  }

  lost(reason: string) {
    // Before the first connection of this run there is nothing to come back from.
    if (!this.open) return;
    // A sleeping Mac and a silent stream notice the break long after it happened.
    this.outage ??= { since: this.slept || reason === "idle" ? this.lastFrame : this.now(), slept: this.slept };
    // A rotation opens the next stream at once. Only its failure is a break.
    if (reason !== "lifetime" && reason !== "revoked") this.outage.reason ??= reason;
  }

  connected() {
    const outage = this.outage;
    this.outage = undefined;
    this.open = true;
    if (!outage) return;
    const offline_ms = this.now() - outage.since;
    if (offline_ms <= offlineAfterMs) return;
    const reason = outage.slept ? "sleep" : this.asleep === undefined ? "unknown" : causes[outage.reason ?? ""] ?? "unknown";
    this.report?.({ offline: { offline_ms, reason } });
  }

  vm(record: NonNullable<ReturnType<typeof vmRecord>>) {
    const { event, step, cause, duration_ms, prepare_ms, boot_ms, agent_ready_ms, uptime_ms, memory_mb, memory_limit_mb } =
      record as Record<string, number | string | undefined>;
    if (event === "vm.ready" || (event === "vm.stopped" && step))
      this.report?.({ vm_start: { failed_step: step, total_ms: duration_ms, prepare_ms, boot_ms, agent_ready_ms } });
    else if (event === "vm.stopped" && uptime_ms !== undefined)
      this.report?.({ vm_stop: { reason: cause, uptime_ms, memory_mb, memory_limit_mb } });
  }
}
