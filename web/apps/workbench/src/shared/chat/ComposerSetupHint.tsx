import { Button } from "@dokod/ui-system/components/button";
import { NavAgentsIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";

export interface ComposerSetupAction {
  readonly label: string;
  readonly open: () => void;
}

export function ComposerSetupHint({ action }: { action: ComposerSetupAction }) {
  const { t } = useDokodI18n();
  return (
    <div role="status" className="flex min-w-0 items-center gap-2 rounded-lg bg-[var(--surface-well)] px-3 py-1.5 text-xs text-[var(--text-secondary)]">
      <NavAgentsIcon aria-hidden size={16} className="shrink-0" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t("common.chat.composer.setupRequired")}</span>
      <Button type="button" variant="outline" size="xs" className="shrink-0" onClick={action.open}>
        {action.label}
      </Button>
    </div>
  );
}
