import { AddIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { preloadInstallAgentDialog } from "./InstallAgentDialogGate";

export function InstallAgentFlatCard({
  hasExistingAgents,
  listItem,
  testId = "install-agent-flat-card",
  onRequestOpen,
  onWarmWorkRegion,
  onPrepareCreate,
}: {
  hasExistingAgents: boolean;
  listItem: boolean;
  testId?: string;
  /** The page mounts one shared install dialog; the card only asks for it. */
  onRequestOpen(): void;
  onWarmWorkRegion(): void;
  onPrepareCreate(): void;
}) {
  const { t } = useDokodI18n();
  const cardLabel = hasExistingAgents
    ? t("computers.computer.installMenu.continueTrigger")
    : t("computers.computer.installMenu.trigger");
  const preload = () => {
    void preloadInstallAgentDialog();
    onWarmWorkRegion();
  };

  return (
    <div role={listItem ? "listitem" : undefined} className="flex min-w-0">
      <button
        type="button"
        data-testid={testId}
        aria-label={cardLabel}
        onPointerEnter={preload}
        onFocus={preload}
        onClick={() => {
          onPrepareCreate();
          onRequestOpen();
        }}
        data-compact={hasExistingAgents ? "true" : undefined}
        className="dokod-agent-install-card group/install-card"
      >
        <span aria-hidden="true" className="dokod-agent-install-card__icon">
          <AddIcon size={15} />
        </span>
        <span className="dokod-agent-install-card__title">{cardLabel}</span>
      </button>
    </div>
  );
}
