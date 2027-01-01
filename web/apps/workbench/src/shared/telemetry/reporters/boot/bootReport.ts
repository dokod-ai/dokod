import { normalizeTelemetryCode, type TelemetryProperties } from "@dokod/telemetry";
import { readPageTimings, type BootSurface } from "./pageTimings.ts";
import type { PageStart, TelemetrySignal } from "../../signals.ts";

/** How long a usable page may take over the steps that can follow, before it is reported without them. */
const LATE_STEPS_LIMIT_MS = 10_000;

/**
 * Follows one page load from the entry script to its first usable page and reports it once, as
 * `ready`, `error` or `abandoned`. A usable page is reported once the steps that can follow it are
 * in too, or as soon as the user leaves, hides the page or changes accounts. Nothing after that
 * counts, so signing in or moving between pages afterwards is never taken for a startup.
 */
export function followBoot(
  surface: BootSurface,
  page: Pick<PageStart, "entryUrl" | "startedAt">,
  report: (properties: TelemetryProperties) => void,
): (signal: TelemetrySignal) => void {
  const milestones: Record<string, number> = { app_start_ms: Math.round(page.startedAt) };
  let signedIn = false;
  let wasHidden = document.visibilityState === "hidden";
  let loaderTimedOut = false;
  let reported = false;
  /** Reports the page that became usable; null until it has. */
  let reportReady: (() => void) | null = null;
  let lateStepsLimit: ReturnType<typeof setTimeout> | undefined;

  const onVisibilityChange = () => {
    if (document.visibilityState !== "hidden") return;
    if (reportReady) reportReady();
    else wasHidden = true;
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  function finish(outcome: "ready" | "error" | "abandoned", at: number, extra: TelemetryProperties = {}): void {
    reported = true;
    clearTimeout(lateStepsLimit);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    report({
      outcome,
      surface,
      ...readPageTimings(page, surface, milestones.shell_ms, at),
      ...milestones,
      [`${outcome}_ms`]: Math.round(at),
      was_hidden: wasHidden,
      loader_timed_out: loaderTimedOut,
      ...extra,
    });
  }

  /** Steps that do not hold the page back and may come after it is usable. */
  function hasLateSteps(): boolean {
    return "loader_closed_ms" in milestones
      && (surface !== "home" || "input_ms" in milestones)
      // A transcript is read once and opens no connection.
      && (!signedIn || surface === "task_transcript" || "realtime_ms" in milestones);
  }

  return ({ name, at, detail }) => {
    if (reported || name === "event") return;
    if (reportReady && (name === "left" || name === "identity")) return reportReady();
    switch (name) {
      case "failed": {
        // The page was usable before this.
        if (reportReady) return;
        const stage = detail.stage !== "start" ? detail.stage : signedIn ? "session" : "account";
        return finish("error", at, { error_stage: stage, error_code: errorCode(detail.error) });
      }
      case "left":
        return finish("abandoned", at);
      case "loader_timed_out":
        loaderTimedOut = true;
        return;
      case "identity":
        signedIn = detail !== null;
        milestones.account_ms ??= Math.round(at);
        return;
      case "input_ms":
        // Other pages have inputs too, for a dialog or a search.
        if (surface !== "home") return;
    }
    milestones[name] ??= Math.round(at);
    // A signed-in home may show the last visit's cached screen first, and is ready only once its own data arrives.
    const waitsForData = surface === "home" && signedIn && !("home_data_ms" in milestones);
    if (!reportReady && "content_ms" in milestones && !waitsForData) {
      reportReady = () => finish("ready", at);
      lateStepsLimit = setTimeout(reportReady, LATE_STEPS_LIMIT_MS);
    }
    if (reportReady && hasLateSteps()) reportReady();
  };
}

/** A stable code, never the message: messages may quote user content. */
function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const { reason, kind, code, name } = error as Record<string, unknown>;
  return [reason, kind, code, name].map(normalizeTelemetryCode).find(Boolean);
}
