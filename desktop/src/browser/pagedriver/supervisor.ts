/**
 * Lazy-starting supervisor for the isolated `local-browser-driver` utilityProcess.
 *
 * Design goals (matching cloud page-driver & DokodDaemon supervision):
 *   - 0 processes and 0 memory during pure manual browsing.
 *   - Starts lazily on the first agent command; feeds `cdpToken` only via
 *     in-memory `postMessage` (never argv/files/logs).
 *   - Crashes never close any user or agent Tab; restarts with bounded backoff
 *     (max 5 restarts per 60s window).
 *   - Automatically exits after 5 minutes of zero active agent tabs.
 *   - Graceful shutdown on `before-quit` with a 3-second SIGKILL fallback.
 */

import { randomUUID } from "node:crypto";
import type {
  DriverFailure,
  DriverInvokeInput,
  DriverToParentMessage,
  ParentToDriverMessage,
} from "./protocol.ts";

export const DEFAULT_DRIVER_IDLE_SHUTDOWN_MS = 5 * 60_000;
export const DEFAULT_DRIVER_READY_TIMEOUT_MS = 10_000;
export const DEFAULT_DRIVER_SHUTDOWN_TIMEOUT_MS = 3_000;
const MAX_RESTARTS_PER_MINUTE = 5;

export interface DriverProcessHandle {
  postMessage(message: ParentToDriverMessage): void;
  kill(): boolean | void;
  on(event: "message", listener: (message: DriverToParentMessage) => void): void;
  on(event: "exit", listener: (code: number) => void): void;
}

export interface DriverSupervisorOptions {
  readonly fork: () => DriverProcessHandle;
  readonly getConfig: () => Promise<Omit<Extract<ParentToDriverMessage, { type: "init" }>, "type">>;
  readonly hasActiveAgentTabs: () => boolean;
  readonly idleShutdownMs?: number;
  readonly readyTimeoutMs?: number;
  readonly shutdownTimeoutMs?: number;
  readonly now?: () => number;
}

export class DriverInvokeError extends Error {
  readonly failure: DriverFailure;
  readonly report?: Record<string, unknown>;

  constructor(failure: DriverFailure, report?: Record<string, unknown>) {
    super(failure.reason ?? failure.code);
    this.failure = failure;
    this.report = report;
  }
}

const notStarted = (code: string, reason: string) => new DriverInvokeError({ code, reason, variant: "no_writes" });

interface PendingCall {
  readonly resolve: (data: unknown) => void;
  readonly reject: (error: DriverInvokeError) => void;
}

export class DriverSupervisor {
  private readonly options: DriverSupervisorOptions;
  private readonly now: () => number;
  private readonly idleShutdownMs: number;
  private readonly readyTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;
  private readonly pending = new Map<string, PendingCall>();
  private readonly restartHistory: number[] = [];

  private child: DriverProcessHandle | null = null;
  private readyPromise: Promise<DriverProcessHandle> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private shuttingDown = false;

  constructor(options: DriverSupervisorOptions) {
    this.options = options;
    this.now = options.now ?? (() => Date.now());
    this.idleShutdownMs = options.idleShutdownMs ?? DEFAULT_DRIVER_IDLE_SHUTDOWN_MS;
    this.readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_DRIVER_READY_TIMEOUT_MS;
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_DRIVER_SHUTDOWN_TIMEOUT_MS;
  }

  isRunning(): boolean {
    return this.child !== null;
  }

  /** Runs one operation. Aborting the signal stops it and rejects with the reason. */
  async invoke(input: DriverInvokeInput, signal: AbortSignal): Promise<unknown> {
    if (this.shuttingDown) throw notStarted("DRIVER_SHUTTING_DOWN", "The local browser driver is shutting down.");
    this.clearIdleTimer();
    const proc = await this.ensureStarted();
    signal.throwIfAborted();
    const requestId = randomUUID();
    const abort = () => proc.postMessage({ type: "cancel", requestId });
    try {
      return await new Promise<unknown>((resolve, reject) => {
        this.pending.set(requestId, { resolve, reject });
        signal.addEventListener("abort", abort, { once: true });
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        proc.postMessage({ type: "invoke", requestId, ...input });
      });
    } finally {
      signal.removeEventListener("abort", abort);
      this.pending.delete(requestId);
      this.scheduleIdleCheck();
    }
  }

  /** Ends a driver connection whose tabs are gone. */
  release(driverKey: string): void {
    this.child?.postMessage({ type: "release", driverKey });
  }

  scheduleIdleCheck(): void {
    this.clearIdleTimer();
    if (!this.child || this.shuttingDown) return;
    if (this.pending.size > 0 || this.options.hasActiveAgentTabs()) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.pending.size === 0 && !this.options.hasActiveAgentTabs()) {
        void this.stopChildGracefully();
      }
    }, this.idleShutdownMs);
    this.idleTimer.unref?.();
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.clearIdleTimer();
    this.failAllPending("DRIVER_SHUTTING_DOWN", "dokod.app is quitting, so the operation was stopped.");
    await this.stopChildGracefully();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private async ensureStarted(): Promise<DriverProcessHandle> {
    if (this.readyPromise) return this.readyPromise;
    const current = this.now();
    while (this.restartHistory.length > 0 && current - this.restartHistory[0]! > 60_000) {
      this.restartHistory.shift();
    }
    if (this.restartHistory.length >= MAX_RESTARTS_PER_MINUTE) {
      throw notStarted("DRIVER_CRASH_LOOP", "The local browser driver exited too often in the last minute. Try again in a minute.");
    }
    this.restartHistory.push(current);

    const pendingReady = (async () => {
      const config = await this.options.getConfig();
      const child = this.options.fork();
      this.child = child;
      return await new Promise<DriverProcessHandle>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          this.child = null;
          this.readyPromise = null;
          child.kill();
          reject(notStarted("DRIVER_START_TIMEOUT", "The local browser driver did not start in time."));
        }, this.readyTimeoutMs);

        child.on("message", (msg) => {
          if (msg.type === "ready") {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(child);
            }
            return;
          }
          if (msg.type === "result") {
            const call = this.pending.get(msg.requestId);
            if (msg.ok) call?.resolve(msg.data);
            else call?.reject(new DriverInvokeError(msg.failure, msg.report));
          }
        });

        child.on("exit", (code) => {
          clearTimeout(timer);
          if (this.child === child) {
            this.child = null;
            this.readyPromise = null;
          }
          if (!settled) {
            settled = true;
            reject(notStarted("DRIVER_EXITED", `The local browser driver exited before it was ready (exit=${code}).`));
          }
          this.failAllPending("DRIVER_EXITED", `The local browser driver exited unexpectedly (exit=${code}). The tabs are still open.`);
        });

        child.postMessage({ type: "init", ...config });
      });
    })();

    this.readyPromise = pendingReady;
    return pendingReady;
  }

  private failAllPending(code: string, reason: string): void {
    for (const call of this.pending.values()) call.reject(new DriverInvokeError({ code, reason }));
  }

  private async stopChildGracefully(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.readyPromise = null;
    if (!child) return;
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(killTimer);
        resolve();
      };
      const killTimer = setTimeout(() => {
        child.kill();
        finish();
      }, this.shutdownTimeoutMs);
      child.on("exit", finish);
      try {
        child.postMessage({ type: "shutdown" });
      } catch {
        child.kill();
        finish();
      }
    });
  }
}
