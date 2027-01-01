import type { Snapshot } from "valtio/vanilla";
import type { Automation, AutomationGitHubTrigger, AutomationRun, AutomationTimeTrigger, AutomationTrigger } from "@dokod/sdk";
import { t, type DokodLocale } from "../../../i18n";
import { timeZoneLabel } from "../../../shared/timeZoneLabel";
import { githubEventName } from "./github";
import { browserTimezone, decodeSchedule, scheduleSummary } from "./schedule";

type SummaryTrigger = AutomationTimeTrigger | Pick<AutomationGitHubTrigger, "type" | "event" | "repository">;

export function triggerLabel(trigger: SummaryTrigger, locale: DokodLocale): string {
  if (trigger.type !== "github") return scheduleSummary(decodeSchedule(trigger), locale);
  return [githubEventName(trigger.event), trigger.repository].filter(Boolean).join(", ");
}

/** A trigger with its timezone, which tells two at the same hour apart. */
export function triggerFullLabel(trigger: SummaryTrigger, locale: DokodLocale): string {
  return [triggerLabel(trigger, locale), trigger.type === "cron" && timeZoneLabel(trigger.timezone, locale)].filter(Boolean).join(" ");
}

/**
 * The automation's triggers that started a run. Empty when it was run by hand or they are no longer there, and for
 * runs older than the automation's last change: an edited trigger keeps its id, so it may not be what started them.
 */
export function runTriggers(
  { origin, createdAt }: Snapshot<Pick<AutomationRun, "origin" | "createdAt">>,
  { triggers, updatedAt }: Pick<Automation, "triggers" | "updatedAt">,
): AutomationTrigger[] {
  if (!(Date.parse(createdAt) >= Date.parse(updatedAt))) return [];
  const ids = (origin.kind === "github" ? origin.github : origin.schedule)?.matchedTriggerIds ?? [];
  return triggers.filter((trigger) =>
    Boolean(trigger.id) && ids.includes(trigger.id!) && (trigger.type === "github") === (origin.kind === "github"));
}

export function triggerListSummary(triggers: readonly SummaryTrigger[], locale: DokodLocale): string {
  const first = triggers[0];
  if (!first) return "";
  const label = triggerLabel(first, locale);
  return triggers.length === 1 ? label : t("automations.trigger.summaryMore", { label, count: triggers.length - 1 });
}

export function automationDisplayTimezone(triggers: readonly SummaryTrigger[]): string {
  const zones = new Set(triggers.flatMap((trigger) => trigger.type === "cron" ? [trigger.timezone] : []));
  return zones.size === 1 && !triggers.some((trigger) => trigger.type === "interval" || trigger.type === "once")
    ? (zones.values().next().value ?? browserTimezone())
    : browserTimezone();
}
