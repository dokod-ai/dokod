import { spawn } from "node:child_process";
import type { DaemonLog, GatewayRecord } from "../log.js";

// An Agent thinks between its commands, so a hold that ended with each command
// would let an idle Mac sleep in the middle of a task.
const RELEASE_GRACE_MS = 5 * 60_000;

// caffeinate holds the assertion while it runs and exits with the daemon.
function caffeinate(log: DaemonLog) {
  const child = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
  child.on("error", error => log.error("keep-awake", error));
  return () => { child.kill(); };
}

/**
 * Keeps the Mac from idle sleep while the gateway runs a command. Closing the
 * lid still sleeps it. One per gateway process: its commands end with it.
 */
export function keepAwake(log: DaemonLog, hold = caffeinate, graceMs = RELEASE_GRACE_MS) {
  const running = new Set<unknown>();
  let release: (() => void) | undefined;
  let timer: NodeJS.Timeout | undefined;
  function stop() {
    clearTimeout(timer);
    if (!release) return;
    release();
    release = undefined;
    log.component({ event: "keep_awake", held: false });
  }
  return {
    record({ event, execution_id }: GatewayRecord & { execution_id?: unknown }) {
      if (event === "command_gateway.exec.started") running.add(execution_id);
      else if (event === "command_gateway.exec.finished") running.delete(execution_id);
      else return;
      clearTimeout(timer);
      if (!running.size) timer = setTimeout(stop, graceMs);
      else if (!release) {
        release = hold(log);
        log.component({ event: "keep_awake", held: true });
      }
    },
    close: stop,
  };
}
