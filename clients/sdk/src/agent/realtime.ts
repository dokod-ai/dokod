import type {
  RealtimeConnection,
  RealtimeConnectionFactory,
  RealtimeHintName,
  RealtimeHints,
  RealtimeHintSubscription,
} from "./realtime-contract.js";
import {
  realtimeEvents,
  realtimeHintReaders,
  type ConversationChanged,
  type RealtimeEventPayloads,
} from "./realtime-events.generated.js";

import type { PushedChangesPage } from "./models.js";
import {
  conversationChangesPage,
  tryParseConversationCursor,
} from "./conversation-change.js";
import { DokodRequestError, DokodServerError, type DokodErrorReason } from "../transport/errors.js";

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const HEX_BYTES = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

function sha256Hex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += HEX_BYTES[bytes[i]!]!;
  return out;
}

type Assembly = {
  threadId: string;
  afterCursor: string;
  throughCursor: string;
  contentHash: string;
  parts: (Uint8Array | undefined)[];
  byteLength: number;
  timer: ReturnType<typeof setTimeout>;
  ready: Promise<PushedChangesPage>;
  resolve: (page: Promise<PushedChangesPage>) => void;
  reject: (error: Error) => void;
  recoveryReported: boolean;
};
function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
const INITIAL_READY_RECOVERY_THRESHOLD_MS = 5_000;
const ENDPOINT_RETRY_INITIAL_DELAY_MS = 1_000;
const ENDPOINT_RETRY_MAX_DELAY_MS = 15_000;
const ENDPOINT_RETRY_FACTOR = 1.5;
/** Shortest spacing between two HTTP recoveries of one scope (the connection, or one Thread). */
const REALTIME_RECOVERY_MIN_INTERVAL_MS = 5_000;
/** Tiered reconnect recovery delays (ms): Tier 0 active router, Tier 1 thread/task/workspace metadata, Tier 2 secondary panels/account. */
const RECOVERY_TIER_DELAYS_MS = [0, 150, 400] as const;
const TIER1_HINTS = new Set<RealtimeHintName>([
  "dokod.thread.changed",
  "dokod.workspace.git_summary.changed",
  "dokod.task.pull_requests.changed",
  "dokod.task.subtask.changed",
  "dokod.thread.run.outputs.changed",
]);
const NON_RETRYABLE_ENDPOINT_REASONS: ReadonlySet<string> = new Set<DokodErrorReason>([
  "UNAUTHENTICATED",
  "PERMISSION_DENIED",
]);

function isNonRetryableEndpointError(error: unknown): boolean {
  if (error instanceof DokodServerError) {
    return (
      NON_RETRYABLE_ENDPOINT_REASONS.has(error.reason) ||
      error.status === 401 ||
      error.status === 403
    );
  }
  if (error instanceof DokodRequestError) {
    return error.status === 401 || error.status === 403;
  }
  if (error && typeof error === "object") {
    const candidate = error as { status?: unknown; reason?: unknown; code?: unknown };
    if (candidate.status === 401 || candidate.status === 403) return true;
    if (typeof candidate.reason === "string" && NON_RETRYABLE_ENDPOINT_REASONS.has(candidate.reason)) {
      return true;
    }
    if (typeof candidate.code === "string" && NON_RETRYABLE_ENDPOINT_REASONS.has(candidate.code)) {
      return true;
    }
  }
  return false;
}

function stateIndicatesInterruption(state: string): boolean {
  const normalized = state.trim().toLowerCase();
  return (
    normalized === "reconnecting" ||
    normalized === "disconnected" ||
    normalized === "closed" ||
    normalized === "error" ||
    normalized.includes("reconnect") ||
    normalized.includes("disconnect") ||
    normalized.includes("error") ||
    normalized.includes("fail")
  );
}

const text = (value: unknown): value is string => typeof value === "string" && value !== "";

/**
 * Reads each hint's protojson payload using the descriptor-generated readers
 * in realtime-events.generated.ts. A payload a reader rejects is null so the
 * page reads the resource again over HTTP. The mapped type fails to compile if
 * realtime-events.generated.ts and RealtimeHints diverge.
 */
const hintReaders: {
  [N in RealtimeHintName]: (payload: RealtimeEventPayloads[N]) => RealtimeHints[N] | null;
} = realtimeHintReaders;
const hintNames = Object.keys(hintReaders) as RealtimeHintName[];
/** The delivery scope the realtime service stamps for an event's audience. */
const deliveryScope = (name: keyof typeof realtimeEvents) =>
  realtimeEvents[name].audience === "owner" ? "user" : "user_device";

export interface AgentRealtimeOptions {
  /**
   * Maximum safe silence between inbound socket frames (in ms) before the
   * transport route lease may have lapsed (for example, below 3x the declared
   * heartbeat interval). Any observed inter-frame gap at or above this
   * threshold latches `hasDeliveryGap()` until acknowledged or reconnected.
   */
  readonly deliveryGapAfterMs?: number;
  /** Optional monotonic clock for testing (defaults to `performance.now()` / `Date.now()`). */
  readonly monotonicNow?: () => number;
  /**
   * Invoked once when an inbound frame arrives after an inter-frame silence
   * >= `deliveryGapAfterMs` (for example a late pong reviving a lapsed route).
   */
  readonly onDeliveryGap?: () => void;
}

/** Single Account socket; body delivery is separately leased to a browser client. */
export class AgentRealtime {
  private readonly lifetime = new AbortController();
  private socket: RealtimeConnection | null = null;
  private releases: (() => void)[] = [];
  private started = false;
  private startedAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private endpointRetryAttempt = 0;
  private readonly recoveries = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> | null }>();
  private readonly recoveryStaggerTimers = new Set<ReturnType<typeof setTimeout>>();
  private hasConnected = false;
  private ready = false;
  private needsRecoveryOnReady = false;
  private lastActivityAt = 0;
  private lastActivityMono: number | null = null;
  private deliveryGapDetected = false;
  private generation = 0;
  private connectAttempt = 0;
  private callbacks: {
    onChanges: (pages: PushedChangesPage[]) => void;
    onRecovery: (threadId?: string) => void;
    onState: (state: string) => void;
  } | null = null;
  private readonly assemblies = new Map<string, Assembly>();
  private readonly pendingDeliveries = new Set<Assembly>();
  private readonly deliveries = new Map<string, Promise<void>>();
  private bufferedBytes = 0;
  private readonly hints = new Map<RealtimeHintName, Set<RealtimeHintSubscription<never>>>();
  private readonly deliveryGapListeners = new Set<() => void>();
  constructor(
    private readonly port: {
      endpoint(signal: AbortSignal): Promise<{ url: string; tenantId: string }>;
    },
    private readonly accountId: string,
    readonly clientId: string,
    private readonly createConnection: RealtimeConnectionFactory,
    private readonly options?: AgentRealtimeOptions,
  ) {}
  get isReady(): boolean {
    return this.ready;
  }
  /** True while a connection attempt is open or a retry is scheduled; false once a refused endpoint ended retrying. */
  get isConnecting(): boolean {
    return !this.lifetime.signal.aborted && !this.ready && (this.started || this.retryTimer !== null);
  }
  get lastInboundActivityAt(): number {
    return this.lastActivityAt;
  }
  private monoNow(): number {
    return this.options?.monotonicNow?.() ?? (typeof performance < "u" ? performance.now() : Date.now());
  }
  private silentMs(wall = Date.now(), mono = this.monoNow()): number {
    return this.lastActivityAt > 0 && this.lastActivityMono !== null
      ? Math.max(mono - this.lastActivityMono, wall - this.lastActivityAt)
      : 0;
  }
  private recordInboundActivity(nowWall?: number): void {
    if (this.lifetime.signal.aborted) return;
    const wall = nowWall ?? Date.now();
    const mono = this.monoNow();
    const gapMs = this.options?.deliveryGapAfterMs;
    const crossed = Boolean(this.ready && gapMs && gapMs > 0 && this.silentMs(wall, mono) >= gapMs);
    const newlyDetected = crossed && !this.deliveryGapDetected;
    if (crossed) this.deliveryGapDetected = true;
    this.lastActivityAt = wall;
    this.lastActivityMono = mono;
    if (newlyDetected) {
      this.options?.onDeliveryGap?.();
      for (const listener of [...this.deliveryGapListeners]) {
        if (this.lifetime.signal.aborted) return;
        listener();
      }
    }
  }
  /** Records observed socket activity (including transport heartbeats/pongs). */
  noteConnectionActivity(now?: number): void {
    this.recordInboundActivity(now);
  }
  /**
   * Returns true if an inter-frame silence >= `deliveryGapAfterMs` was observed
   * (including when a later pong revived a lapsed route) and has not yet been
   * acknowledged by HTTP recovery or a full reconnect, or if the current silence
   * already meets or exceeds the threshold.
   */
  hasDeliveryGap(gapAfterMs?: number): boolean {
    if (this.deliveryGapDetected) return true;
    const threshold = gapAfterMs ?? this.options?.deliveryGapAfterMs;
    return Boolean(this.ready && threshold && threshold > 0 && this.silentMs() >= threshold);
  }
  /** Clears the latched delivery-gap flag once the consumer has scheduled HTTP recovery. */
  acknowledgeDeliveryGap(): void {
    this.deliveryGapDetected = false;
  }
  /** Subscribes to live delivery-gap detections (e.g. a late pong after background sleep). */
  onDeliveryGap(listener: () => void): () => void {
    this.deliveryGapListeners.add(listener);
    return () => this.deliveryGapListeners.delete(listener);
  }
  /**
   * Returns true when the socket is protocol-ready, has no pending recovery
   * gap, and (when `staleAfterMs` is given) has observed inbound activity
   * within that window.
   */
  isHealthy(staleAfterMs?: number): boolean {
    if (this.lifetime.signal.aborted || !this.ready || this.needsRecoveryOnReady) return false;
    return !(staleAfterMs && staleAfterMs > 0 && this.silentMs() >= staleAfterMs);
  }
  /**
   * Subscribes to one hint, before or after start. Returns the release. A
   * subscription rereads after the connection recovers, since hints sent
   * while it was down are not replayed.
   */
  on<N extends RealtimeHintName>(name: N, subscription: RealtimeHintSubscription<N>): () => void {
    const subscriptions = this.hints.get(name) ?? new Set();
    this.hints.set(name, subscriptions);
    const held = subscription as unknown as RealtimeHintSubscription<never>;
    subscriptions.add(held);
    return () => subscriptions.delete(held);
  }
  /**
   * Connects the account socket. onChanges receives the observed Threads'
   * conversation change pages in cursor order; onRecovery asks the page to read
   * a Thread (or, without one, everything it shows) back over HTTP.
   */
  start(
    onChanges: (pages: PushedChangesPage[]) => void,
    onRecovery: (threadId?: string) => void,
    onState: (state: string) => void,
  ): void {
    if (this.lifetime.signal.aborted || this.started) return;
    this.clearRetryTimer();
    this.callbacks = { onChanges, onRecovery, onState };
    this.started = true;
    if (this.startedAt === 0) this.startedAt = Date.now();
    void this.connect(onChanges, onRecovery, onState);
  }
  /**
   * Forces an immediate reconnect cycle (for example after browser `online`
   * or returning from sleep/background), tearing down any potentially half-open
   * socket, cancelling retry backoff, and triggering full HTTP recovery once
   * the replacement socket becomes ready.
   */
  reconnect(): void {
    if (this.lifetime.signal.aborted || !this.callbacks) return;
    this.clearRetryTimer();
    this.clearRecoveryStaggerTimers();
    this.endpointRetryAttempt = 0;
    this.needsRecoveryOnReady = true;
    this.ready = false;
    this.clearAssemblies();
    this.teardownSocket();
    this.started = true;
    const { onChanges, onRecovery, onState } = this.callbacks;
    void this.connect(onChanges, onRecovery, onState);
  }
  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }
  private teardownSocket(): void {
    for (const release of this.releases) release();
    this.releases = [];
    this.socket?.close();
    this.socket = null;
    this.lastActivityAt = 0;
    this.lastActivityMono = null;
  }
  private scheduleConnectRetry(
    onChanges: (pages: PushedChangesPage[]) => void,
    onRecovery: (threadId?: string) => void,
    onState: (state: string) => void,
  ): void {
    if (this.lifetime.signal.aborted || this.started) return;
    this.clearRetryTimer();
    const delayMs = Math.min(
      ENDPOINT_RETRY_MAX_DELAY_MS,
      Math.round(
        ENDPOINT_RETRY_INITIAL_DELAY_MS *
          ENDPOINT_RETRY_FACTOR ** this.endpointRetryAttempt,
      ),
    );
    this.endpointRetryAttempt += 1;
    const timer = setTimeout(() => {
      if (this.retryTimer === timer) this.retryTimer = null;
      if (this.lifetime.signal.aborted || this.started) return;
      this.started = true;
      void this.connect(onChanges, onRecovery, onState);
    }, delayMs);
    this.retryTimer = timer;
    const unref = (timer as { unref?: () => void }).unref;
    if (typeof unref === "function") unref.call(timer);
  }
  /**
   * Runs a recovery now, or once when the interval since the previous recovery of the
   * same scope ends, so a flapping connection or a stream of unreadable pages becomes
   * at most one HTTP reread per scope and interval.
   */
  private throttleRecovery(scope: string, run: () => void): void {
    if (this.lifetime.signal.aborted) return;
    const now = Date.now();
    for (const [key, entry] of this.recoveries) {
      if (!entry.timer && now - entry.at >= REALTIME_RECOVERY_MIN_INTERVAL_MS) this.recoveries.delete(key);
    }
    const entry = this.recoveries.get(scope);
    if (!entry) {
      this.recoveries.set(scope, { at: now, timer: null });
      run();
      return;
    }
    if (entry.timer) return;
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (this.lifetime.signal.aborted) return;
      entry.at = Date.now();
      run();
    }, entry.at + REALTIME_RECOVERY_MIN_INTERVAL_MS - now);
    const unref = (entry.timer as { unref?: () => void }).unref;
    if (typeof unref === "function") unref.call(entry.timer);
  }
  private clearRecoveryStaggerTimers(): void {
    for (const timer of this.recoveryStaggerTimers) clearTimeout(timer);
    this.recoveryStaggerTimers.clear();
  }
  private rereadHints(): void {
    this.clearRecoveryStaggerTimers();
    const tierOf = (name: RealtimeHintName) =>
      name === "dokod.router.state.changed" ? 0 : TIER1_HINTS.has(name) ? 1 : 2;
    const run = (tier: number) => {
      for (const [name, subs] of this.hints) {
        if (tierOf(name) !== tier) continue;
        for (const sub of [...subs]) {
          if (this.lifetime.signal.aborted || !this.ready) return;
          sub.reread();
        }
      }
    };
    run(0);
    for (const tier of [1, 2] as const) {
      if (![...this.hints].some(([n, s]) => tierOf(n) === tier && s.size > 0)) continue;
      const timer = setTimeout(() => {
        this.recoveryStaggerTimers.delete(timer);
        run(tier);
      }, RECOVERY_TIER_DELAYS_MS[tier]);
      this.recoveryStaggerTimers.add(timer);
      (timer as { unref?: () => void }).unref?.();
    }
  }
  private async connect(
    onChanges: (pages: PushedChangesPage[]) => void,
    onRecovery: (threadId?: string) => void,
    onState: (state: string) => void,
  ): Promise<void> {
    const attempt = ++this.connectAttempt;
    try {
      const endpoint = await this.port.endpoint(this.lifetime.signal);
      if (this.lifetime.signal.aborted || attempt !== this.connectAttempt) return;
      const url = new URL(endpoint.url);
      if (
        url.protocol !== "wss:" ||
        url.username ||
        url.password ||
        !endpoint.tenantId
      )
        throw new Error("Invalid realtime endpoint");
      // The relay identifies browser clients by its deviceId protocol field.
      url.searchParams.set("deviceId", this.clientId);
      const socket = this.createConnection(url.href);
      this.socket = socket;
      // A Thread whose pushed pages cannot be used is read back over HTTP, at most once per interval.
      const recoverThread = (threadId?: string) =>
        this.throttleRecovery(`thread:${threadId ?? ""}`, () => onRecovery(threadId));
      const trusted = (payload: Record<string, unknown>, scope: string) => {
        const delivery = record(payload._wsDelivery);
        return (
          delivery?.tenant_id === endpoint.tenantId &&
          delivery.user_id === this.accountId &&
          delivery.device_id === this.clientId &&
          delivery.scope === scope
        );
      };
      this.releases.push(
        socket.on("dokod.thread.conversation.changed", (raw) => {
          if (!trusted(raw, deliveryScope("dokod.thread.conversation.changed"))) return;
          if (this.lifetime.signal.aborted) return;
          this.recordInboundActivity();
          // protojson omits empty strings and zero numbers.
          const payload = raw as ConversationChanged;
          const threadId = payload.threadId;
          const body = record(payload.part);
          const contentHash = body?.contentHash;
          const data = body?.data;
          const partCount = body?.count;
          const partIndex = body?.index ?? 0;
          const recover = () => recoverThread(text(threadId) ? threadId : undefined);
          const after = tryParseConversationCursor(payload.afterCursor, true);
          const through = tryParseConversationCursor(payload.throughCursor, true);
          // An omitted page, or one this SDK cannot read, is read back by cursor.
          if (
            !body ||
            !text(threadId) ||
            after === null ||
            through === null ||
            through <= after ||
            typeof data !== "string" ||
            typeof contentHash !== "string" ||
            !/^[a-f0-9]{64}$/.test(contentHash) ||
            !Number.isInteger(partCount) ||
            Number(partCount) < 1 ||
            Number(partCount) > 2048 ||
            !Number.isInteger(partIndex) ||
            Number(partIndex) < 0 ||
            Number(partIndex) >= Number(partCount) ||
            data.length > 12_000
          ) {
            recover();
            return;
          }
          const afterCursor = String(after);
          const throughCursor = String(through);
          const key = JSON.stringify([threadId, afterCursor, throughCursor, contentHash]);
          let assembly = this.assemblies.get(key);
          if (!assembly) {
            if (this.pendingDeliveries.size >= 128) {
              recover();
              return;
            }
            let resolve!: Assembly["resolve"], reject!: Assembly["reject"];
            const ready = new Promise<PushedChangesPage>((accept, fail) => {
              resolve = accept;
              reject = fail;
            });
            assembly = {
              ready,
              resolve,
              reject,
              recoveryReported: false,
              threadId,
              afterCursor,
              throughCursor,
              contentHash,
              byteLength: 0,
              parts: Array.from({ length: Number(partCount) }),
              timer: setTimeout(() => {
                this.discardAssembly(key);
                recover();
              }, 5000),
            };
            this.assemblies.set(key, assembly);
            this.pendingDeliveries.add(assembly);
            this.queueAssembly(
              assembly,
              this.generation,
              onChanges,
              recoverThread,
            );
          }
          if (assembly.parts.length !== Number(partCount)) {
            this.discardAssembly(key);
            recover();
            return;
          }
          try {
            const binary = atob(data);
            const part = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index++)
              part[index] = binary.charCodeAt(index);
            const previous = assembly.parts[Number(partIndex)];
            if (part.length > 8192) throw new Error("Realtime part is too large");
            if (previous) {
              if (
                previous.length !== part.length ||
                previous.some((value, index) => value !== part[index])
              )
                throw new Error("Realtime part changed on resend");
              return;
            }
            if (this.bufferedBytes + part.length > 32 * 1024 * 1024)
              throw new Error("Realtime buffer is full");
            assembly.parts[Number(partIndex)] = part;
            assembly.byteLength += part.length;
            this.bufferedBytes += part.length;
            if (assembly.parts.some((part) => part === undefined)) return;
            clearTimeout(assembly.timer);
            this.assemblies.delete(key);
            assembly.resolve(this.verifyAssembly(assembly));
          } catch {
            this.discardAssembly(key);
            recover();
          }
        }),
        ...hintNames.map((name) =>
          socket.on(name, (payload) => {
            if (this.lifetime.signal.aborted || !trusted(payload, deliveryScope(name))) return;
            this.recordInboundActivity();
            const subscriptions = this.hints.get(name);
            if (!subscriptions?.size) return;
            const read = hintReaders[name] as (payload: unknown) => unknown;
            const value = read(payload);
            for (const subscription of [...subscriptions]) {
              if (value === null) subscription.reread();
              else subscription.apply(value as never);
            }
          }),
        ),
        socket.onStateChange((state) => {
          if (this.lifetime.signal.aborted) return;
          if (stateIndicatesInterruption(state)) {
            this.ready = false;
            this.needsRecoveryOnReady = true;
          }
          onState(state);
        }),
        socket.onReadyChange((ready) => {
          if (this.lifetime.signal.aborted) return;
          this.ready = ready;
          if (ready) {
            this.lastActivityAt = Date.now();
            this.lastActivityMono = this.monoNow();
            this.endpointRetryAttempt = 0;
            const shouldRecover =
              this.hasConnected ||
              this.needsRecoveryOnReady ||
              this.deliveryGapDetected ||
              Date.now() - this.startedAt >= INITIAL_READY_RECOVERY_THRESHOLD_MS;
            this.hasConnected = true;
            this.needsRecoveryOnReady = false;
            this.deliveryGapDetected = false;
            onState("ready");
            if (this.lifetime.signal.aborted) return;
            if (shouldRecover) {
              this.throttleRecovery("connection", () => {
                onRecovery();
                if (this.lifetime.signal.aborted) return;
                this.rereadHints();
              });
            }
          } else {
            this.needsRecoveryOnReady = true;
            this.clearAssemblies();
          }
        }),
      );
      await socket.connect();
      if (this.lifetime.signal.aborted || attempt !== this.connectAttempt) return;
      this.endpointRetryAttempt = 0;
    } catch (error) {
      if (attempt !== this.connectAttempt) return;
      this.teardownSocket();
      this.ready = false;
      this.started = false;
      if (this.lifetime.signal.aborted) return;
      this.needsRecoveryOnReady = true;
      onState(error instanceof Error ? error.message : "Realtime connection unavailable");
      if (this.lifetime.signal.aborted || this.started) return;
      if (isNonRetryableEndpointError(error)) return;
      this.scheduleConnectRetry(onChanges, onRecovery, onState);
    }
  }
  private queueAssembly(
    assembly: Assembly,
    generation: number,
    onChanges: (pages: PushedChangesPage[]) => void,
    onRecovery: (threadId?: string) => void,
  ): void {
    // Reserve FIFO order on the first fragment, before assembly or hashing.
    // A small later body must not pass an earlier group that is still incomplete.
    // Observe rejection immediately, even while this result waits behind another.
    const verification = assembly.ready.then(
      (page) => ({ page, failed: false }),
      () => ({ page: null, failed: true }),
    );
    const previous =
      this.deliveries.get(assembly.threadId) ?? Promise.resolve();
    const delivery = previous
      .then(async () => {
        const result = await verification;
        if (this.lifetime.signal.aborted || generation !== this.generation)
          return;
        if (result.failed && !assembly.recoveryReported)
          onRecovery(assembly.threadId);
        else if (result.page) onChanges([result.page]);
      })
      .finally(() => {
        // A verified body waiting for its predecessor still occupies the budget.
        if (this.pendingDeliveries.delete(assembly))
          this.bufferedBytes -= assembly.byteLength;
        if (this.deliveries.get(assembly.threadId) === delivery)
          this.deliveries.delete(assembly.threadId);
      });
    this.deliveries.set(assembly.threadId, delivery);
  }
  private async verifyAssembly(
    assembly: Assembly,
  ): Promise<PushedChangesPage> {
    const parts = assembly.parts as Uint8Array[];
    const bytes = new Uint8Array(
      parts.reduce((total, part) => total + part.length, 0),
    );
    if (
      bytes.length > 16 * 1024 * 1024 ||
      parts.some((part) => part.length > 8192)
    )
      throw new Error("Invalid realtime body size");
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hash = sha256Hex(digest);
    if (hash !== assembly.contentHash) throw new Error("Realtime body does not match its hash");
    const page = conversationChangesPage(
      JSON.parse(UTF8_DECODER.decode(bytes)),
      assembly.threadId,
    );
    if (
      page.afterCursor !== assembly.afterCursor ||
      page.throughCursor !== assembly.throughCursor
    )
      throw new Error("Realtime body does not match its cursors");
    return { ...page, threadId: assembly.threadId };
  }
  private discardAssembly(key: string): void {
    const assembly = this.assemblies.get(key);
    if (!assembly) return;
    clearTimeout(assembly.timer);
    this.assemblies.delete(key);
    this.bufferedBytes -= assembly.byteLength;
    assembly.byteLength = 0;
    assembly.parts = [];
    assembly.recoveryReported = true;
    assembly.reject(new Error("Realtime parts did not complete"));
  }
  private clearAssemblies(): void {
    this.generation += 1;
    this.deliveries.clear();
    for (const key of this.assemblies.keys()) this.discardAssembly(key);
  }
  dispose(): void {
    this.started = false;
    this.ready = false;
    this.connectAttempt += 1;
    this.callbacks = null;
    this.clearRetryTimer();
    this.clearRecoveryStaggerTimers();
    for (const entry of this.recoveries.values()) if (entry.timer) clearTimeout(entry.timer);
    this.recoveries.clear();
    this.lifetime.abort();
    this.clearAssemblies();
    this.hints.clear();
    this.deliveryGapListeners.clear();
    this.deliveryGapDetected = false;
    this.teardownSocket();
  }
}
