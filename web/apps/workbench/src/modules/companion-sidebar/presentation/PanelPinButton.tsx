import { createContext, useContext } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { SplitDockLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";

/** Null where the panel has no choice: outside the sidebar, maximized, or too narrow to sit beside the page. */
export const PanelPinContext = createContext<{
  readonly pinned: boolean;
  readonly toggle: () => void;
} | null>(null);

/** Switches the sidebar between floating over the conversation and sitting beside it. */
export function PanelPinButton({ tooltipSide }: { readonly tooltipSide?: "left" }) {
  const { t } = useDokodI18n();
  const pin = useContext(PanelPinContext);
  if (!pin) return null;
  const label = t(pin.pinned ? "assistant.inbox.unpinSplit" : "assistant.inbox.pinSplit");
  return (
    <QuickTooltip side={tooltipSide} label={label}>
      <BareIconButton
        aria-label={label}
        aria-pressed={pin.pinned}
        title=""
        className={
          pin.pinned
            ? "rounded-full bg-[var(--nav-active-bg)] text-[var(--text-primary-strong,var(--text-primary))] hover:bg-[var(--nav-active-bg)]"
            : undefined
        }
        onClick={pin.toggle}
      >
        <SplitDockLinedIcon aria-hidden size={15} />
      </BareIconButton>
    </QuickTooltip>
  );
}
