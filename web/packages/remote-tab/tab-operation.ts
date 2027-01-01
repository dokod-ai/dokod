import type { BrowserTabHandback } from "@dokod/sdk";

export type Properties = Record<string, string | number | boolean>;

/** Takes what the events about a view say. None of it names a page, a file or what the user typed. */
export type ReportTabEvent = (name: "dokod.browser.operation" | "dokod.browser.view_ended", properties: Properties) => void;

type Fault = "platform" | "user" | "state" | "site";
export interface TabFailure {
  readonly code: string;
  readonly fault: Fault;
}

/** What dokod answers when the user has to do something about it. */
const userReasons = new Set(["UNAUTHENTICATED", "RESOURCE_EXHAUSTED", "COMPUTER_QUOTA_EXHAUSTED", "PLAN_LIMIT_REACHED"]);
/** What dokod or the Browser answers when the tab is not what it was. */
const stateReasons = new Set([
  "BROWSER_NOT_RUNNING", "NOT_FOUND", "PERMISSION_DENIED", "FAILED_PRECONDITION", "ABORTED", "denied", "control_required", "tab_closed",
]);

/** The stable code of an error, without its text, and whose fault it is. */
export function describeFailure(error: unknown, online = navigator.onLine !== false): TabFailure {
  if (!online) return { code: "OFFLINE", fault: "user" };
  const { reason, code } = (error ?? {}) as { reason?: unknown; code?: unknown };
  const name = typeof reason === "string" && reason ? reason : typeof code === "string" && code ? code : "UNKNOWN";
  if (name === "page_not_responding") return { code: name, fault: "site" };
  if (name === "file_too_large" || userReasons.has(name)) return { code: name, fault: "user" };
  return { code: name, fault: stateReasons.has(name) ? "state" : "platform" };
}

export function sizeBucket(bytes: number): string {
  return bytes < 1 << 20 ? "<1MB" : bytes < 10 << 20 ? "1-10MB" : bytes <= 50 << 20 ? "10-50MB" : ">50MB";
}

/** Times one operation of the user in the cloud Browser. A stage that is not reached has no property. */
export class TabOperation<Stage extends string = string> {
  readonly #report: ReportTabEvent;
  readonly #scenario: string;
  readonly #now: () => number;
  readonly #properties: Properties;
  readonly #stages = new Map<Stage, number>();
  #startedAt: number;
  #stage: Stage | undefined;
  #stageAt = 0;
  #over = false;

  constructor(report: ReportTabEvent, scenario: string, properties: Properties = {}, now = () => performance.now()) {
    this.#report = report;
    this.#scenario = scenario;
    this.#properties = properties;
    this.#now = now;
    this.#startedAt = now();
  }

  get stage(): Stage | undefined {
    return this.#stage;
  }

  /** Ends the current stage and begins the next one. A stage that comes back adds up. */
  enter(stage: Stage | undefined): void {
    const now = this.#now();
    if (this.#stage !== undefined) this.spend(this.#stage, now - this.#stageAt);
    this.#stage = stage;
    this.#stageAt = now;
  }

  /** Adds the time of a stage that ran beside the others. */
  spend(stage: Stage, ms: number): void {
    this.#stages.set(stage, (this.#stages.get(stage) ?? 0) + ms);
  }

  add(properties: Properties): void {
    Object.assign(this.#properties, properties);
  }

  /** Counts from now, because only now somebody waits for it. */
  restart(): void {
    this.#stages.clear();
    this.#startedAt = this.#stageAt = this.#now();
  }

  /** How long it has taken so far. */
  get elapsed(): number {
    return this.#now() - this.#startedAt;
  }

  succeed(durationMs = this.elapsed): void {
    this.#end({ outcome: "succeeded" }, durationMs);
  }

  cancel(): void {
    this.#end({ outcome: "canceled" });
  }

  fail({ code, fault }: TabFailure, stage: Stage | undefined = this.#stage): void {
    this.#end({ outcome: "failed", error_code: code, fault, ...(stage === undefined ? {} : { failed_stage: stage }) });
  }

  #end(outcome: Properties, durationMs = this.elapsed): void {
    if (this.#over) return;
    this.#over = true;
    this.enter(undefined);
    this.#report("dokod.browser.operation", {
      browser_kind: "cloud",
      scenario: this.#scenario,
      actor: "user",
      ...this.#properties,
      ...Object.fromEntries([...this.#stages].map(([stage, ms]) => [`${stage}_ms`, Math.round(ms)])),
      ...outcome,
      duration_ms: Math.round(durationMs),
    });
  }
}

/** Ends handing a tab back, with what the Browser did about it. */
export function settleHandback(
  operation: TabOperation<"execute" | "notify"> | undefined,
  outcome: BrowserTabHandback,
): void {
  if (outcome === "continued") operation?.succeed();
  else if (outcome === "") operation?.cancel(); // The user did not have the tab any more.
  else if (outcome === "not_notified") operation?.fail({ code: outcome, fault: "platform" }, "notify");
  else if (outcome === "page_not_responding") operation?.fail({ code: outcome, fault: "site" });
  else operation?.fail({ code: outcome, fault: "state" });
}
