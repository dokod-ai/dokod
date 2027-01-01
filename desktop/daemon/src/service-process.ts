import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { failure } from "./diagnostic-fields.js";
import type { Readable } from "node:stream";
import type { DaemonLog } from "./log.js";

type Run = (ready: () => void) => Promise<void>;

// Each child owns its retry budget. A failed start never stops a sibling.
export async function supervise(name: string, log: DaemonLog, signal: AbortSignal, run: Run) {
  let backoff = 1000;
  while (!signal.aborted) {
    try {
      await run(() => { backoff = 1000; });
    } catch (error) {
      if (signal.aborted) return;
      log.error(name, error);
    }
    await delay(backoff, undefined, { signal }).catch(() => {});
    backoff = Math.min(backoff * 2, 30_000);
  }
}

export type Program = {
  name: string;
  binary: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  shutdownMs?: number;
  input?: (stream: NodeJS.WritableStream, active: AbortSignal) => void;
  status?: (pipe: Readable) => void; // Additional child output on fd 3.
};

// Abort pending readiness and RPCs as soon as the child exits. Gateway's
// descendants may inherit pipes, so wait for exit, not stdio close.
export async function runChild(program: Program, log: DaemonLog, signal: AbortSignal,
  run: (child: ChildProcessWithoutNullStreams, active: AbortSignal) => Promise<void>) {
  signal.throwIfAborted();
  const { name, binary, args, env } = program;
  const started = performance.now();
  let terminating = false;
  const child = program.status
    ? spawn(binary, args, { env, stdio: ["pipe", "pipe", "pipe", "pipe"] })
    : spawn(binary, args, { env, stdio: "pipe" });
  const stop = new AbortController();
  const active = AbortSignal.any([signal, stop.signal]);
  const exited = new Promise<void>(resolve => {
    child.once("exit", (code, reason) => {
      log.component({ event: "component.exit", component: name, exit_code: code, signal: reason,
        requested: terminating, stopping: signal.aborted, duration_ms: Math.round(performance.now() - started) });
      if (!signal.aborted && name === "gateway") {
        if (code === 69) log.write(name, "Gateway unavailable (69): check Shadow Home and Network Volumes access");
        if (code === 75) log.write(name, "Gateway busy (75): another instance holds the workspace lock");
      }
      stop.abort(new Error(name + " exited: " + (reason ?? code)));
      resolve();
    });
    child.on("error", error => {
      log.component({ event: "component.error", component: name, reason: failure(error) });
      stop.abort(error);
      if (!child.pid) resolve();
    });
  });
  child.stdin.on("error", error => {
    if (!active.aborted) log.component({ event: "component.input_error", component: name, reason: failure(error) });
    stop.abort(error);
  });
  log.capture(name, child.stderr);
  const status = child.stdio[3];
  try {
    if (status) program.status?.(status as Readable);
    await run(child, active);
  } finally {
    if (child.pid && child.exitCode === null && !child.signalCode) terminating = child.kill("SIGTERM");
    const kill = setTimeout(() => child.kill("SIGKILL"), program.shutdownMs ?? 5000);
    await exited;
    clearTimeout(kill);
    status?.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
  }
}

export function untilStopped(signal: AbortSignal): Promise<never> {
  signal.throwIfAborted();
  return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
}
