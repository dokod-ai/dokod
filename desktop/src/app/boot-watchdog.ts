/** How long a workbench document may take to draw its first screen. */
export const bootTimeoutMs = 45_000;

export interface BootWatchdogTimers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const systemTimers: BootWatchdogTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

export interface BootWatchdog {
  /** A workbench document began loading in the main frame; restarts the wait for it. */
  begin(url: string): void;
  /** The page drew its first screen, does not send the signal, or the load ended some other way. */
  cancel(): void;
}

/**
 * Waits for the workbench to say it has drawn its first screen. A page that
 * declares the signal and stays silent past the timeout is stuck (a script that
 * never arrived, a boot that hung), so the shell hands it to `onStuck` with the
 * URL it was loading; a blank window would leave the user no way out.
 */
export function createBootWatchdog(
  onStuck: (url: string) => void,
  timers: BootWatchdogTimers = systemTimers,
  timeoutMs: number = bootTimeoutMs,
): BootWatchdog {
  let pending: unknown = null;

  const cancel = (): void => {
    if (pending === null) return;
    timers.clear(pending);
    pending = null;
  };

  return {
    begin(url) {
      cancel();
      pending = timers.set(() => {
        pending = null;
        onStuck(url);
      }, timeoutMs);
    },
    cancel,
  };
}
