import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { TaskIcon } from "@dokod/ui-system/icons";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { useDokodI18n, type DokodTranslateFn } from "../i18n";

import type { TaskWorkspaceEnvironment } from "./taskWorkspaceLocation";

export function formatTaskWorkspaceEnvironmentText(
  environment: TaskWorkspaceEnvironment,
  t: DokodTranslateFn,
): { readonly label: string; readonly tooltip: string } {
  const label =
    environment.location === "local"
      ? t("assistant.tasksRail.environment.local")
      : t("assistant.tasksRail.environment.cloud");
  const workspace = environment.workspaceName?.trim() ?? "";
  if (!workspace || workspace === label) {
    return { label, tooltip: label };
  }
  const tooltip =
    environment.location === "local"
      ? t("assistant.tasksRail.environment.localWithWorkspace", { workspace })
      : t("assistant.tasksRail.environment.cloudWithWorkspace", { workspace });
  return { label, tooltip };
}

export function TaskWorkspaceEnvironmentTag({
  id,
  environment,
  className,
  tooltip = true,
}: {
  readonly id?: string;
  readonly environment?: TaskWorkspaceEnvironment | null;
  readonly className?: string;
  /** Off where hovering the row already opens the task card. */
  readonly tooltip?: boolean;
}) {
  const { t } = useDokodI18n();
  if (!environment) return null;
  const fallbackLabel =
    environment.location === "local"
      ? t("assistant.tasksRail.environment.localComputer")
      : t("assistant.tasksRail.environment.cloudComputer");
  const workspaceName = environment.workspaceName?.trim() || "";
  const displayLabel = workspaceName || fallbackLabel;
  const { tooltip: ariaTooltip } = formatTaskWorkspaceEnvironmentText(environment, t);
  const ariaLabel = workspaceName ? ariaTooltip : fallbackLabel;
  return (
    <QuickTooltip label={displayLabel} side="top" disabled={!tooltip}>
      <span
        id={id}
        className={className}
        data-location={environment.location}
        aria-label={ariaLabel}
      >
        {environment.location === "local" ? (
          <LocalRuntimeLinedIcon
            aria-hidden
            size={11}
            className="dokod-task-footer__env-icon dokod-workspace-local-icon"
          />
        ) : (
          <CloudRuntimeLinedIcon
            aria-hidden
            size={11}
            className="dokod-task-footer__env-icon"
          />
        )}
        <span className="dokod-task-footer__env-label">{displayLabel}</span>
      </span>
    </QuickTooltip>
  );
}

export function TaskWorkspaceEnvironmentIcon({
  environment,
  className,
  size = 14,
}: {
  readonly environment?: TaskWorkspaceEnvironment | null;
  readonly className?: string;
  readonly size?: number;
}) {
  const { t } = useDokodI18n();
  if (!environment) {
    return (
      <span className={className} aria-hidden="true">
        <TaskIcon aria-hidden size={size} />
      </span>
    );
  }
  const { tooltip } = formatTaskWorkspaceEnvironmentText(environment, t);
  return (
    <QuickTooltip label={tooltip}>
      <span
        className={className}
        data-location={environment.location}
        role="img"
        aria-label={tooltip}
      >
        {environment.location === "local" ? (
          <LocalRuntimeLinedIcon aria-hidden size={size} className="dokod-workspace-local-icon" />
        ) : (
          <CloudRuntimeLinedIcon aria-hidden size={size} />
        )}
      </span>
    </QuickTooltip>
  );
}
