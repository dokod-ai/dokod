import type { DokodTranslateFn as T } from "../../../i18n";
import type { TrialStanding } from "../domain/credits";

/** What the account's free trial stands at; empty when there is nothing to say. */
export function trialText(t: T, trial: TrialStanding | null): string {
  if (!trial) return "";
  if (trial.kind === "ended") return t("common.credits.trialEnded");
  return t(trial.kind === "left" ? "common.credits.trialLeft" : "common.credits.trialNotStarted", { count: trial.days });
}
