import { useEffect, useRef } from "react";
import { useSnapshot } from "valtio";
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator } from "@dokod/ui-system/components/dropdown-menu";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { billingText, isTier, useTierBilling } from "./tierBilling";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { RetryLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { trialText } from "./trialText";
import { standingText } from "./standingText";
import type { AccountCenterEntry } from "./AccountCenterGate";
import { Progress } from "@dokod/ui-system/components/progress";
import { CreditsEmptyBox } from "./CreditsEmptyBox";
import { CreditsLabel } from "./CreditsLabel";
import type { AccountCreditsService } from "../contract";
import { isTopPlan, minutesStanding, resolveCreditsDisplay, trialStanding, type MachineMinutes, type MinutesStanding } from "../domain/credits";
import { useDokodI18n } from "../../../i18n";

type CardAction = "plan" | "credit";

function cardActions(plan: string, standing: MinutesStanding, top: boolean): CardAction[] {
  if (plan === "free") return ["plan"];
  if (standing !== "creditsShort" && standing !== "overage") return [];
  return top ? ["credit"] : ["credit", "plan"];
}

/**
 * Same Account service as the model-source balance; only observe while visible. The card shows once machine minutes
 * are enforced for the account; before that the menu has no card.
 */
export function AccountCreditsMenuItem({
  service,
  onOpenCenter,
  onOpenUsage,
  onPreloadUsage,
}: {
  service: AccountCreditsService;
  onOpenCenter(entry: AccountCenterEntry): void;
  onOpenUsage(): void;
  onPreloadUsage(): void;
}) {
  const { t } = useDokodI18n();
  const ref = useRef<HTMLDivElement>(null);
  const state = useSnapshot(service.store);
  const billing = useTierBilling(service);
  useEffect(() => {
    if (ref.current) return service.observe(ref.current);
  }, [service]);

  const minutes = state.machineMinutes;
  if (!minutes) return <div ref={ref}><DropdownMenuSeparator /></div>;
  const standing = minutesStanding(minutes);
  const top = isTopPlan(state.plans, minutes.plan);
  const name = isTier(minutes.plan) ? t(`common.requestErrors.planTier.${minutes.plan}`) : minutes.plan;
  const actions = cardActions(minutes.plan, standing, top || (!state.plans && minutes.plan === "ultra"));
  const trial = trialStanding(minutes, Date.now());
  const status = !state.computersRunning && standing === "creditsShort" ? t("common.credits.pausedCredits")
    : !state.computersRunning && standing === "freeExhausted" ? t("common.credits.pausedFree")
    : trial ? trialText(t, trial) : standingText(t, standing, state.computersRunning);
  const paid = minutes.plan !== "free";

  return (
    <div ref={ref} className="dokod-credits-menu-wrap">
      <DropdownMenuGroup className="dokod-credits-card" data-tier={minutes.plan}>
        <div className="dokod-credits-card__head">
          <span className="dokod-credits-card__plan-name">
            {name}
            {billing && <small> {billingText(t, billing)}</small>}
          </span>
          {paid && (
            <DropdownMenuItem
              className="dokod-credits-card__plan"
              aria-haspopup="dialog"
              onPointerEnter={() => service.preloadCenter("plan")}
              onFocus={() => service.preloadCenter("plan")}
              onSelect={() => onOpenCenter("plan")}
            >
              <span>{t("common.credits.managePlan")}</span>
            </DropdownMenuItem>
          )}
        </div>
        <MinutesSummary
          minutes={minutes}
          onOpenUsage={onOpenUsage}
          onPreloadUsage={onPreloadUsage}
        />
        <CreditsRow service={service} />
        {status && <p className="dokod-credits-card__status" data-paused={standing === "creditsShort" || standing === "freeExhausted"}>{status}</p>}
        {actions.length > 0 ? (
          <div className="dokod-credits-card__actions">
            {actions.map((action, index) => (
              <DropdownMenuItem
                key={action}
                className="dokod-credits-card__action"
                data-primary={index === 0 || undefined}
                aria-haspopup="dialog"
                onPointerEnter={() => service.preloadCenter(action)}
                onFocus={() => service.preloadCenter(action)}
                onSelect={() => onOpenCenter(action)}
              >
                {t(action === "plan" ? "common.requestErrors.upgradePlan" : "common.credits.topUpCredits")}
              </DropdownMenuItem>
            ))}
          </div>
        ) : null}
      </DropdownMenuGroup>
    </div>
  );
}

/** Remaining machine minutes. Selecting the summary opens usage details. */
function MinutesSummary({
  minutes,
  onOpenUsage,
  onPreloadUsage,
}: {
  minutes: MachineMinutes;
  onOpenUsage(): void;
  onPreloadUsage(): void;
}) {
  const { t, locale } = useDokodI18n();
  const { usedMinutes, allowanceMinutes, leftMinutes, exhausted, windowEnd } = minutes;
  const remaining = exhausted ? 0 : Math.max(0, leftMinutes);
  const usedPercent = allowanceMinutes > 0 ? Math.min(100, 100 * usedMinutes / allowanceMinutes) : 0;
  const label = t("common.credits.machineMinutesUsedLabel");
  const used = usedMinutes.toLocaleString(locale);
  const allowance = allowanceMinutes.toLocaleString(locale);
  const date = windowEnd && t(
    minutes.plan === "free" || minutes.paidTrial ? "common.credits.planMinutesUntil" : "common.credits.resetsOn",
    { date: new Date(windowEnd).toLocaleDateString(locale, { month: "short", day: "numeric" }) },
  );
  const left = t("common.credits.minutesLeft", { minutes: remaining.toLocaleString(locale) });

  return (
    <DropdownMenuItem
      className="dokod-credits-card__usage"
      aria-label={[t("common.credits.usageDetailsAria"), `${label} ${used} / ${allowance}`, left, date].filter(Boolean).join(", ")}
      onPointerEnter={onPreloadUsage}
      onFocus={onPreloadUsage}
      onSelect={onOpenUsage}
    >
      <span className="dokod-credits-card__label">{label}</span>
      <p className="dokod-credits-card__left">
        <strong>{used}</strong>{" "}
        <span>/ {allowance}</span>
      </p>
      <Progress
        tone="brand"
        className="dokod-credits-card__bar"
        value={usedPercent}
        aria-label={label}
      />
      <p className="dokod-credits-card__label dokod-credits-card__summary">
        <span>{left}</span>
        {date && <span>{date}</span>}
      </p>
    </DropdownMenuItem>
  );
}

/** The credit balance: an empty box at 0 once the account paid for credits, nothing at 0 before that. */
function CreditsRow({ service }: { service: AccountCreditsService }) {
  const { t, locale } = useDokodI18n();
  const { result, error, refreshing, everToppedUp } = useSnapshot(service.store);
  const amount = result ? Number(result.availableCredits.replace(/,/g, "")) : undefined;
  const display = resolveCreditsDisplay(amount, everToppedUp);
  if (amount === undefined || display === "hidden") return null;
  if (display === "empty") {
    return (
      <div className="dokod-credits-card__credits dokod-credits-card__credits--empty">
        <CreditsLabel />
        <CreditsEmptyBox label={t("common.credits.noCredits")} compact />
      </div>
    );
  }
  return (
    <div className="dokod-credits-card__credits">
      <span className="dokod-credits-card__label">{t("common.credits.availableLabel")}</span>
      <span className="dokod-credits-card__balance">
        <RollingNumber value={amount.toLocaleString(locale)} />
        {error ? (
          <span className="dokod-credits-card__label">{t("common.credits.previousSuffix")}</span>
        ) : null}
        {error ? (
          <>
            <span role="status" className="sr-only">{t(error)}</span>
            <QuickTooltip label={t(error)}>
              <DropdownMenuItem
                className="dokod-credits-card__retry"
                aria-label={t("common.credits.retryAriaLabel")}
                disabled={refreshing}
                onSelect={event => {
                  event.preventDefault();
                  void service.refresh();
                }}
              >
                <RetryLinedIcon aria-hidden="true" size={12} />
              </DropdownMenuItem>
            </QuickTooltip>
          </>
        ) : null}
      </span>
    </div>
  );
}
