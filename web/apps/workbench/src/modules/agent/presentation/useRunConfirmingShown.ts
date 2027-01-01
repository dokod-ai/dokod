import { useEffect, useMemo, useSyncExternalStore } from "react";
import { selectActiveRun } from "../../../shared/chat/activeRunActivity";
import type { ActiveRunRecoveryState, TranscriptRun } from "../../../shared/chat/conversation";

const RUN_CONFIRMING_DELAY_MS = 5_000;

/** Times how long one Run's status has stayed unconfirmed, for every view of the same conversation. */
class RunConfirmingClock {
  private runId: string | undefined;
  private holders = 0;
  private elapsed = false;
  private timer: number | undefined;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  hasElapsed(runId: string): boolean {
    return this.elapsed && this.runId === runId;
  }

  /** Runs until the last view of this Run lets go; another Run starts over. */
  hold(runId: string): () => void {
    if (this.runId !== runId) {
      this.reset();
      this.runId = runId;
      this.timer = window.setTimeout(() => {
        this.elapsed = true;
        for (const listener of this.listeners) listener();
      }, RUN_CONFIRMING_DELAY_MS);
    }
    this.holders += 1;
    return () => {
      if (this.runId !== runId) return;
      this.holders -= 1;
      if (this.holders === 0) this.reset();
    };
  }

  private reset(): void {
    window.clearTimeout(this.timer);
    this.runId = undefined;
    this.holders = 0;
    this.elapsed = false;
  }
}

const clocks = new WeakMap<object, RunConfirmingClock>();

function clockFor(store: object): RunConfirmingClock {
  let clock = clocks.get(store);
  if (!clock) clocks.set(store, (clock = new RunConfirmingClock()));
  return clock;
}

/** True once the open Run has been "confirming" for five seconds in a row; a shorter spell is never shown. */
export function useRunConfirmingShown(
  store: object,
  waitState: ActiveRunRecoveryState | undefined,
  runs: readonly { run: TranscriptRun }[],
): boolean {
  const clock = useMemo(() => clockFor(store), [store]);
  const runId = waitState === "confirming" ? selectActiveRun(runs)?.id ?? "" : undefined;
  useEffect(() => (runId === undefined ? undefined : clock.hold(runId)), [clock, runId]);
  return useSyncExternalStore(clock.subscribe, () => runId !== undefined && clock.hasElapsed(runId));
}
