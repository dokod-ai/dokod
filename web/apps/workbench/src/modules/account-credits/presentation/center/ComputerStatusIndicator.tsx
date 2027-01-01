import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { QuickTooltip } from "../../../../shared/QuickTooltip";
import { RunningBars } from "../../../../shared/RunningBars";

export type ComputerUsageStatus = "ongoing" | "paused" | "waking";

/** Status icon of a Cloud Computer in usage rows and drawers; `label` names it on hover and to screen readers. */
export function ComputerStatusIndicator({
  status = "ongoing",
  label,
}: {
  status?: ComputerUsageStatus;
  label: string;
}) {
  return (
    <QuickTooltip label={label}>
      <span className="ac-computer-status" role="img" aria-label={label}>
        {status === "ongoing" ? (
          <RunningBars className="dokod-thread-status-eq ac-computer-status-bars" aria-hidden="true" />
        ) : (
          <StatusDot tone={status === "waking" ? "blue" : "neutral"} size="xs" />
        )}
      </span>
    </QuickTooltip>
  );
}
