import { proxy, useSnapshot } from "valtio";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@dokod/ui-system/components/dialog";
import { useDokodI18n } from "../../../../i18n";
import type { AccountCreditsService } from "../../contract";
import { CenterSession } from "./Common";
import { TopUp } from "./Checkout";
import "./accountCenter.css";

const idle = proxy({ busyAction: "" });

/** Standalone top-up dialog, opened from usage, quota notices, or anywhere credits can be topped up. */
export default function TopUpDialog({
  credits,
  open,
  onClose,
  onUsage,
}: {
  credits: AccountCreditsService;
  open: boolean;
  onClose(): void;
  onUsage?: () => void;
}) {
  const { t } = useDokodI18n();
  const { ready } = useSnapshot(credits.panel);
  const session = ready ? credits.session : null;
  // While the order is placed its outcome is still to be told here.
  const paying = useSnapshot(session?.store ?? idle).busyAction === "checkout";
  const close = () => {
    if (paying) return;
    session?.clearError();
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={next => !next && close()}>
      <DialogContent
        layer="nested"
        showCloseButton={!paying}
        className="dokod-dialog sm:max-w-[min(712px,100vw-32px)] max-h-[85vh] overflow-y-auto"
        closeLabel={t("common.actions.close")}
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{t("accountCenter.topup")}</DialogTitle>
        </DialogHeader>
        <div className="ac-shell ac-section">
          <CenterSession credits={credits}>
            <TopUp
              onUsage={() => {
                close();
                if (onUsage) onUsage();
                else credits.selectUsageTab("credits");
              }}
              onPlans={() => credits.openCenter("plan", "usage_page")}
            />
          </CenterSession>
        </div>
      </DialogContent>
    </Dialog>
  );
}
