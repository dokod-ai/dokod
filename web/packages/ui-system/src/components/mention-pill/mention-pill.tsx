import { ThemedImage } from "../themed-image/ThemedImage";
import * as React from "react";

import {
  AppWindowIcon,
  CloseIcon,
  FileIcon,
  FolderFilledIcon,
  IssueIcon,
  TaskIcon
} from "#icons/system-icons";
import { cn } from "#lib/utils";
import {
  parseUiSoundAttribute,
  playUiSound,
  type UiSoundEffect
} from "#sound";
import { TruncatingPillLabel } from "./truncating-pill-label";

type MentionPillKind = "app" | "issue" | "thread" | "file";
type MentionPillFileKind = "file" | "folder";
type MentionPillDataAttributes = {
  [key: `data-${string}`]: string | number | boolean | undefined;
};

const mentionPillTokenByKind: Record<MentionPillKind, string> = {
  app: "var(--rich-text-mention-app)",
  issue: "var(--rich-text-mention-issue)",
  thread: "var(--rich-text-mention-thread)",
  file: "var(--brand-ink)"
};

const mentionPillDataKindByKind: Record<MentionPillKind, string> = {
  app: "app",
  issue: "task",
  thread: "thread",
  file: "file"
};

export interface MentionPillProps extends Omit<
  React.ComponentProps<"span">,
  "children"
> {
  fileKind?: MentionPillFileKind;
  iconUrl?: string | null;
  /** Custom identity visual, such as Avatar; takes precedence over iconUrl. */
  icon?: React.ReactNode;
  iconContainerProps?: React.ComponentProps<"span"> & MentionPillDataAttributes;
  fallbackIconProps?: React.SVGProps<SVGSVGElement> & MentionPillDataAttributes;
  kind: MentionPillKind;
  label: React.ReactNode;
  removable?: boolean;
  removeButtonProps?: React.ComponentProps<"button">;
  /** Optional Web Audio cue played when clicking an interactive pill (defaults to `"tick"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
  summary?: React.ReactNode;
  /** Non-shrinking trailing status/metadata kept visible when label truncates. */
  trailing?: React.ReactNode;
  tooltipEnabled?: boolean;
  withTooltipProvider?: boolean;
}

function MentionPill({
  className,
  fileKind = "file",
  iconUrl,
  icon,
  iconContainerProps,
  fallbackIconProps,
  kind,
  label,
  onClick,
  removable = kind === "file",
  removeButtonProps,
  sound,
  style,
  summary,
  trailing,
  tooltipEnabled = true,
  withTooltipProvider = true,
  ...props
}: MentionPillProps): React.JSX.Element {
  const isFile = kind === "file";
  const Icon = isFile
    ? fileKind === "folder"
      ? FolderFilledIcon
      : FileIcon
    : kind === "app"
      ? AppWindowIcon
      : kind === "issue"
        ? IssueIcon
        : TaskIcon;
  const color =
    isFile && fileKind === "folder"
      ? "var(--folder)"
      : mentionPillTokenByKind[kind];
  const dataKind = mentionPillDataKindByKind[kind];
  const normalizedIconUrl = iconUrl?.trim() ?? "";
  const [failedIconUrl, setFailedIconUrl] = React.useState<string | null>(null);
  const iconSizeClassName = "size-4";
  // Every kind uses the 16px (size-4) icon shell of the @agent (agent-target)
  // mention so pills share one size on the 4px grid.
  const iconShellClassName = "size-4";

  // 超出最大展示宽度时,标签截断为省略号;溢出时 hover 弹设计系统 Tooltip 看完整文本。
  const tooltipText = [label, summary]
    .filter(
      (part): part is string => typeof part === "string" && part.trim() !== ""
    )
    .join(" ");

  const resolvedSound: UiSoundEffect | false = sound !== undefined ? sound : "tick";
  const isInteractivePill = Boolean(onClick) || props.role === "button";
  const pillDataSound =
    sound === false
      ? "none"
      : sound !== undefined
        ? sound
        : isInteractivePill
          ? "tick"
          : undefined;
  const inheritedRemoveSound = parseUiSoundAttribute(
    (removeButtonProps as Record<string, unknown> | undefined)?.["data-sound"] as
      | string
      | undefined
  );
  const resolvedRemoveSound: UiSoundEffect | false =
    inheritedRemoveSound !== null
      ? inheritedRemoveSound
      : sound === false
        ? false
        : "off";

  const handlePillClick: React.MouseEventHandler<HTMLSpanElement> | undefined = onClick
    ? (event) => {
        const target = event.target as HTMLElement | null;
        if (
          resolvedSound !== false &&
          !target?.closest('[data-slot="mention-pill-remove"]')
        ) {
          playUiSound(resolvedSound, { event });
        }
        onClick(event);
      }
    : undefined;

  return (
    <span
      className={cn(
        // A pill sits on the baseline of the text around it. Its
        // items align by baseline and the icon opts out (self-center), so the
        // label's baseline is the pill's; an 18px line keeps it inside a 20px
        // text line instead of nudging it with offsets. It takes the size of
        // the text it sits in, so a line never mixes 13 and 14.
        "group relative inline-flex max-w-[min(100%,var(--agent-mention-max-width,16rem))] cursor-default items-baseline gap-1 overflow-hidden rounded-[var(--radius-badge)] bg-[color-mix(in_srgb,currentColor_14%,transparent)] px-[7px] py-[1px] align-baseline text-[length:inherit] font-medium !leading-[18px] no-underline transition-colors hover:bg-[color-mix(in_srgb,currentColor_22%,transparent)] [a[href]_&]:cursor-pointer [button_&]:cursor-pointer [[role=button]_&]:cursor-pointer [[role=link]_&]:cursor-pointer",
        onClick && "cursor-pointer",
        className
      )}
      data-agent-file-mention="true"
      data-agent-mention-kind={dataKind}
      data-slot="mention-pill"
      data-sound={pillDataSound}
      onClick={handlePillClick}
      style={{
        color,
        ...style
      }}
      {...props}
    >
      <span
        {...iconContainerProps}
        aria-hidden={removable ? undefined : true}
        className={cn(
          "relative grid shrink-0 place-items-center self-center",
          iconShellClassName,
          iconContainerProps?.className
        )}
      >
        {icon != null ? (
          <span
            className={cn(
              "col-start-1 row-start-1 inline-flex size-full items-center justify-center transition-opacity",
              removable && "group-hover:opacity-0 group-focus-within:opacity-0"
            )}
          >
            {icon}
          </span>
        ) : normalizedIconUrl && failedIconUrl !== normalizedIconUrl ? (
          <ThemedImage
            src={normalizedIconUrl}
            alt=""
            className={cn(
              "col-start-1 row-start-1 size-full rounded-[var(--radius-badge)] object-cover transition-opacity",
              removable && "group-hover:opacity-0 group-focus-within:opacity-0"
            )}
            decoding="async"
            loading="lazy"
            draggable={false}
            onError={() => {
              setFailedIconUrl(normalizedIconUrl);
            }}
          />
        ) : (
          <Icon
            {...fallbackIconProps}
            className={cn(
              "col-start-1 row-start-1 text-current transition-opacity",
              removable && "group-hover:opacity-0 group-focus-within:opacity-0",
              iconSizeClassName,
              fallbackIconProps?.className
            )}
            data-mention-pill-fallback-icon="true"
          />
        )}
        {removable ? (
          <button
            aria-label={removeButtonProps?.["aria-label"]}
            data-slot="mention-pill-remove"
            data-sound={resolvedRemoveSound === false ? "none" : resolvedRemoveSound}
            type="button"
            {...removeButtonProps}
            onClick={(event) => {
              if (!removeButtonProps?.disabled && resolvedRemoveSound !== false) {
                playUiSound(resolvedRemoveSound, { event });
              }
              removeButtonProps?.onClick?.(event);
            }}
            className={cn(
              "absolute top-1/2 left-1/2 inline-flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center text-[var(--text-secondary)] opacity-0 transition-opacity group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100",
              removeButtonProps?.className
            )}
          >
            <CloseIcon className="size-4" />
          </button>
        ) : null}
      </span>
      <TruncatingPillLabel
        tooltip={tooltipEnabled ? tooltipText : ""}
        withTooltipProvider={withTooltipProvider}
      >
        <span>{label}</span>
        {summary ? <span className="text-current"> {summary}</span> : null}
      </TruncatingPillLabel>
      {trailing ? (
        <span className="shrink-0 whitespace-nowrap">{trailing}</span>
      ) : null}
    </span>
  );
}

export { MentionPill };
export type { MentionPillKind };
