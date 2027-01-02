import "./fixedWorkspace.css";
import { CloseIcon, FolderIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { QuickTooltip } from "../QuickTooltip";
import { computerDisplayName } from "./mentions";
import type { FixedWorkspaceTagProps } from "./promptFolders";

/** The folder the composer stays on, above it until the user changes or removes it. */
export function FixedWorkspaceTag({
  folder,
  computer,
  open,
  disabled,
  onOpen,
  onRemove,
}: FixedWorkspaceTagProps) {
  const { t } = useDokodI18n();
  const name = [computer ? computerDisplayName(computer.name) : "", folder.name]
    .filter(Boolean)
    .join(" - ");
  const removeLabel = t("assistant.developer.fixedWorkspace.unpin");
  return (
    <div className="chat-fixed-workspace" data-testid="fixed-workspace-tag">
      <QuickTooltip
        label={`${t("assistant.developer.fixedWorkspace.tabFixed")} - ${[...folder.parents, folder].map((step) => step.name).join(" / ")}`}
        side="top"
      >
        <button
          type="button"
          className="chat-fixed-workspace__main"
          data-composer-palette-trigger="folder"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onOpen}
        >
          <FolderIcon size={14} aria-hidden />
          <span className="min-w-0 truncate">{name}</span>
          <span className="chat-fixed-workspace__status">
            {t("assistant.developer.fixedWorkspace.notice")}
          </span>
        </button>
      </QuickTooltip>
      <QuickTooltip label={removeLabel} side="top">
        <button
          type="button"
          className="chat-fixed-workspace__remove"
          disabled={disabled}
          aria-label={removeLabel}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onRemove}
        >
          <CloseIcon size={12} aria-hidden />
        </button>
      </QuickTooltip>
    </div>
  );
}
