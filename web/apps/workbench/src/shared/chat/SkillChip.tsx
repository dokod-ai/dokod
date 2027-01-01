import { useSyncExternalStore, type ComponentProps } from "react";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  AppWindowIcon,
  LaptopLinedIcon,
  LayersLinedIcon,
  ScaleLinedIcon,
  ShieldLinedIcon,
  WebIcon,
  WorkflowLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import {
  getSkillChipCatalogVersion,
  resolveKnownSkill,
  subscribeSkillChipCatalog,
} from "./skillChipCatalog";
import type { BuiltinSkillIconId } from "./promptTypes";
import { isWorkflowSkill } from "./workflowSkill";

export function SkillChipIcon({
  icon,
  size = 14,
}: {
  readonly icon?: BuiltinSkillIconId | "workflow" | null;
  readonly size?: number;
}) {
  switch (icon) {
    case "review":
      return <ScaleLinedIcon size={size} aria-hidden />;
    case "visual":
      return <LayersLinedIcon size={size} aria-hidden />;
    case "browser":
      return <WebIcon size={size} aria-hidden />;
    case "mac":
      return <LaptopLinedIcon size={size} aria-hidden />;
    case "board":
      return <AppWindowIcon size={size} aria-hidden />;
    case "bugfix":
      return <ShieldLinedIcon size={size} aria-hidden />;
    case "workflow":
      return <WorkflowLinedIcon size={size} aria-hidden />;
    default:
      return <SparklesLinedIcon size={size} aria-hidden />;
  }
}

export interface SkillChipPillProps {
  readonly slug: string;
  readonly prefix?: "/" | "$";
  readonly fallbackLabel?: string;
  readonly fallbackIcon?: BuiltinSkillIconId | null;
  readonly isEditable?: boolean;
  readonly removeButtonProps?: ComponentProps<"button">;
  readonly className?: string;
}

export function SkillChipPill({
  slug,
  prefix = "/",
  fallbackLabel,
  fallbackIcon,
  isEditable = false,
  removeButtonProps,
  className,
}: SkillChipPillProps) {
  const { t } = useDokodI18n();
  useSyncExternalStore(
    subscribeSkillChipCatalog,
    getSkillChipCatalogVersion,
    getSkillChipCatalogVersion,
  );
  const resolved = resolveKnownSkill(slug, { translate: t });
  const label = resolved?.label || fallbackLabel?.trim() || slug;
  const icon = isWorkflowSkill({ dir: slug })
    ? "workflow"
    : (resolved?.icon ?? fallbackIcon ?? undefined);

  return (
    <MentionPill
      kind="issue"
      icon={<SkillChipIcon icon={icon} size={13} />}
      label={label}
      className={className}
      removable={isEditable}
      removeButtonProps={removeButtonProps}
      withTooltipProvider={false}
      data-agent-skill-chip="true"
      data-skill-slug={slug}
      data-skill-prefix={prefix}
    />
  );
}
