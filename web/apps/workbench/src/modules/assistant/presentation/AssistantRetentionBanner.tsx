import { IdleDeletionNotice } from "../../../shared/IdleDeletionNotice";
import { requestWorkspaceSpotlight } from "../../../shared/workspaceSpotlight";
import { IAgentWorkbench } from "../../agent/contract";
import { NoticeBanner } from "../../../shared/NoticeBanner";
import { useCallback, useMemo } from "react";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { requestComputerChoice } from "../../../shared/computerChoice";
import { preloadPlanUpgrade, requestPlanUpgrade } from "../../../shared/planUpgrade";
import { useRemovalSeen } from "../../../shared/useRemovalSeen";
import { useCurrentMinute } from "../../../shared/useCurrentMinute";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAccountCredits, trialStanding } from "../../account-credits/contract";
import { PaywallActions } from "../../account-credits/presentation/PaywallActions";
import { computerChoice, IComputerDirectory, isLocalComputer, retentionBanner, type RetentionBanner } from "../../computer-directory/contract";

export interface AssistantRetention {
  readonly banner: RetentionBanner | null;
  /** The banner also says that used-up time stops this composer's messages. */
  readonly blocked: boolean;
  /** The refusal the banner explains, which is then not said a second time. */
  readonly notedRefusal: "time" | "limit" | undefined;
  /** The owner can choose now which computers the plan keeps. */
  readonly choosable: boolean;
  dismiss(): void;
}

/** The banner of the account's computers over a composer whose Agent is on `agentComputerId`, and dismissing a deletion already read (remembered in this browser). */
export function useAssistantRetention(agentComputerId: string): AssistantRetention {
  const directory = useService(IComputerDirectory);
  const minutes = usePaneSnapshot(useService(IAccountCredits).store).machineMinutes;
  const exhausted = minutes?.exhausted === true;
  const { computers, removed, synced } = usePaneSnapshot(directory.store.directory);
  const now = useCurrentMinute(computers.some((computer) => computer.scheduledDeletion));
  const { seen, dismissThrough } = useRemovalSeen();
  // A cached list may still show a schedule that a use has since cancelled.
  const banner = useMemo(
    () => (synced ? retentionBanner(computers, removed, seen, now, exhausted) : null),
    [computers, exhausted, now, removed, seen, synced],
  );
  const dismiss = useCallback(() => {
    if (banner?.kind === "removed") dismissThrough(banner.at);
  }, [banner, dismissThrough]);
  const blocked =
    exhausted && banner?.kind === "idle" &&
    computers.some((computer) => computer.computerId === agentComputerId && !isLocalComputer(computer.kind));
  const suspended = banner?.kind === "suspended" && banner.computers.some(c => c.computerId === agentComputerId);
  const notedRefusal = blocked ? "time" : suspended ? "limit" : undefined;
  const choosable = banner?.kind === "suspended" && computerChoice(computers, minutes?.limits?.maxRetained ?? 0, now) !== null;
  return useMemo(() => ({ banner, blocked, notedRefusal, choosable, dismiss }), [banner, blocked, notedRefusal, choosable, dismiss]);
}

/**
 * Tells the owner at the main composer that a computer was deleted, is suspended or is about to be deleted by its
 * schedule, and that its files go with it (docs/sandbox/usage.md §6).
 */
export function AssistantRetentionBanner({ banner, blocked, notedRefusal, choosable, dismiss }: AssistantRetention) {
  const { t } = useDokodI18n();
  const credits = useService(IAccountCredits);
  const minutes = usePaneSnapshot(credits.store).machineMinutes;
  const exhausted = minutes?.exhausted === true;
  const workbench = useService(IAgentWorkbench);
  if (!banner) return null;
  if (banner.kind === "idle" && !exhausted) {
    return (
      <IdleDeletionNotice
        key={JSON.stringify(banner.computers.map(c => [c.computerId, c.scheduledDeletion!.deleteAt]))}
        computers={banner.computers} now={Date.now()}
        onOpen={computer => {
          workbench.closeTaskDrawer();
          requestWorkspaceSpotlight(computer.computerId, { tab: "status" });
          workbench.navigate("workspaces");
        }}
      />
    );
  }
  const copy = {
    names: banner.computers.map((c) => c.name).join(t("assistant.retention.nameSeparator")),
    date: formatLocaleDateTime(banner.at, {
      month: "short",
      day: "numeric",
      ...(banner.kind === "idle" ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
    }),
  };
  const removed = banner.kind === "removed";
  const text = removed
    ? t(banner.reason === "idle" ? "assistant.retention.removedIdle" : "assistant.retention.removedPlan", copy)
    : banner.kind === "suspended"
      ? t("assistant.retention.suspended", copy)
      : t(
          minutes && trialStanding(minutes, Date.now())?.kind === "ended" ? (blocked ? "assistant.retention.idleTrialEndedBlocked" : "assistant.retention.idleTrialEnded")
          : blocked ? "assistant.retention.idleExhaustedBlocked" : "assistant.retention.idleExhausted",
          copy,
        );
  return (
    <NoticeBanner className="chat-recovery" tone={removed ? "neutral" : blocked ? "danger" : "warning"} data-testid="assistant-retention-banner" data-kind={banner.kind}
      key={JSON.stringify([banner.kind, banner.at, banner.computers.map(c => c.computerId), notedRefusal, exhausted])}
      required={!!notedRefusal} onDismiss={removed ? dismiss : undefined}>
      <span role="status" className="chat-recovery__text">{text}</span>
      <div className="chat-recovery__actions">
        {choosable ? (
          <Button type="button" variant="outline" size="xs" onClick={requestComputerChoice}>
            {t("assistant.retention.choose")}
          </Button>
        ) : null}
        {removed ? null : exhausted ? (
          // An Agent already off the cloud computers has nothing to switch.
          <PaywallActions from="composer_retention" size="xs" lead={blocked} local={blocked ? undefined : null} />
        ) : (
          <Button type="button" variant="outline" size="xs" onPointerEnter={() => preloadPlanUpgrade()} onFocus={() => preloadPlanUpgrade()} onClick={() => requestPlanUpgrade("composer_retention")}>
            {t("common.requestErrors.upgradePlan")}
          </Button>
        )}
      </div>
    </NoticeBanner>
  );
}
