import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { useDokodI18n } from "../../../i18n";
import { preloadPlanUpgrade, type UpgradePoint } from "../../../shared/planUpgrade";
import { useUpgradeOffered } from "../../../shared/useUpgradeOffered";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { useLocalHandoff } from "../../agent/presentation/useLocalHandoff";
import { useCreateWorkspaceDialog } from "../../workspaces/presentation/createWorkspaceDialogContext";
import { IAccountCredits } from "../contract";
import { isTopPlan, paywallOffers, type PaywallOffer } from "../domain/credits";

/**
 * The ways past used-up Cloud Computer time for this account's plan: upgrade, top up credits (paid plans only, since
 * credits never lift the free plan) and switching to the local computer, or `offers` when given. The top plan is
 * never offered an upgrade. `lead` makes the first one the primary action. Switching moves the main conversation to
 * a connected Mac, or connects one when there is none; `local` replaces that, and null leaves it out where no local
 * computer can help.
 */
export function PaywallActions({
  from,
  size = "sm",
  className,
  lead = false,
  offers,
  local,
}: {
  /** Where these are shown, for the reports. */
  from: UpgradePoint;
  size?: "sm" | "xs";
  className?: string;
  lead?: boolean;
  offers?: readonly PaywallOffer[];
  local?: { readonly label: string; readonly busy?: boolean; run(): void } | null;
}) {
  const { t } = useDokodI18n();
  const credits = useService(IAccountCredits);
  const createWorkspace = useCreateWorkspaceDialog();
  const mac = useLocalHandoff();
  const { machineMinutes, plans } = usePaneSnapshot(credits.store);
  const plan = machineMinutes?.plan;
  const top = isTopPlan(plans, plan);
  useUpgradeOffered(from);
  return (
    <>
      {(offers ?? paywallOffers(plan)).filter(offer => offer !== "upgrade" || !top).map((offer, index) => {
        if (offer === "local" && (local === null || (!local && !mac.handoff && !createWorkspace))) return null;
        const run = () => {
          if (offer === "local") {
            if (local) local.run();
            else if (mac.handoff) mac.open();
            else createWorkspace?.open("local");
          }
          else credits.openCenter(offer === "topUp" ? "credit" : "plan", from);
        };
        return (
          <Button
            key={offer}
            type="button"
            variant={lead && index === 0 ? "default" : "outline"}
            size={size}
            className={className}
            disabled={offer === "local" && local?.busy}
            onPointerEnter={offer === "local" ? createWorkspace?.preload : offer === "topUp" ? () => credits.preloadCenter("credit") : () => preloadPlanUpgrade()}
            onFocus={offer === "upgrade" ? () => preloadPlanUpgrade() : undefined}
            onClick={run}
          >
            {offer === "upgrade" ? t("common.chat.recovery.plan")
              : offer === "topUp" ? t("common.chat.recovery.topUp")
              : local ? local.label
              : mac.handoff?.kind === "setUp" ? t("common.chat.recovery.localSetUp", { computer: mac.handoff.name })
              : t("common.chat.recovery.local")}
          </Button>
        );
      })}
    </>
  );
}
