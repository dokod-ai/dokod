import { proxy } from "valtio";
import { signalTelemetry } from "./telemetry/signals.ts";

/**
 * Where in the workbench a user sets out for the plans or top-up. Reported with what they do there and stored with
 * the order as its entry point, so a name stays once it is in use.
 */
export type UpgradePoint =
  /** The card in the account menu. */
  | "account_menu"
  /** The plan row, or its icon, above the account. */
  | "plan_row"
  /** The plan section of Settings. */
  | "usage_page"
  /** The notice of minutes running low. */
  | "minutes_low_notice"
  /** The notice of the free trial a new account was given. */
  | "trial_notice"
  /** The warning that a running computer's time is about to end. */
  | "time_left_banner"
  /** The composer, once time is used up or a plan limit is reached. */
  | "composer_banner"
  /** A send refused for used-up time, which opens the plans or top-up by itself. */
  | "composer_send"
  /** The composer, when its computer is suspended or deleted. */
  | "composer_retention"
  /** A run that ended at a limit. */
  | "run_failure"
  | "inbox_item"
  /** Where a computer or a workspace would open. */
  | "computer_refused"
  | "create_computer"
  | "computers_page"
  /** The notice of computers due for deletion. */
  | "computer_retention"
  /** The choice of the computers a smaller plan keeps. */
  | "keep_computers"
  | "disk_resize";

/**
 * Request to open the way past a plan refusal, raised wherever a plan limit or used-up Cloud Computer time
 * blocks the user: the plan view, or top-up. The account credits service owns both and answers each request.
 */
export const planUpgradeStore = proxy<{ nonce: number; entry: "plan" | "credit"; from: UpgradePoint | null }>({
  nonce: 0, entry: "plan", from: null,
});

/** Opens what lifts `refusal`: a paid plan out of time is short of credits, so it tops up; anything else needs a higher plan. */
export function requestPlanUpgrade(from: UpgradePoint, refusal: PlanRefusal = ""): void {
  planUpgradeStore.from = from;
  planUpgradeStore.entry = entryFor(refusal);
  planUpgradeStore.nonce += 1;
}

/** Raised when the user points at a way to the plans, so they are read before they open. */
export const planPreloadStore = proxy({ nonce: 0 });

/** Preloads the plans when that is what {@link requestPlanUpgrade} would open for `refusal`. */
export function preloadPlanUpgrade(refusal: PlanRefusal = ""): void {
  if (entryFor(refusal) === "plan") planPreloadStore.nonce += 1;
}

/**
 * Raised when a message the user just sent was refused for used-up Cloud Computer time. The account credits service
 * opens the way past it once per exhaustion.
 */
export const refusedSendStore = proxy({ nonce: 0 });

/** Reports a send refused with `refusal`; a plan limit ends by itself when a computer stops, so it opens nothing. */
export function reportRefusedSend(refusal: PlanRefusal): void {
  if (refusal === "time") refusedSendStore.nonce += 1;
}

/** The copy key naming what {@link requestPlanUpgrade} opens for `refusal`. */
export function planUpgradeLabel(refusal: PlanRefusal = ""): "common.credits.topUpCredits" | "common.requestErrors.upgradePlan" {
  return entryFor(refusal) === "credit" ? "common.credits.topUpCredits" : "common.requestErrors.upgradePlan";
}

function entryFor(refusal: PlanRefusal): "plan" | "credit" {
  return refusal === "time" && accountPlanStore.paid ? "credit" : "plan";
}

/** Why the plan refused a request a higher plan resolves: used-up Cloud Computer time or a plan limit; "" when it did not. */
export type PlanRefusal = "" | "time" | "limit";

/**
 * The account's plan as the account credits service last read it, for shared surfaces that cannot reach that service:
 * `plan` is empty until read, `paid` tells credits lift a refusal for used-up time, and `top` that no higher plan exists.
 */
export const accountPlanStore = proxy({ plan: "", paid: false, top: false });

const shown = new Set<UpgradePoint>();

/** Reports, once per page load, that `from` put the way to a higher plan or more credits in front of the user. */
export function reportUpgradeOffered(from: UpgradePoint): void {
  if (shown.has(from)) return;
  shown.add(from);
  signalTelemetry("event", { name: "dokod.web.upgrade_offered", properties: { entry_point: from } });
}
