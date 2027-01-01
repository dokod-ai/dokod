import { IdleDeletionNotice } from "../../../shared/IdleDeletionNotice";
import { NoticeBanner } from "../../../shared/NoticeBanner";
import { type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { requestComputerChoice } from "../../../shared/computerChoice";
import { preloadPlanUpgrade, requestPlanUpgrade } from "../../../shared/planUpgrade";
import { useCurrentMinute } from "../../../shared/useCurrentMinute";
import { useUpgradeOffered } from "../../../shared/useUpgradeOffered";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAccountCredits, trialStanding } from "../../account-credits/contract";
import type { Computer } from "../domain/workspace";
import type { ComputerPage, RemovedComputer } from "@dokod/sdk";
import { useRemovalSeen } from "../../../shared/useRemovalSeen";
import { computerChoice, deletionDaysLeft, deletionShown, retentionBanner, retentionNotices } from "../../computer-directory/contract";

const dateOptions: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };
const hourOptions: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

/** The free time is spent, so using a computer no longer ends its idle deletion. */
function useTimeSpent(): boolean {
  return usePaneSnapshot(useService(IAccountCredits).store).machineMinutes?.exhausted === true;
}

/** A computer's scheduled deletion in the computer list: suspended past the plan, or an idle reminder. */
export function ComputerDeletionBadge({ computer }: { computer: Computer }) {
  const { t } = useDokodI18n();
  const spent = useTimeSpent();
  const deletion = computer.scheduledDeletion;
  const now = useCurrentMinute(!!deletion);
  if (!deletion || !deletionShown(deletion, now, spent)) return null;
  const count = deletionDaysLeft(deletion, now);
  const label =
    deletion.reason === "plan_limit"
      ? t("workspaces.retention.suspendedBadge", { count })
      : t("workspaces.retention.idleBadge", { count });
  return (
    <QuickTooltip label={t("workspaces.retention.filesNotKept")}>
      <StatusBadge
        role="status"
        data-testid="computer-deletion-badge"
        data-reason={deletion.reason}
        tone="idle"
        size="sm"
        label={label}
      />
    </QuickTooltip>
  );
}

/** Dismissal belongs to one deadline. A new date or a newly exhausted allowance remounts the notice. */
function ComputerNotice({ title, children, actions, testId, onDismiss, tone = "warning" }: {
  title?: ReactNode;
  children: ReactNode;
  actions: ReactNode;
  testId: string;
  tone?: "danger" | "warning" | "neutral";
  onDismiss?(): void;
}) {
  return (
    <NoticeBanner tone={tone} data-testid={testId} onDismiss={onDismiss}>
      <div role="status" className="chat-recovery__text flex flex-col gap-0.5">
        {title && <span className="type-small-strong">{title}</span>}
        <span className="type-small">{children}</span>
      </div>
      {actions && <div className="chat-recovery__actions dokod-computer-notice__actions">{actions}</div>}
    </NoticeBanner>
  );
}

export function ComputerRetentionNotices({
  computers,
  synced,
  displayName,
  onOpen,
  removed,
  pending,
}: {
  pending?: ComputerPage["pendingSuspension"];
  removed: readonly RemovedComputer[];
  computers: readonly Computer[];
  /** The list is confirmed; a cached one may still show a suspension that has ended. */
  synced: boolean;
  displayName(computer: Computer): string;
  onOpen(computer: Computer): void;
}) {
  const { t } = useDokodI18n();
  const credits = useService(IAccountCredits);
  const { timeLeft, machineMinutes } = usePaneSnapshot(credits.store);
  const spent = machineMinutes?.exhausted === true;
  const now = useCurrentMinute(!!pending || computers.some(computer => computer.scheduledDeletion));
  const projected = pending && Date.parse(pending.suspendAt) > now
    ? computers.filter(c => pending.computerIds.includes(c.computerId) && c.scheduledDeletion?.reason !== "plan_limit")
    : [];
  const { seen, dismissThrough } = useRemovalSeen();
  const news = removed.length ? retentionBanner(computers, removed, seen, now, spent) : null;
  const { suspended, idle } = retentionNotices(computers, now, spent);
  const choosable = synced && computerChoice(computers, machineMinutes?.limits?.maxRetained ?? 0, now) !== null;
  useUpgradeOffered(suspended || projected.length || spent && idle.length || news?.kind === "removed" && news.reason === "plan_limit" ? "computer_retention" : null);
  useUpgradeOffered(timeLeft && !timeLeft.paid ? "time_left_banner" : null);
  const upgrade = (
    <Button type="button" variant="outline" size="sm" className="shrink-0" onPointerEnter={() => preloadPlanUpgrade()} onFocus={() => preloadPlanUpgrade()} onClick={() => requestPlanUpgrade("computer_retention")}>
      {t("common.requestErrors.upgradePlan")}
    </Button>
  );
  return (
    <>
      {!spent && idle.length > 0 && (
        <IdleDeletionNotice
          key={JSON.stringify(idle.map(c => [c.computerId, c.scheduledDeletion!.deleteAt]))}
          computers={idle} now={now} displayName={displayName} onOpen={onOpen}
        />
      )}
      {spent && idle.map(computer => (
        <ComputerNotice
          key={JSON.stringify([computer.computerId, computer.scheduledDeletion!.deleteAt, spent])}
          tone="danger"
          testId={`computer-idle-notice-${computer.computerId}`}
          title={<>
            {machineMinutes.plan === "free" && (
              <>{t(trialStanding(machineMinutes, now)?.kind === "ended" ? "common.credits.trialEnded" : "common.credits.freeExhausted")} </>
            )}
            {t("workspaces.retention.idleTitle", {
              name: displayName(computer),
              date: formatLocaleDateTime(computer.scheduledDeletion!.deleteAt, hourOptions),
            })}
          </>}
          actions={upgrade}
        >
          {t("workspaces.retention.idleBodyEnded")}
        </ComputerNotice>
      ))}
      {suspended && (
        <ComputerNotice
          key={JSON.stringify(suspended.computers.map(c => [c.computerId, c.scheduledDeletion?.deleteAt, c.scheduledDeletion?.keepable]))}
          testId="computer-suspended-notice"
          title={t("workspaces.retention.suspendedTitle")}
          actions={<>
            {choosable && (
              <Button type="button" variant="link" size="sm" onClick={requestComputerChoice}>
                {t("workspaces.retention.keepAction")}
              </Button>
            )}
            {upgrade}
          </>}
        >
          {t("workspaces.retention.suspendedBody", {
            count: suspended.computers.length,
            names: suspended.computers.map(displayName).join(t("workspaces.retention.nameSeparator")),
            date: formatLocaleDateTime(suspended.deleteAt, dateOptions),
          })}
        </ComputerNotice>
      )}
      {pending && projected.length > 0 && (
        <ComputerNotice
          key={JSON.stringify([pending.suspendAt, projected.map(c => c.computerId)])}
          testId="computer-pending-suspension"
          actions={upgrade}
        >
          {t("workspaces.retention.pendingSuspension", {
            names: projected.map(displayName).join(t("workspaces.retention.nameSeparator")),
            suspend: formatLocaleDateTime(pending.suspendAt, hourOptions),
            deletion: formatLocaleDateTime(pending.earliestDeleteAt, hourOptions),
          })}
        </ComputerNotice>
      )}
      {news?.kind === "removed" && (
        <ComputerNotice
          key={news.at}
          tone="neutral"
          testId="computer-removed-notice"
          actions={news.reason === "plan_limit" ? upgrade : null}
          onDismiss={() => dismissThrough(news.at)}
        >
          {t(news.reason === "idle" ? "assistant.retention.removedIdle" : "assistant.retention.removedPlan", {
            names: news.computers.map(c => c.name).join(t("assistant.retention.nameSeparator")),
            date: formatLocaleDateTime(news.at, dateOptions),
          })}
        </ComputerNotice>
      )}
      {timeLeft && !timeLeft.paid && (
        <ComputerNotice
          key={timeLeft.key}
          testId="computer-time-left-notice"
          onDismiss={() => credits.dismissTimeLeft()}
          actions={
            <Button type="button" variant="link" size="sm" onClick={() => requestPlanUpgrade("time_left_banner")}>
              {t("common.requestErrors.upgradePlan")}
            </Button>
          }
        >
          {timeLeft.trialEndsAt
            ? t("common.credits.timeLeftTrialEnds", { date: formatLocaleDateTime(timeLeft.trialEndsAt, hourOptions) })
            : t("common.credits.timeLeftFree", { minutes: timeLeft.minutes })}
        </ComputerNotice>
      )}
    </>
  );
}
