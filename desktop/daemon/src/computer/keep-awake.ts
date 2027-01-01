import { spawn } from "node:child_process";
import type { DaemonLog } from "../log.js";

// An Agent thinks between its commands, so a hold that ended with each command
// would let an idle Mac sleep in the middle of a task.
const RELEASE_GRACE_MS = 5 * 60_000;

// caffeinate holds the assertion while it runs and exits with the daemon.
function caffeinate(log: DaemonLog) {
  const child = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
  child.on("error", error => log.error("keep-awake", error));
  return () => { child.kill(); };
}

// One assertion per connected computer. Turn activity is refreshed by the
// server. The gateway reports its foreground state only when that state changes.
export function keepAwake(log: DaemonLog, hold = caffeinate) {
  let release: (() => void) | undefined;
  let turn: NodeJS.Timeout | undefined;
  let grace: NodeJS.Timeout | undefined;
  let foreground = false;

  function update() {
    const needed = foreground || !!turn || !!grace;
    if (needed === !!release) return;
    if (needed) release = hold(log);
    else {
      release?.();
      release = undefined;
    }
    log.component({ event: "keep_awake", held: needed });
  }

  function gatewayExited() {
    clearTimeout(grace);
    grace = undefined;
    foreground = false;
    update();
  }

  return {
    turnActivity() {
      clearTimeout(turn);
      turn = setTimeout(() => { turn = undefined; update(); }, RELEASE_GRACE_MS);
      update();
    },
    foreground(active: boolean) {
      if (active === foreground) return;
      foreground = active;
      clearTimeout(grace);
      grace = active ? undefined : setTimeout(() => { grace = undefined; update(); }, RELEASE_GRACE_MS);
      update();
    },
    gatewayExited,
    close() {
      clearTimeout(turn);
      turn = undefined;
      gatewayExited();
    },
  };
}
