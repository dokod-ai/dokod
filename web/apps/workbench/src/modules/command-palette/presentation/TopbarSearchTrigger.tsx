import { type Ref } from "react";
import { SearchIcon } from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useShortcuts } from "../../../shared/useShortcuts";
import { useWorkbenchShell } from "../../workbench-shell/presentation";

export function TopbarSearchTrigger({
  open,
  buttonRef,
  onPreload,
  onClick,
}: {
  open: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  onPreload?: () => void;
  onClick: () => void;
}) {
  const { t } = useDokodI18n();
  const { railCollapsed } = useWorkbenchShell();
  const shortcuts = useShortcuts();
  const label = t("agent.navigation.globalSearchLabel");
  const shortcutLabel = shortcuts.label("openSearch");

  return (
    <QuickTooltip
      side={railCollapsed ? "right" : "top"}
      sideOffset={railCollapsed ? 10 : 8}
      disabled={open}
      label={
        <span className="inline-flex items-center gap-1.5">
          <span>{label}</span>
          {shortcutLabel && (
            <kbd className="rounded border border-[color-mix(in_srgb,var(--tooltip-pill-fg)_22%,transparent)] bg-[color-mix(in_srgb,var(--tooltip-pill-fg)_12%,transparent)] px-1 font-mono text-[10px] leading-4 text-[color-mix(in_srgb,var(--tooltip-pill-fg)_82%,transparent)]">
              {shortcutLabel}
            </kbd>
          )}
        </span>
      }
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`dokod-topbar-search-trigger${open ? " is-active" : ""}`}
        onPointerEnter={onPreload}
        onFocus={onPreload}
        onClick={(event) => {
          event.stopPropagation();
          playUiSound("tick");
          onClick();
        }}
      >
        <SearchIcon aria-hidden size={17} className="dokod-topbar-search-icon" />
      </button>
    </QuickTooltip>
  );
}
