import type { BrowserHandbackOutcome, BrowserViewCommand } from "@dokod/sdk";
import type { PictureMode, VideoFacts, VideoFailure } from "./tab-info.ts";
import { describeFailure, settleHandback, TabOperation, type Properties, type ReportTabEvent, type TabFailure } from "./tab-operation.ts";

/** Why the view connects: the user opened or changed tabs, woke the Browser, or it lost the connection. */
export type OpenTrigger = "open" | "switch" | "resume" | "reconnect";
type OpenStage = "grant" | "connect" | "poster" | "video";

/** The value that this share of the sorted values does not exceed. */
export function percentile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0;
}

/** The latest answers to clicks and keys that a view keeps to tell how quickly it reacts. */
const maxInputs = 512;

/** What the user does in the page and waits for. Moves of the mouse come too often to tell anything. */
function isInput(command: BrowserViewCommand): boolean {
  return command.type === "text" || ((command.type === "mouse" || command.type === "key") && /down|pressed/i.test(command.event));
}

/** One look at the page, from the first picture until the view lets go of it. */
class Watch {
  readonly #now: () => number;
  readonly #startedAt: number;
  #interruptedAt: number | undefined;
  #interruptedMs = 0;
  #interruptions = 0;
  reconnects = 0;
  readonly #inputs: number[] = [];
  #inputCount = 0;
  #inputFailed = 0;
  readonly #latencies: number[] = [];
  #loss: number | undefined;

  constructor(now: () => number) {
    this.#now = now;
    this.#startedAt = now();
  }

  interrupt(): void {
    if (this.#interruptedAt !== undefined) return;
    this.#interruptedAt = this.#now();
    this.#interruptions++;
  }

  goOn(): void {
    if (this.#interruptedAt === undefined) return;
    this.#interruptedMs += this.#now() - this.#interruptedAt;
    this.#interruptedAt = undefined;
  }

  answered(ms: number): void {
    this.#inputs[this.#inputCount++ % maxInputs] = ms;
  }

  unanswered(): void {
    this.#inputCount++;
    this.#inputFailed++;
  }

  network({ latency, loss }: VideoFacts): void {
    if (latency !== undefined) this.#latencies.push(latency);
    if (loss !== undefined) this.#loss = loss;
  }

  end(): Properties {
    this.goOn();
    const inputs = this.#inputs.filter((ms) => ms !== undefined);
    return {
      watch_ms: Math.round(this.#now() - this.#startedAt),
      interrupted_ms: Math.round(this.#interruptedMs),
      interruptions: this.#interruptions,
      reconnects: this.reconnects,
      input_count: this.#inputCount,
      input_failed: this.#inputFailed,
      ...(inputs.length ? { input_p50_ms: Math.round(percentile(inputs, 0.5)), input_p90_ms: Math.round(percentile(inputs, 0.9)) } : {}),
      ...(this.#latencies.length ? { rtt_ms: Math.round(percentile(this.#latencies, 0.5)) } : {}),
      ...(this.#loss === undefined ? {} : { loss_rate: Math.round(this.#loss * 10_000) / 10_000 }),
    };
  }
}

export type WatchEnd = "left" | "tab_closed" | "paused" | "failed";

/**
 * Follows one view of the cloud Browser and reports how its picture comes up, how it lasts and
 * how taking the tab and giving it back go. It only listens: nothing here changes the view.
 */
export class TabReport {
  readonly #report: ReportTabEvent;
  readonly #now: () => number;
  #opening: TabOperation<OpenStage> | undefined;
  #trigger: OpenTrigger = "open";
  /** When the page was first on screen, and when its poster took over from the wait for the video. */
  #seenAfter: number | undefined;
  #pictureSince = 0;
  #watch: Watch | undefined;
  #picture: Properties = {};
  /** Nobody looks at this view yet: the mouse only points at its tab. */
  #preloading: boolean;
  /** What came up before somebody looked. */
  #ready = false;
  #takeover: TabOperation<"execute"> | undefined;
  #handback: TabOperation<"execute" | "notify"> | undefined;

  constructor(report: ReportTabEvent, preloading = false, now = () => performance.now()) {
    this.#now = now;
    this.#preloading = preloading;
    this.#report = (name, properties) => {
      if (!this.#preloading) report(name, properties);
    };
  }

  operation<Stage extends string>(scenario: string, properties?: Properties): TabOperation<Stage> {
    return new TabOperation<Stage>(this.#report, scenario, properties, this.#now);
  }

  get opening(): boolean {
    return this.#opening !== undefined;
  }

  /** Whether the user has the page on screen, or had until the connection broke. */
  get watching(): boolean {
    return this.#watch !== undefined && !this.#preloading;
  }

  /** Somebody opens the tab of a view that was loaded ahead. What they wait for counts from now. */
  adopt(): void {
    if (!this.#preloading) return;
    this.#preloading = false;
    if (this.#watch) this.#watch = new Watch(this.#now);
    if (this.#ready && !this.#opening) {
      const opening = this.operation<OpenStage>("view_open", { trigger: "open", preloaded: true, ...this.#picture });
      opening.succeed(0);
      return;
    }
    this.#opening?.add({ preloaded: true });
    this.#opening?.restart();
    this.#pictureSince = this.#now();
    if (this.#seenAfter !== undefined) this.#seenAfter = 0;
  }

  /** The user waits for a picture. An attempt that is under way goes on when the connection breaks. */
  open(trigger: OpenTrigger, mode: PictureMode, properties: Properties = {}): void {
    if (trigger === "reconnect" && this.#opening) return;
    this.#giveUp();
    this.#trigger = trigger;
    this.#opening = this.operation<OpenStage>("view_open", { trigger, picture_mode: mode, ...properties });
    if (trigger === "reconnect") {
      this.#watch?.interrupt();
      if (this.#watch) this.#watch.reconnects++;
    }
  }

  stage(stage: OpenStage): void {
    if (stage === "video") this.#pictureSince = this.#now();
    this.#opening?.enter(stage);
  }

  videoFailed(failure: VideoFailure): void {
    this.#opening?.add({ video_failure: failure });
    this.#picture = { ...this.#picture, video_failure: failure };
  }

  /** The first picture of the page on screen, before its video. */
  poster(): void {
    if (!this.#opening || this.#seenAfter !== undefined) return;
    this.#seenAfter = this.#opening.elapsed;
    this.#opening.spend("poster", this.#now() - this.#pictureSince);
    this.#watch ??= new Watch(this.#now);
  }

  /** The user works in images until the video plays. */
  filledIn(): void {
    this.poster();
    this.#watch?.goOn();
  }

  /** The page is on screen as it will stay. `facts` come a moment later, and nobody waits for them. */
  async shown(picture: "video" | "stills", facts?: Promise<VideoFacts | undefined>): Promise<void> {
    this.#watch ??= new Watch(this.#now);
    this.#watch.goOn();
    const { video_failure: failure } = this.#picture;
    this.#picture = { picture, ...(picture === "stills" && failure !== undefined ? { video_failure: failure } : {}) };
    this.#ready = true;
    const opening = this.#opening, seenAfter = this.#seenAfter ?? opening?.elapsed;
    this.#opening = undefined;
    this.#seenAfter = undefined;
    opening?.enter(undefined);
    let shown = this.#picture;
    if (facts) {
      const watch = this.#watch, known = await facts.catch(() => undefined);
      if (known) watch.network(known);
      if (known?.relayed !== undefined) shown = { ...shown, route: known.relayed ? "relay" : "direct" };
      if (this.#watch === watch) this.#picture = shown;
    }
    opening?.add(shown);
    opening?.succeed(seenAfter);
  }

  network(facts: VideoFacts | undefined): void {
    if (!facts) return;
    this.#watch?.network(facts);
    if (facts.relayed !== undefined) this.#picture = { ...this.#picture, route: facts.relayed ? "relay" : "direct" };
  }

  interrupted(): void {
    if (!this.#opening) this.#watch?.interrupt();
  }

  /** The user gets no picture this time, but the view stays. */
  missed(failure: TabFailure): void {
    this.#fail(failure);
  }

  /** The Browser sleeps, which is what the user finds unless they asked to wake it. */
  paused(): void {
    if (this.#trigger === "resume") this.#fail({ code: "BROWSER_NOT_RUNNING", fault: "state" });
    else this.#forget();
    this.#leave("paused");
  }

  failed(failure: TabFailure, end: WatchEnd = "failed"): void {
    this.#fail(failure);
    this.#leave(end);
  }

  /** The user went somewhere else. */
  left(): void {
    this.#giveUp();
    this.#leave("left");
  }

  /** Follows a command of the user from here to its answer. */
  sent(command: BrowserViewCommand, answer: Promise<void>): void {
    if (command.type === "takeover") this.#follow(answer, (this.#takeover = this.operation<"execute">("takeover")));
    else if (command.type === "handback") {
      const handback = (this.#handback = this.operation<"execute" | "notify">("handback"));
      this.#follow(answer, handback, () => handback.enter("notify"));
    } else if (this.#watch && isInput(command)) {
      const watch = this.#watch, started = this.#now();
      answer.then(() => watch.answered(this.#now() - started), () => watch.unanswered());
    }
  }

  /** The Browser says that the user has the tab. */
  taken(): void {
    this.#takeover?.succeed();
    this.#takeover = undefined;
  }

  handedBack(outcome: BrowserHandbackOutcome): void {
    const handback = this.#handback;
    this.#handback = undefined;
    handback?.enter("notify");
    settleHandback(handback, outcome);
  }

  #follow(answer: Promise<void>, operation: Pick<TabOperation<"execute">, "enter" | "fail">, answered?: () => void): void {
    operation.enter("execute");
    answer.then(answered, (error: unknown) => operation.fail(describeFailure(error)));
  }

  #fail(failure: TabFailure): void {
    // The page was there, and only its video did not come.
    if (this.#seenAfter !== undefined) this.#opening?.succeed(this.#seenAfter);
    else this.#opening?.fail(failure);
    this.#forget();
  }

  #giveUp(): void {
    if (this.#seenAfter !== undefined) this.#opening?.succeed(this.#seenAfter);
    else this.#opening?.cancel();
    this.#forget();
  }

  #forget(): void {
    this.#opening = undefined;
    this.#seenAfter = undefined;
  }

  #leave(end: WatchEnd): void {
    this.#takeover?.cancel();
    this.#handback?.cancel();
    this.#takeover = this.#handback = undefined;
    const watch = this.#watch;
    this.#watch = undefined;
    this.#ready = false;
    if (watch) this.#report("dokod.browser.view_ended", { browser_kind: "cloud", ...this.#picture, ...watch.end(), end_reason: end });
    this.#picture = {};
  }
}
