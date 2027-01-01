import type { ReportTabEvent } from "@dokod/remote-tab";

import { signalTelemetry } from "../../../shared/telemetry/signals.ts";

/** Reports how using the cloud Browser goes, with the place in the workbench where the user did it. */
export const reportFrom =
  (surface: "panel" | "card"): ReportTabEvent =>
  (name, properties) =>
    signalTelemetry("event", { name, properties: { surface, ...properties } });
