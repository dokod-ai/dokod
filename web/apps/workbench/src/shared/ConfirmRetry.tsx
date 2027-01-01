import { useState, type ReactElement, type ReactNode } from "react";
import { useDokodI18n } from "../i18n";
import { ConfirmPopover } from "./ConfirmPopover";

/** Asks before a message runs again; `trigger` is the retry button itself. */
export function ConfirmRetry({ trigger, triggerTooltip, disabled = false, onRetry }: {
  trigger: ReactElement;
  triggerTooltip?: ReactNode;
  disabled?: boolean;
  onRetry: () => void;
}) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  if (open && disabled) setOpen(false);
  return (
    <ConfirmPopover
      open={open && !disabled}
      onOpenChange={setOpen}
      side="top"
      title={t("common.chat.recovery.retryConfirm")}
      confirmLabel={t("common.actions.retry")}
      cancelLabel={t("common.actions.cancel")}
      onConfirm={() => {
        setOpen(false);
        onRetry();
      }}
      trigger={trigger}
      triggerTooltip={triggerTooltip}
    />
  );
}
