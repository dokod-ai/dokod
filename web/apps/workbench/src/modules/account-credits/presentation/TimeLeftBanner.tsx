import { NoticeBanner } from "../../../shared/NoticeBanner";
import { useService } from "@dokod/infra/di";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAccountCredits } from "../contract";
import { PaywallActions } from "./PaywallActions";

const trialEnd: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

/**
 * Warns at the main composer while running Cloud Computers are about to use up the plan's time. The free estimate also explains the machine-minute conversion on hover.
 */
export function TimeLeftBanner() {
  const { t } = useDokodI18n();
  const credits = useService(IAccountCredits);
  const left = usePaneSnapshot(credits.store).timeLeft;
  if (!left) return null;
  const detail = left.paid || left.trialEndsAt ? null
    : t("common.credits.timeLeftEstimate", { machineMinutes: left.machineMinutes, minutes: left.minutes });
  return (
    <NoticeBanner className="chat-recovery" tone="warning" key={left.key} data-testid="time-left-banner" onDismiss={() => credits.dismissTimeLeft()}>
      <QuickTooltip label={detail} side="top" align="start" onceKey={false} contentClassName="max-w-[min(440px,calc(100vw-24px))] tabular-nums">
        <span role="status" className="chat-recovery__text">
          {left.trialEndsAt
            ? t("common.credits.timeLeftTrialEnds", { date: formatLocaleDateTime(left.trialEndsAt, trialEnd) })
            : t(left.paid ? "common.credits.timeLeftPaid" : "common.credits.timeLeftFree", { minutes: left.minutes })}
        </span>
      </QuickTooltip>
      <div className="chat-recovery__actions">
        <PaywallActions from="time_left_banner" size="xs" offers={left.paid ? ["topUp", "upgrade"] : ["upgrade"]} />
      </div>
    </NoticeBanner>
  );
}
