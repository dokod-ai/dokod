import { runningWeight, timeLeft, timeLeftStages, timeLeftWarning, type MachineMinutes, type TimeLeftWarning } from "../domain/credits";
import type { PlanTiers } from "../domain/plans";
import type { RunningComputersPort } from "../ports/accountCreditsPort";

const MINUTE = 60_000;

interface TimeLeftWatchInput {
  readonly accountId: string;
  readonly computers: RunningComputersPort;
  onForeground(changed: (foreground: boolean) => void): () => void;
  /** Reads the machine minutes again and hands them to `read`. */
  refresh(): Promise<void>;
  plans(): Promise<PlanTiers | null>;
  dismissed(key: string): boolean;
  show(warning: TimeLeftWarning | null): void;
}

/** The least time between two reads nobody asked for. */
const READ_GAP = MINUTE / 2;

/**
 * Keeps the machine minutes current and counts down the plan's Cloud Computer time while computers run. The server's
 * reading is what counts: between readings the countdown assumes the running computers stay in use. It is read again
 * when the user returns to the page, when a computer starts or stops, and, while one runs, more often the less is left
 * and on reaching each warning. Nothing is asked while the page is hidden, and nothing here wakes a computer.
 */
export class TimeLeftWatch {
  private readonly releases: (() => void)[];
  private foreground = false;
  /** Undefined before the first reading; null while the minutes are only counted, which nothing here follows. */
  private reading: { minutes: MachineMinutes; at: number } | null | undefined;
  private plans: PlanTiers | null = null;
  /** The running computers as last seen, by memory. */
  private running = "";
  /** Something happened that the last reading may not know of. */
  private due = false;
  /** Sign-in reads the minutes itself, so the first read here waits its turn. */
  private askedAt = Date.now();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(private readonly input: TimeLeftWatchInput) {
    this.releases = [
      input.onForeground(foreground => {
        this.foreground = foreground;
        this.due ||= foreground;
        this.changed();
      }),
      input.computers.subscribe(() => this.changed()),
    ];
  }

  /** Takes the minutes as just read; null while they are only counted. */
  read(minutes: MachineMinutes | null): void {
    this.reading = minutes && { minutes, at: Date.now() };
    this.due = false;
    this.changed();
  }

  /** Shows what is left now, after a warning was dismissed too. */
  changed(): void {
    clearTimeout(this.timer);
    if (this.disposed) return;
    // A hidden page keeps what it shows and catches up when it returns.
    if (!this.foreground) return;
    const { reading } = this;
    if (reading === null) return this.input.show(null);
    const memory = this.input.computers.memoryMib();
    const running = memory.join();
    // The last computer may have stopped because the time ran out, which only a new reading tells.
    const stopped = !!reading && !running && !!this.running;
    if (running !== this.running) this.due = true;
    this.running = running;
    const now = Date.now();
    const mayAsk = Math.max(this.askedAt, reading?.at ?? 0) + READ_GAP;
    const dueAt = stopped ? now : this.due ? mayAsk : Infinity;
    if (!reading || memory.length === 0) {
      this.input.show(null);
      return this.next(dueAt);
    }
    if (!this.plans) {
      void this.input.plans().then(plans => {
        if (!plans || this.disposed) return;
        this.plans = plans;
        this.changed();
      });
      return this.next(dueAt);
    }
    const left = timeLeft(reading.minutes, runningWeight(this.plans, memory), reading.at, now);
    if (!left) {
      this.input.show(null);
      return this.next(dueAt);
    }
    // Half of what was left, so a long allowance is hardly read, but no later than the next warning.
    const atReading = left.minutes + (now - reading.at) / MINUTE;
    const stage = timeLeftStages.findLast(minutes => minutes < atReading) ?? -Infinity;
    const lasts = Math.min(60, atReading / 2, atReading - stage) * MINUTE;
    const readAt = Math.min(dueAt, Math.max(reading.at + lasts, mayAsk));
    // The reading decides whether to warn, as the computers may not have been in use all along.
    if (readAt <= now) return this.ask();
    const warning = timeLeftWarning(this.input.accountId, reading.minutes, left);
    this.input.show(warning && !this.input.dismissed(warning.key) ? warning : null);
    this.next(warning ? Math.min(readAt, now + MINUTE / 2) : readAt);
  }

  private next(at: number): void {
    const now = Date.now();
    if (at > now) {
      if (at < Infinity) this.timer = setTimeout(() => this.changed(), at - now);
    } else this.ask();
  }

  /** The answer comes back through `read`; after a failed one the estimate goes on. */
  private ask(): void {
    const { reading } = this;
    this.askedAt = Date.now();
    this.due = false;
    void this.input.refresh().then(() => {
      if (this.reading === reading) this.changed();
    });
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    for (const release of this.releases) release();
  }
}
