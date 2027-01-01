/** How long the start of an answer waits, in seconds, so that a late piece leaves no gap. */
const LEAD = 0.2;
const MAX_LEAD = 2;

/** Decides when each piece of speech plays. Times are in seconds on the clock of the speaker. */
export class Playhead {
  private end = 0;
  private lead = LEAD;
  private answering = false;
  private late = false;

  /** Where a piece that arrives now starts playing. */
  place(duration: number, now: number): number {
    if (this.end <= now) {
      if (this.answering) {
        // The caller heard a gap. Waiting for as long as the piece was late covers the next one.
        this.late = true;
        this.lead = Math.min(MAX_LEAD, Math.max(this.lead, LEAD + now - this.end));
      }
      this.end = now + this.lead;
    }
    this.answering = true;
    const start = this.end;
    this.end += duration;
    return start;
  }

  finishAnswer(): void {
    // A bad patch of network does not slow every later answer.
    if (this.answering && !this.late) this.lead = Math.max(LEAD, this.lead * 0.75);
    this.answering = false;
    this.late = false;
  }

  silence(): void {
    this.end = 0;
    this.answering = false;
    this.late = false;
  }

  remaining(now: number): number {
    return Math.max(0, this.end - now);
  }
}
