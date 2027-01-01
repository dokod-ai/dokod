import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { PanelIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { ICompanionSidebar, type CompanionSidebarScopeKey } from "../contract";

/** Toggles the active scope's unified right-hand companion sidebar. */
export function CompanionSidebarToggle({
  scopeKey,
}: {
  scopeKey: CompanionSidebarScopeKey;
}) {
  const { t } = useDokodI18n();
  const sidebar = useService(ICompanionSidebar);
  const { scopeKey: activeScopeKey, open, panelElementId } = useSnapshot(sidebar.store);
  if (!activeScopeKey || activeScopeKey !== scopeKey) return null;
  const label = open ? t("common.companionSidebar.collapse") : t("common.companionSidebar.open");
  return (
    <QuickTooltip label={label}>
      <BareIconButton
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelElementId || undefined}
        onClick={(event) => sidebar.toggle(scopeKey, { opener: event.currentTarget })}
      >
        <PanelIcon size={16} aria-hidden />
      </BareIconButton>
    </QuickTooltip>
  );
}
