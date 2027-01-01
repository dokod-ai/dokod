import { Button } from "@dokod/ui-system/components/button";
import { DokoSettingsIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { useDokodI18n } from "../../../i18n";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import type { AssistantSettingsSection, IAssistantService } from "../contract";
import { setupBlocker } from "../domain/setup";

/**
 * The home composer sends to the Assistant, which already maps to its computer, Agent
 * and model; choosing them belongs to Assistant settings. The toolbar surfaces
 * setup blockers with a direct fix action.
 */
export function AssistantSetupBlocker({
  service,
  placement = "end",
  onOpenSettings,
}: {
  service: IAssistantService;
  placement?: "end" | "top-start";
  onOpenSettings?: (section?: AssistantSettingsSection) => void;
}) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store);
  const blocked = setupBlocker(state.agent);
  if (!blocked) return null;
  return (
    <div
      className={
        placement === "top-start"
          ? "inline-flex min-w-0 flex-wrap items-center gap-2"
          : "mr-2 flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2"
      }
    >
      <p role="alert" className="m-0 type-small text-[var(--state-danger)]">
        {blocked}
      </p>
      {onOpenSettings ? (
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => onOpenSettings("general")}
        >
          <DokoSettingsIcon size={12} />
          <span>{t("assistant.ux.configureAction")}</span>
        </Button>
      ) : null}
    </div>
  );
}
