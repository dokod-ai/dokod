import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@dokod/ui-system/components/dialog";
import { useDokodI18n } from "../../../../i18n";
import type { AccountCreditsService } from "../../contract";
import { CenterSession, Feedback } from "./Common";
import { TopUp } from "./Checkout";
import "./accountCenter.css";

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
  return (
    <Dialog open={open} onOpenChange={next => !next && onClose()}>
      <DialogContent
        layer="nested"
        className="dokod-dialog sm:max-w-[min(712px,100vw-32px)] max-h-[85vh] overflow-y-auto"
        closeLabel={t("common.actions.close")}
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{t("accountCenter.topup")}</DialogTitle>
        </DialogHeader>
        <div className="ac-shell ac-section">
          <CenterSession credits={credits}>
            <Feedback />
            <TopUp
              onUsage={() => {
                onClose();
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
