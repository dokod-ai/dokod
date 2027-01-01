import type { DokodTranslateFn as T } from "../../../i18n";
import type { MinutesStanding } from "../domain/credits";

/** What used-up machine minutes mean for the account now, or "" while some are left. `running`: a Cloud Computer still runs. */
export function standingText(t: T, standing: MinutesStanding, running: boolean): string {
  switch (standing) {
    case "freeExhausted": return t(running ? "common.credits.freeExhaustedRunning" : "common.credits.freeExhausted");
    case "creditsShort": return t(running ? "common.credits.creditsShortRunning" : "common.credits.creditsShort");
    case "overage": return t("common.credits.overageCharging");
    default: return "";
  }
}
