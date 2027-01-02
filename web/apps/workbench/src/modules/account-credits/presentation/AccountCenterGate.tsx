import { Suspense, useEffect, useState } from "react";
import { subscribe, useSnapshot } from "valtio";
import { Dialog, DialogContent, DialogTitle } from "@dokod/ui-system/components/dialog";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { ensureI18nNamespaces, useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { planPreloadStore } from "../../../shared/planUpgrade";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import type { AccountOwner } from "./center/AccountStanding";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import type { AccountCenterSession } from "../application/accountCenterSession";
import type { AccountCreditsService } from "../contract";
export type { CenterEntry as AccountCenterEntry } from "../domain/center";

const withCopy = async <M,>(load: Promise<M>) => {
  const [mod] = await Promise.all([load, ensureI18nNamespaces(["accountCenter", "automations"])]);
  return mod;
};
const PlansPage = preloadableLazy(() => withCopy(import("./center/PlansPage")));
const TopUpDialog = preloadableLazy(() => withCopy(import("./center/TopUpDialog")));
const usage = preloadableLazy(() => withCopy(import("./center/UsagePage")), "usage");
export const UsagePage = usage.Component;
export const preloadUsagePage = usage.preload;
const OrderDialog = preloadableLazy(() => withCopy(import("./center/OrderDialog")));

export function preloadAccountCenter() {
  void PlansPage.preload().catch(() => undefined);
}

/** Loads the plans page and reads what it shows. */
export function preloadPlans(credits: AccountCreditsService) {
  preloadAccountCenter();
  credits.preloadCenter("plan");
}

/** The checkout dialog, loaded once there is a checkout to follow. */
function OrderGate({ credits, session }: { credits: AccountCreditsService; session: AccountCenterSession }) {
  const { order } = useSnapshot(session.store);
  const [used, setUsed] = useState(false);
  if (order && !used) setUsed(true);
  if (!used) return null;
  return (
    <OverlayErrorBoundary open={!!order?.shown} onDismiss={() => session.closeOrder()}>
      <Suspense fallback={null}>
        <OrderDialog.Component credits={credits} session={session} />
      </Suspense>
    </OverlayErrorBoundary>
  );
}

/** The full-screen plans dialog and, over whatever page is open, the dialog of a running checkout. */
export function AccountCenterGate({ credits, owner, onUsage }: { credits: AccountCreditsService; owner: AccountOwner; onUsage(): void }) {
  const { t } = useDokodI18n();
  const { plans, topup, failed, ready } = useSnapshot(credits.panel);
  const [topupUsed, setTopupUsed] = useState(false);
  if (topup && !topupUsed) setTopupUsed(true);
  const close = () => credits.closePlans();
  const closeTopUp = () => credits.closeTopUp();
  useEffect(() => {
    // The result of a checkout must not wait for its dialog to load.
    if (plans || topup) void OrderDialog.preload().catch(() => undefined);
  }, [plans, topup]);
  useEffect(() => subscribe(planPreloadStore, () => preloadPlans(credits)), [credits]);
  return (
    <>
      <OverlayErrorBoundary open={plans} onDismiss={close}>
        <Dialog open={plans} onOpenChange={open => !open && close()}>
          <DialogContent
            layer="nested"
            className="dokod-plans-dialog"
            closeButtonClassName="dokod-center-close"
            closeLabel={t("common.actions.close")}
            mobileMenuNavigation="independent"
            aria-describedby={undefined}
            onOpenAutoFocus={event => {
              if (event.target instanceof HTMLElement) {
                event.preventDefault();
                event.target.focus({ preventScroll: true });
              }
            }}
          >
            {failed ? (
              <div className="ac-loading">
                <DialogTitle className="sr-only">{t("accountCenter.failed")}</DialogTitle>
                <WorkbenchError
                  layout="block"
                  className="min-h-60"
                  title={t("accountCenter.failed")}
                  onRetry={() => credits.retryCenter()}
                />
              </div>
            ) : (
              <Suspense
                fallback={
                  <div className="ac-loading">
                    <DialogTitle>{t("common.status.loading")}</DialogTitle>
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-96 w-full" />
                  </div>
                }
              >
                <PlansPage.Component session={ready ? credits.session : null} owner={owner} />
              </Suspense>
            )}
          </DialogContent>
        </Dialog>
      </OverlayErrorBoundary>
      {topupUsed && (
        <OverlayErrorBoundary open={topup} onDismiss={closeTopUp}>
          <Suspense fallback={null}>
            <TopUpDialog.Component credits={credits} open={topup} onClose={closeTopUp} onUsage={onUsage} />
          </Suspense>
        </OverlayErrorBoundary>
      )}
      {ready && credits.session && <OrderGate credits={credits} session={credits.session} />}
    </>
  );
}
