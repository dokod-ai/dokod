import type { ComponentProps } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { TooltipProvider } from "@dokod/ui-system/components/tooltip";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { LocalComputerLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { computerDisplayName, parseComputerMentionHref } from "../../../shared/chat/mentions";
import { IComputerDirectory } from "../../computer-directory/contract";

export function ComputerMentionPill({
  href,
  fallbackName,
  removable = false,
  removeButtonProps,
}: {
  readonly href: string;
  readonly fallbackName: string;
  readonly removable?: boolean;
  readonly removeButtonProps?: ComponentProps<"button">;
}) {
  const { t } = useDokodI18n();
  const computerId = parseComputerMentionHref(href)?.computerId ?? "";
  const directory = useService(IComputerDirectory);
  const snapshot = useSnapshot(directory.store.directory);
  const computer = computerId
    ? snapshot.computers.find((item) => item.computerId === computerId)
    : undefined;
  const label = computerDisplayName(fallbackName || computer?.name?.trim() || computerId);
  const isDraftOffline = removable && computer?.status === "offline";
  const offlineLabel = isDraftOffline ? t("common.commandPalette.sources.offline") : undefined;
  const offlineTooltip = isDraftOffline
    ? t("assistant.tasksRail.runtimeScene.offline", { computer: label })
    : undefined;
  const mergedRemoveButtonProps = removeButtonProps
    ? {
        ...removeButtonProps,
        "aria-label":
          removeButtonProps["aria-label"] ??
          t("common.chat.composer.removeAttachment", { name: label }),
      }
    : undefined;
  const Icon =
    computer?.kind === "local"
      ? LocalRuntimeLinedIcon
      : computer?.kind === "cloud"
        ? CloudRuntimeLinedIcon
        : LocalComputerLinedIcon;

  const pill = (
    <MentionPill
      kind="app"
      icon={<Icon size={13} aria-hidden />}
      label={label}
      trailing={
        offlineLabel ? (
          <span className="font-normal opacity-70" data-computer-status="offline">
            {offlineLabel}
          </span>
        ) : undefined
      }
      data-computer-status={isDraftOffline ? "offline" : undefined}
      className="top-0 max-w-full"
      removable={removable}
      removeButtonProps={mergedRemoveButtonProps}
      tooltipEnabled={!isDraftOffline}
      withTooltipProvider={false}
    />
  );

  if (!offlineTooltip) return pill;
  return (
    <TooltipProvider delayDuration={220} skipDelayDuration={100}>
      <QuickTooltip label={offlineTooltip} side="top" onceKey={false}>
        <span className="inline-flex min-w-0 max-w-full align-baseline">{pill}</span>
      </QuickTooltip>
    </TooltipProvider>
  );
}
