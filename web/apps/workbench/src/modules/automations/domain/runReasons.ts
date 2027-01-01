import type { DokodTranslateFn } from "../../../i18n";

const runReasons = new Set([
  "usage_limited",
  "computer_quota",
  "plan_limit",
  "decision_skipped",
  "decision_unavailable",
  "queue_full",
  "queue_expired",
  "admission_timeout",
  "user_cancelled",
  "execution_timeout",
  "turn_canceled",
  "automation_paused",
  "github_repository_disconnected",
  "automation_deleted",
  "project_archived",
  "target_invalid",
  "target_unavailable",
  "input_invalid",
  "model_unavailable",
  "turn_failed",
  "turn_interrupted",
  "dependency_unavailable",
  "computer_offline",
  "assistant_not_ready",
  "installation_in_progress",
  "not_installed",
  "installation_failed",
  "source_incompatible",
  "no_source",
  "credential_missing",
  "authentication_required",
]);

// What a started automation Run waits for before executing on a Thread.
const runWaitKeyMap: Readonly<Record<string, string>> = {
  queued: "queued",
  thread_busy: "threadBusy",
};

/** automationRunReasonLabel names a Run's reason; unknown codes fall back to localized failure copy. */
export function automationRunReasonLabel(t: DokodTranslateFn, reason: string): string {
  return runReasons.has(reason)
    ? t(`common.automationRun.reasons.${reason}`)
    : t("common.automationRun.reasons.unknown");
}

/** automationRunWaitLabel names what a started Run waits for, or "" when unknown. */
export function automationRunWaitLabel(t: DokodTranslateFn, wait: string): string {
  const key = runWaitKeyMap[wait];
  return key ? t(`common.automationRun.waits.${key}`) : "";
}
