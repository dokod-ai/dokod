/** Shortest spacing between two Router read passes that no user action asked for. */
export const backgroundReadMinIntervalMs = 1_000;
/** Longest spacing once background passes keep asking for each other back to back. */
export const backgroundReadMaxIntervalMs = 30_000;
const breakerWindowMs = 60_000;
/** More background passes than this within one window stop them until the user acts or returns to the tab. */
export const backgroundReadBreakerLimit = 40;

/**
 * Spaces background Router read passes (realtime hints, follow-up reads, polling).
 *
 * A pass requested before the current interval elapsed doubles the interval up to
 * {@link backgroundReadMaxIntervalMs}; a pass requested after it elapsed starts over.
 * Too many passes in one window open a breaker that holds every background pass
 * until {@link reset}, which callers run on a user action or when the tab becomes
 * visible again. User-requested reads never wait on this.
 */
export class BackgroundReadPacing {
  private lastStartedAt = Number.NEGATIVE_INFINITY;
  private streak = 0;
  private deferred = false;
  private recent: number[] = [];
  private tripped = false;

  /** Milliseconds before the next background pass may start; `Infinity` while the breaker is open. */
  delay(now: number): number {
    if (this.tripped) return Number.POSITIVE_INFINITY;
    const wait = this.lastStartedAt + this.interval() - now;
    if (wait <= 0) return 0;
    this.deferred = true;
    return wait;
  }

  /** Records a background pass that starts now. */
  started(now: number): void {
    this.streak = this.deferred ? this.streak + 1 : 0;
    this.deferred = false;
    this.lastStartedAt = now;
    this.recent = this.recent.filter(at => now - at < breakerWindowMs);
    this.recent.push(now);
    if (this.recent.length > backgroundReadBreakerLimit) this.tripped = true;
  }

  reset(): void {
    this.lastStartedAt = Number.NEGATIVE_INFINITY;
    this.streak = 0;
    this.deferred = false;
    this.recent = [];
    this.tripped = false;
  }

  private interval(): number {
    return Math.min(backgroundReadMinIntervalMs * 2 ** this.streak, backgroundReadMaxIntervalMs);
  }
}
