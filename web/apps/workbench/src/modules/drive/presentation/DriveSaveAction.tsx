import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { DropdownMenuItem } from "@dokod/ui-system/components/dropdown-menu";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { CheckIcon, CloudLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import { driveSaveKey, IDriveItemViewer, IDriveSaves, type DriveSaveSource } from "../contract";

// The production Server cannot save these sources yet. Empty this set to show their entries again.
const hiddenSaveKinds: ReadonlySet<DriveSaveSource["kind"]> = new Set(["inbox", "workspace"]);

export function useDriveSave(input?: DriveSaveSource) {
  const { t } = useDokodI18n();
  const service = useService(IDriveSaves);
  const viewer = useService(IDriveItemViewer);
  const key = input && !hiddenSaveKinds.has(input.kind) ? driveSaveKey(input) : "";
  const state = useSnapshot(service.store)[key || ""];
  const savedItem = state?.item;
  const saving = state?.status === "saving";
  const label = savedItem ? t("agent.deliverables.viewSavedInDrive")
    : saving ? t("drive.preview.savingToDrive") : t("drive.preview.saveToDrive");
  const icon = saving ? <Spinner size={14} aria-hidden />
    : savedItem ? <CheckIcon size={14} aria-hidden /> : <CloudLinedIcon size={14} aria-hidden />;
  const activate = () => {
    if (savedItem) viewer.openById(savedItem.id);
    else if (input && !saving) void service.save(input);
  };
  return { visible: Boolean(key), label, icon, savedItem, saving, activate };
}

export function DriveSaveAction({ input, variant = "icon", className, ...buttonProps }: {
  input: DriveSaveSource;
  variant?: "menu" | "icon" | "button";
  className?: string;
  "data-palette-action-btn"?: string;
  onMouseDown?: React.MouseEventHandler<HTMLButtonElement>;
}) {
  const { visible, label, icon, saving, activate } = useDriveSave(input);
  if (!visible) return null;
  if (variant === "menu") {
    return <DropdownMenuItem disabled={saving} onSelect={activate}>{icon}<span>{label}</span></DropdownMenuItem>;
  }
  const props = {
    className, disabled: saving, "aria-busy": saving,
    onClick: (event: React.MouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      activate();
    },
  };
  return variant === "button"
    ? <Button type="button" size="sm" variant="outline" {...buttonProps} {...props}>{icon}{label}</Button>
    : (
      <QuickTooltip label={label}>
        <span className={className ? `inline-flex ${className}` : "inline-flex"}>
          <BareIconButton {...props} className={undefined} aria-label={label}>{icon}</BareIconButton>
        </span>
      </QuickTooltip>
    );
}
