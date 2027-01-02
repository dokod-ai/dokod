import { Button } from "@dokod/ui-system/components/button";
import { useDokodI18n } from "../../../i18n";

/** AGENT_BUSY: nothing was changed; the user retries later or interrupts the tasks. */
export function AgentBusyPrompt({
  view,
  disabled,
  onLater,
  onInterrupt,
}: {
  view: { message: string; interruptLabel: string };
  disabled: boolean;
  onLater: () => void;
  onInterrupt: () => void;
}) {
  const { t } = useDokodI18n();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 type-meta text-[var(--text-secondary)]"
    >
      <span>{t(view.message)}</span>
      <Button variant="ghost" size="xs" disabled={disabled} onClick={onLater}>
        {t("computers.management.busy.tryLater")}
      </Button>
      <Button variant="outline" size="xs" disabled={disabled} onClick={onInterrupt}>
        {t(view.interruptLabel)}
      </Button>
    </div>
  );
}
