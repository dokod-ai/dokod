// One authenticated node channel and its native gateway share the issuer's
// time. Samples stay in memory and advance independently of wall clock edits.
export class ServerClock {
  private origin?: number;
  private gateway?: NodeJS.WritableStream;

  now(localNow = Date.now()) {
    return this.origin === undefined ? localNow : Math.floor(this.origin + performance.now());
  }

  update(serverUnixMs: number | undefined, received: number) {
    if (serverUnixMs === undefined || !Number.isSafeInteger(serverUnixMs) || serverUnixMs <= 0) return;
    // A queued heartbeat must not make an expired call eligible again.
    this.origin = Math.max(this.origin ?? -Infinity, serverUnixMs - received);
    this.send();
  }

  attach(stream: NodeJS.WritableStream, active: AbortSignal) {
    this.gateway = stream;
    active.addEventListener("abort", () => { this.gateway = undefined; }, { once: true });
    this.send();
  }

  private send() {
    if (this.origin !== undefined && this.gateway)
      this.gateway.write(JSON.stringify({ serverUnixMs: this.now() }) + "\n");
  }
}
