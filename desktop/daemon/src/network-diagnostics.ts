import { randomBytes } from "node:crypto";
import { alias, rpcMethod, type gatewayRecord } from "./diagnostic-fields.js";
import { measure, PathMeasure } from "./path-measure.js";
import { diagnosticFetch, watchNetwork } from "./mac-fetch.js";
import { defaultEndpoints } from "./config.js";
import type { DaemonLog } from "./log.js";
import { Telemetry } from "./telemetry.js";

type Service = "workspace" | "agent" | "owner" | "gateway" | "published" | "session" | "environment";
type Sample = [mono: number, generation: number, lag: number, beats: number, rxAge: number | string, host: string, proxy: string];
type Outage = { since: number; incident?: string };
type Gateway = NonNullable<ReturnType<typeof gatewayRecord>>;
type Options = {
  now?: () => number;
  wall?: () => number;
  probe?: (url: URL, signal: AbortSignal) => Promise<object>;
};

const id = () => randomBytes(8).toString("hex");
const unknown = "unknown";
const slowRPCMs = 5000;

export class NetworkDiagnostics {
  private readonly run = id();
  private readonly now;
  private readonly timer;
  private readonly unwatch;
  private readonly started;
  private previousTick;
  private seq = 0;
  private incident?: string;
  private after?: NodeJS.Timeout;
  private static readonly nextProbe = new WeakMap<DaemonLog, number>();
  private latestSession?: string;
  private closed = false;
  private generation = 0;
  private opening = 0;
  private disconnected?: Outage;
  private connection?: string;
  private control = unknown;
  private ready: Partial<Record<Service, boolean>> = {};
  private down = new Map<Service, Outage>();
  private rx?: number;
  private heartbeat?: number;
  private tx?: number;
  private ack?: number;
  private beats = 0;
  private maxLag = 0;
  private samples: Sample[] = [];
  private limits = new Map<string, { since: number; count: number }>();
  private suppressed: Record<string, number> = {};
  private rotating?: { lifetime_ms: number | string; [field: string]: unknown };
  private host = unknown;
  private proxy = unknown;
  private power = unknown;
  path?: PathMeasure;
  readonly telemetry;
  cause?: "missing_snapshot" | "snapshot" | "request" | "open_timeout" | "idle" | "http" | "content_type" | "read" | "invalid_frame" | "oversize";

  constructor(private log: DaemonLog, private origin: string, private signal: AbortSignal, private options: Options = {}) {
    this.now = options.now ?? (() => Math.round(performance.now()));
    this.telemetry = new Telemetry(options.wall);
    this.started = this.previousTick = this.now();
    this.timer = setInterval(() => this.tick(), 2000).unref();
    log.onComponent = record => {
      this.emit(record.event, record, record.event + (record.stage ?? record.component ?? ""));
      this.telemetry.vm(record);
    };
    log.onGateway = record => this.gateway(record);
    this.emit("start", this.state());
    this.unwatch = watchNetwork(line => this.hostEvent(line));
  }

  close() {
    this.closed = true;
    this.unwatch?.();
    clearInterval(this.timer);
    clearTimeout(this.after);
    this.log.onGateway = undefined;
    this.log.onComponent = undefined;
    this.rotationFailed();
    if (this.incident) this.emit("after", { ...this.state(), truncated: true });
    this.emit("end", this.state());
    this.log.flushNetwork?.();
  }

  private emit(event: string, fields: object = {}, limitKey = event) {
    const mono_ms = this.now();
    let window = this.limits.get(limitKey);
    if (!window || mono_ms - window.since >= 10000) {
      window = { since: mono_ms, count: 0 };
      this.limits.set(limitKey, window);
    }
    if (++window.count > 6) { this.suppressed[event] = (this.suppressed[event] ?? 0) + 1; return; }
    const value = { event, run: this.run, seq: ++this.seq, incident: this.incident, mono_ms,
      generation: this.generation, connection: this.connection,
      suppressed: Object.keys(this.suppressed).length ? this.suppressed : undefined, ...fields };
    this.suppressed = {};
    this.log.network(JSON.stringify(value));
  }

  private age(time?: number) { return time === undefined ? unknown : this.now() - time; }

  private state() {
    return { control: this.control, host: this.host, proxy: this.proxy, power: this.power,
      agent: unknown, gateway: unknown, workspace: unknown, owner: unknown, published: unknown, session: unknown, environment: unknown,
      ...this.ready, rx_age_ms: this.age(this.rx), heartbeat_age_ms: this.age(this.heartbeat),
      heartbeats: this.beats, post_age_ms: this.age(this.tx), ack_age_ms: this.age(this.ack), loop_max_ms: this.maxLag };
  }

  hostEvent(line: string) {
    if (this.closed) return;
    if (line === "sleep" || line === "wake") {
      this.power = line;
      this.telemetry.power(line === "sleep" ? line : "awake");
    } else if (line === "unavailable") {
      this.host = this.proxy = this.power = unknown;
      this.telemetry.power("unknown");
    } else {
      const match = /^(initial|interface|route|proxy) (v4|v6|dual|none|unknown) (configured|off|unknown)$/.exec(line);
      if (!match) return;
      this.host = match[2];
      this.proxy = match[3];
      line = match[1];
      if (line === "initial") this.telemetry.power("awake");
    }
    this.emit(line, { host: this.host, proxy: this.proxy, power: this.power });
  }

  tick() {
    const now = this.now();
    const lag = Math.max(0, now - this.previousTick - 2000);
    this.previousTick = now;
    this.maxLag = Math.max(this.maxLag, lag);
    if (lag >= 1000) this.emit("loop_delay", { lag_ms: lag });
    if (now - (this.samples.at(-1)?.[0] ?? this.started) >= 30000) this.sample();
  }

  sample() {
    const now = this.now();
    this.samples = this.samples.filter(row => now - row[0] < 300000).slice(-9);
    this.samples.push([now, this.generation, this.maxLag, this.beats, this.age(this.rx), this.host, this.proxy]);
    this.emit("sample", this.state());
    this.maxLag = 0;
  }

  begin() {
    this.generation++;
    this.opening = this.now();
    this.connection = this.cause = undefined;
    this.rx = this.heartbeat = undefined;
    this.beats = 0;
    this.path = new PathMeasure();
    this.control = "opening";
    if (!this.rotating) this.emit("opening");
  }

  received(noop: boolean) {
    this.rx = this.now();
    this.telemetry.received();
    if (noop) { this.heartbeat = this.rx; this.beats++; }
  }

  posting() { this.tx = this.now(); }

  rpc(call: string, method: string, generation: number, duration_ms: number, reason?: string, size_bytes?: number) {
    if (!reason && duration_ms < slowRPCMs) return;
    this.emit(reason ? "rpc.failed" : "rpc.slow", { call: alias(call), method: rpcMethod(method), call_generation: generation, duration_ms, reason, size_bytes });
  }

  result(call: string, generation: number, outcome: "ack" | "deadline" | "no_caller" | "failed",
    method: string, duration_ms: number, attempts: number, reason?: string) {
    if (outcome === "ack") this.ack = this.now();
    if (outcome !== "ack" || generation !== this.generation || duration_ms >= slowRPCMs || attempts > 1)
      this.emit("result", { call: alias(call), call_generation: generation, outcome, method: rpcMethod(method), duration_ms, attempts, reason });
  }

  registration(path: PathMeasure, failed: boolean) {
    if (failed) this.fault("registration");
    this.emit("registration", { failed, path: path.summary() });
  }

  get current() { return this.generation; }

  connected(connection: unknown) {
    this.connection = alias(connection);
    this.control = "connected";
    this.telemetry.connected();
    const opened = { path: this.path?.summary(), incident: this.disconnected?.incident ?? this.incident,
      open_ms: this.age(this.opening), reconnect_ms: this.age(this.disconnected?.since) };
    // The Server ends every stream after about a minute. One line is enough
    // when the next stream opens at once.
    if (this.rotating) this.emit("rotated", { ...opened, lifetime_ms: this.rotating.lifetime_ms });
    else this.emit("connected", { ...this.state(), ...opened });
    this.disconnected = this.rotating = undefined;
  }

  // The stream after a rotation did not open: record the end it follows.
  private rotationFailed() {
    const closed = this.rotating;
    this.rotating = undefined;
    if (closed) this.emit("closed", closed);
  }

  lost(reason: string, retry_ms?: number) {
    this.rotationFailed();
    this.telemetry.lost(reason);
    const planned = reason === "lifetime" || reason === "revoked";
    if (!planned) this.fault("control");
    this.disconnected ??= { since: this.now() };
    this.disconnected.incident ??= this.incident;
    this.control = "disconnected";
    const closed = { ...this.state(), path: this.path?.summary(), reason, retry_ms, lifetime_ms: this.age(this.opening) };
    if (reason === "lifetime")
      this.rotating = { mono_ms: this.now(), generation: this.generation, connection: this.connection, incident: this.incident, ...closed };
    else this.emit("closed", closed);
  }

  service(name: Service, ready: boolean) {
    if (this.ready[name] === ready) return;
    if (!ready && name === "gateway") {
      this.latestSession = undefined;
      if (this.ready.session) this.service("session", false);
    }
    this.ready[name] = ready;
    const prior = this.down.get(name);
    this.emit("service", { name, ready, incident: prior?.incident ?? this.incident,
      down_ms: this.age(prior?.since), since_start_ms: this.age(this.started) }, name + ready);
    if (ready) this.down.delete(name);
    else this.down.set(name, { since: this.now(), incident: this.incident });
  }

  private gateway(record: Gateway) {
    const event = record.event;
    if (event === "runtime.carrier.keepalive.unanswered" || event === "sandbox.exec.yamux.accept.failed" ||
        event === "command_gateway.session.closed")
      this.fault("carrier");
    if (event === "command_gateway.session.closed" && (!this.latestSession || this.latestSession === record.conn_id))
      this.service("session", false);
    if (event === "command_gateway.session.opened") {
      this.latestSession = record.conn_id;
      this.service("session", true);
    }
    this.emit(event, record);
  }

  fault(trigger: "control" | "carrier" | "registration") {
    if (this.signal.aborted || this.closed || this.incident) return;
    const limited = this.now() < (NetworkDiagnostics.nextProbe.get(this.log) ?? 0);
    const incident = this.incident = id();
    const generation = this.generation;
    this.emit("before", { trigger, limited, ...this.state(), samples: this.samples.filter(row => this.now() - row[0] < 300000) });
    this.after = setTimeout(() => {
      if (!this.closed) this.emit("after", this.state());
      this.incident = undefined;
    }, 30000).unref();
    if (limited) return;
    NetworkDiagnostics.nextProbe.set(this.log, this.now() + 60000);
    setImmediate(() => {
      if (this.signal.aborted) return;
      const signal = AbortSignal.any([this.signal, AbortSignal.timeout(6000)]);
      const probe = this.options.probe ?? ((url, active) => measure(diagnosticFetch, url, active));
      const run = async (target: string, url: string) => {
        try {
          const data = await probe(new URL(url), signal);
          this.emit("probe", { incident, trigger_generation: generation, target, ...data });
        } catch {
          this.emit("probe", { incident, trigger_generation: generation, target, reason: unknown });
        }
      };
      if (this.origin.startsWith("https://")) void run("entry", this.origin + "/web-config.json");
      else this.emit("probe", { target: "entry", reason: unknown });
      if (this.origin === defaultEndpoints.appOrigin && defaultEndpoints.diagnosticsProbeUrl) {
        void run("comparison", defaultEndpoints.diagnosticsProbeUrl);
      } else {
        this.emit("probe", { target: "comparison", reason: unknown });
      }
    });
  }
}
