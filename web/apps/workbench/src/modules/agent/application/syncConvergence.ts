/**
 * Single post-open convergence loop for a ThreadService.
 *
 * One evidence-driven exponential backoff loop that:
 * - Never gives up while unfinished-work evidence or an announced version gap holds.
 * - Backs off while an active Run stays quiet; progress or foreground resets it.
 * - Preserves backoff across rounds for the same target so unreached server
 *   versions never trigger a 1.8s read storm.
 * - Slows down instead of stalling while `document.hidden` (60s–300s), because
 *   background throttling routinely expires the server's 10-minute stream lease.
 * - Stops immediately with zero timers once all evidence clears.
 */

export const CONVERGENCE_VERSION_GRACE_MS = 1_800;
export const CONVERGENCE_TRANSIENT_WORK_MS = 5_000;
export const CONVERGENCE_ACTIVE_RUN_MS = 30_000;
export const CONVERGENCE_MAX_BACKOFF_MS = 300_000;
export const CONVERGENCE_HIDDEN_MIN_MS = 60_000;
export const CONVERGENCE_FAILURE_NOTICE_THRESHOLD = 3;

export type ConvergenceKind = "version" | "transient" | "active";

export interface ConvergenceEvidence {
  readonly observing: boolean;
  readonly hasCursor: boolean;
  readonly hidden: boolean;
  readonly syncing: boolean;
  /** Announced server version/cursor strictly ahead of local cursor. */
  readonly hasVersionGap: boolean;
  /** Transient local work state (preparing/starting/queued/unconfirmed/unsynced). */
  readonly hasTransientWork: boolean;
  /** Steady active Run present locally. */
  readonly hasActiveRun: boolean;
}

export interface ConvergencePollRequest {
  readonly kind: ConvergenceKind;
  /**
   * True when a lightweight cursor-only `/changes` check is sufficient; false
   * when full thread + queue state should also be read (enabling contradiction
   * detection against an idle server).
   */
  readonly fromCursor: boolean;
  readonly wasWorkPoll: boolean;
}

export interface SyncConvergenceResult {
  readonly sustainedFailure: boolean;
}

function desiredKind(evidence: ConvergenceEvidence): ConvergenceKind | null {
  if (!evidence.observing || !evidence.hasCursor) return null;
  if (evidence.hasVersionGap) return "version";
  if (evidence.hasTransientWork) return "transient";
  if (evidence.hasActiveRun) return "active";
  return null;
}

function kindPriority(kind: ConvergenceKind): number {
  switch (kind) {
    case "version":
      return 3;
    case "transient":
      return 2;
    case "active":
      return 1;
  }
}

export class SyncConvergence {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private scheduledKind: ConvergenceKind | null = null;
  private scheduledHidden = false;
  private versionAttempts = 0;
  private transientAttempts = 0;
  private activeAttempts = 0;
  private consecutiveFailures = 0;
  private unchangedWorkPolls = 0;

  private readonly getEvidence: () => ConvergenceEvidence;
  private readonly onPoll: (request: ConvergencePollRequest) => void;

  constructor(
    getEvidence: () => ConvergenceEvidence,
    onPoll: (request: ConvergencePollRequest) => void,
  ) {
    this.getEvidence = getEvidence;
    this.onPoll = onPoll;
  }

  /** Re-evaluates evidence and arms, reschedules, or cancels the single timer. */
  sync(): void {
    const evidence = this.getEvidence();
    const kind = desiredKind(evidence);
    if (!kind) {
      this.cancelTimer();
      this.versionAttempts = 0;
      this.transientAttempts = 0;
      this.activeAttempts = 0;
      this.unchangedWorkPolls = 0;
      return;
    }
    if (evidence.syncing) {
      // Wait for the in-flight synchronization to finish; onSyncFinished() will re-arm.
      this.cancelTimer();
      return;
    }
    if (this.timer !== null) {
      const upgradingPriority =
        this.scheduledKind !== null && kindPriority(kind) > kindPriority(this.scheduledKind);
      const visibilityChanged = this.scheduledHidden !== evidence.hidden;
      if (!upgradingPriority && !visibilityChanged) {
        return;
      }
      this.cancelTimer();
    }
    const delayMs = this.computeDelayMs(kind, evidence.hidden);
    this.scheduledKind = kind;
    this.scheduledHidden = evidence.hidden;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.scheduledKind = null;
      this.scheduledHidden = false;
      this.fire();
    }, delayMs);
  }

  /** Resets version backoff when a strictly higher server version is announced. */
  onNewHigherTarget(): void {
    this.versionAttempts = 0;
    if (this.timer !== null) {
      this.cancelTimer();
    }
  }

  /** Resets convergence backoff whenever the conversation cursor actually advances. */
  onProgress(): void {
    this.versionAttempts = 0;
    this.transientAttempts = 0;
    this.activeAttempts = 0;
    this.unchangedWorkPolls = 0;
    this.consecutiveFailures = 0;
    if (this.timer !== null) {
      this.cancelTimer();
    }
  }

  /** Records the outcome of a synchronization pass and reports sustained failure. */
  onSyncFinished(outcome: {
    readonly ok: boolean;
    readonly cursorAdvanced: boolean;
    readonly wasWorkPoll: boolean;
  }): SyncConvergenceResult {
    if (outcome.ok) {
      this.consecutiveFailures = 0;
      if (outcome.cursorAdvanced) {
        this.unchangedWorkPolls = 0;
      } else if (outcome.wasWorkPoll) {
        this.unchangedWorkPolls += 1;
      }
      return { sustainedFailure: false };
    }
    this.consecutiveFailures += 1;
    const evidence = this.getEvidence();
    const needsSync = desiredKind(evidence) !== null;
    return {
      sustainedFailure:
        needsSync && this.consecutiveFailures >= CONVERGENCE_FAILURE_NOTICE_THRESHOLD,
    };
  }

  /** Resets backoff and cancels long hidden timers on foreground return or manual retry. */
  onForeground(): void {
    this.versionAttempts = 0;
    this.transientAttempts = 0;
    this.activeAttempts = 0;
    if (this.timer !== null) {
      this.cancelTimer();
    }
  }

  /** Stops all scheduling and resets state on pause/dispose. */
  stop(): void {
    this.cancelTimer();
    this.versionAttempts = 0;
    this.transientAttempts = 0;
    this.activeAttempts = 0;
    this.consecutiveFailures = 0;
    this.unchangedWorkPolls = 0;
  }

  private fire(): void {
    const evidence = this.getEvidence();
    const kind = desiredKind(evidence);
    if (!kind || evidence.syncing) return;

    if (kind === "version") {
      this.versionAttempts += 1;
    } else if (kind === "transient") {
      this.transientAttempts += 1;
    } else {
      this.activeAttempts += 1;
    }

    const hasWork = evidence.hasTransientWork || evidence.hasActiveRun;
    const fromCursor =
      kind === "version"
        ? this.unchangedWorkPolls === 0
        : kind === "transient"
          ? false
          : this.unchangedWorkPolls === 0;

    this.onPoll({
      kind,
      fromCursor,
      wasWorkPoll: hasWork,
    });
  }

  private computeDelayMs(kind: ConvergenceKind, hidden: boolean): number {
    let baseMs: number;
    switch (kind) {
      case "version": {
        const exp = Math.min(this.versionAttempts, 10);
        baseMs = Math.min(CONVERGENCE_VERSION_GRACE_MS * 2 ** exp, CONVERGENCE_MAX_BACKOFF_MS);
        break;
      }
      case "transient": {
        const exp = Math.min(this.transientAttempts, 10);
        baseMs = Math.min(CONVERGENCE_TRANSIENT_WORK_MS * 2 ** exp, CONVERGENCE_MAX_BACKOFF_MS);
        break;
      }
      case "active": {
        // The second read is the first full one, which finds a Run the Server has
        // already ended; it keeps the short delay. Quiet reads after it back off.
        const exp = Math.min(Math.max(this.consecutiveFailures, this.activeAttempts - 1), 6);
        baseMs = Math.min(CONVERGENCE_ACTIVE_RUN_MS * 2 ** exp, CONVERGENCE_MAX_BACKOFF_MS);
        break;
      }
    }
    if (hidden) {
      return Math.min(Math.max(baseMs, CONVERGENCE_HIDDEN_MIN_MS), CONVERGENCE_MAX_BACKOFF_MS);
    }
    return baseMs;
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.scheduledKind = null;
    this.scheduledHidden = false;
  }
}
