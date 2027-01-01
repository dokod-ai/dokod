import {
  CollapseLinedIcon,
  MaximizeIcon,
  RestoreIcon,
} from "@dokod/ui-system/icons/system-icons";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import type { CompanionSidebarTabStripProps } from "../contract";
import { PanelPinButton } from "./PanelPinButton";

export type PanelWindowControlsProps = Omit<CompanionSidebarTabStripProps, "toggleMaximized"> & {
  /** Absent for a panel that cannot be maximized. */
  readonly toggleMaximized?: () => void;
  /** "left" over a native page, which would cover a tooltip below the row. */
  readonly tooltipSide?: "left";
};

/** The controls of the whole sidebar, whatever it shows: they end its first row. */
export function PanelWindowControls({
  label,
  compact,
  maximized,
  toggleMaximized,
  close,
  tooltipSide,
}: PanelWindowControlsProps) {
  const { t } = useDokodI18n();
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <PanelPinButton tooltipSide={tooltipSide} />
      {!compact && toggleMaximized ? (
        <QuickTooltip
          side={tooltipSide}
          label={maximized ? t("workspaces.preview.restoreSplitTitle") : t("workspaces.preview.maximizeTitle")}
        >
          <BareIconButton
            aria-label={
              maximized ? t("workspaces.preview.restoreSplitAria") : t("workspaces.preview.maximizePanelAria")
            }
            title=""
            onClick={toggleMaximized}
          >
            {maximized ? <RestoreIcon aria-hidden size={15} /> : <MaximizeIcon aria-hidden size={15} />}
          </BareIconButton>
        </QuickTooltip>
      ) : null}
      <QuickTooltip label={t("common.actions.collapse")} side={tooltipSide}>
        <BareIconButton
          aria-label={t("common.companionSidebar.collapseAction", { label })}
          sound="off"
          title=""
          onClick={() => close({ restoreFocus: true })}
        >
          <CollapseLinedIcon aria-hidden size={15} />
        </BareIconButton>
      </QuickTooltip>
    </div>
  );
}
