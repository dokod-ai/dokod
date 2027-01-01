import { type ReactNode, type MouseEventHandler } from "react";
import { Card, CardPrimaryAction } from "#components/card";
import { Button } from "#components/button";
import { OverflowTooltip } from "#components/tooltip";
import {
  CloseIcon,
  FileIcon,
  FileArchiveIcon,
  FileTextIcon,
  FileCodeIcon,
  SpreadsheetFileIcon,
  PptFileIcon,
  AudioFileIcon,
  VideoFileIcon,
  ImageFileIcon,
  ZoomInIcon
} from "#icons/system-icons";
import { cn } from "#lib/utils";
import { useMobileSheetViewport } from "../../lib/mobile-sheet";

export interface ComposerAttachmentCardProps {
  name: string;
  preview?: ReactNode;
  status?: "ready" | "uploading" | "error";
  statusContent?: ReactNode;
  /** A labelled action shown under the name; the card turns horizontal to fit it. */
  action?: {
    label: string;
    onClick: MouseEventHandler<HTMLButtonElement>;
    disabled?: boolean;
  };
  removeAction?: {
    label: string;
    onClick: MouseEventHandler<HTMLButtonElement>;
    disabled?: boolean;
  };
  openLabel?: string;
  onOpen?: () => void;
  onOpenIntent?: () => void;
}

function fileIcon(name: string) {
  const extension = name.split(".").pop()?.toLowerCase();
  if (["zip", "rar", "7z", "gz", "tar", "bz2", "xz"].includes(extension ?? ""))
    return FileArchiveIcon;
  if (
    ["pdf", "doc", "docx", "odt", "txt", "md", "rtf"].includes(extension ?? "")
  )
    return FileTextIcon;
  if (["csv", "xls", "xlsx", "ods"].includes(extension ?? ""))
    return SpreadsheetFileIcon;
  if (["ppt", "pptx", "odp"].includes(extension ?? "")) return PptFileIcon;
  if (["mp3", "wav", "m4a", "ogg", "flac", "aac"].includes(extension ?? ""))
    return AudioFileIcon;
  if (["mp4", "mov", "webm", "mkv", "avi"].includes(extension ?? ""))
    return VideoFileIcon;
  if (
    [
      "png",
      "jpg",
      "jpeg",
      "webp",
      "gif",
      "svg",
      "heic",
      "avif",
      "bmp"
    ].includes(extension ?? "")
  )
    return ImageFileIcon;
  if (
    [
      "js",
      "ts",
      "tsx",
      "jsx",
      "py",
      "go",
      "rs",
      "json",
      "html",
      "css",
      "sh",
      "yaml",
      "yml"
    ].includes(extension ?? "")
  )
    return FileCodeIcon;
  return FileIcon;
}

/** Upload lifecycle and preview acquisition remain with the composer owner. */
export function ComposerAttachmentCard({
  name,
  preview,
  status = "ready",
  statusContent,
  action,
  removeAction,
  openLabel,
  onOpen,
  onOpenIntent
}: ComposerAttachmentCardProps) {
  const mobile = useMobileSheetViewport();
  const horizontal = Boolean(action) || (mobile && status === "error");
  const showZoomFeedback = Boolean(onOpen && preview && !statusContent);
  const Icon = fileIcon(name);
  const extensionStart = name.lastIndexOf(".");
  const extension = extensionStart > 0 ? name.slice(extensionStart) : "";
  const stem = extension ? name.slice(0, extensionStart) : name;
  return (
    <OverflowTooltip
      label={name}
      side="top"
      targetSelector=".truncate"
      alwaysShow={Boolean(preview && !horizontal)}
    >
      <div className="inline-flex shrink-0">
      <Card
        className={cn(
          "group/attachment relative flex size-24 shrink-0 flex-col gap-0 overflow-visible rounded-[var(--radius-control)] border-0 bg-transparent p-1 text-[var(--text-primary)] shadow-none has-[[data-slot=card-primary-action]:not(:disabled)]:hover:border-transparent has-[[data-slot=card-primary-action]:not(:disabled)]:hover:bg-transparent has-data-[slot=card-primary-action]:hover:shadow-none max-[640px]:size-20",
          status === "error" && "border-[var(--state-danger)]",
          horizontal && "w-56 max-[640px]:w-56"
        )}
        aria-label={name}
        aria-busy={status === "uploading" || undefined}
        data-composer-attachment-card="true"
        data-uploading={status === "uploading" ? "true" : undefined}
        data-upload-error={status === "error" ? "true" : undefined}
        onPointerEnter={onOpen ? onOpenIntent : undefined}
        onFocus={onOpen ? onOpenIntent : undefined}
        onMouseDown={(event) => {
          if (
            onOpen &&
            !(event.target instanceof Element && event.target.closest("button"))
          ) {
            // Preserve the composer draft focus so closing the preview lightbox
            // returns focus cleanly to the editor without losing the caret.
            event.preventDefault();
          }
        }}
      >
      <div
        className={cn(
          "flex size-full flex-col overflow-hidden rounded-[var(--radius-control)] border border-[var(--line-1)] bg-[var(--background-fronted)]",
          status === "error" && "border-[var(--state-danger)]",
          horizontal && "flex-row",
          removeAction &&
            "group-hover/attachment:[mask-image:radial-gradient(circle_at_calc(100%_-_6px)_6px,transparent_13px,black_13.5px)] group-focus-within/attachment:[mask-image:radial-gradient(circle_at_calc(100%_-_6px)_6px,transparent_13px,black_13.5px)] [@media(hover:none)]:[mask-image:radial-gradient(circle_at_calc(100%_-_6px)_6px,transparent_13px,black_13.5px)] [@media(pointer:coarse)]:group-hover/attachment:[mask-image:radial-gradient(circle_at_calc(100%_-_10px)_10px,transparent_15px,black_15.5px)] [@media(pointer:coarse)]:group-focus-within/attachment:[mask-image:radial-gradient(circle_at_calc(100%_-_10px)_10px,transparent_15px,black_15.5px)] [@media(hover:none)_and_(pointer:coarse)]:[mask-image:radial-gradient(circle_at_calc(100%_-_10px)_10px,transparent_15px,black_15.5px)]"
        )}
      >
        <div
          className={cn(
            "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[var(--transparency-block)] [&>img]:size-full [&>img]:object-cover [&>video]:size-full [&>video]:object-cover [&>div]:size-full [&>div>img]:size-full [&>div>img]:object-cover",
            horizontal && "h-full flex-none",
            horizontal && (action ? "w-14" : "aspect-square"),
            showZoomFeedback && "cursor-zoom-in"
          )}
        >
          <div
            className="flex size-full items-center justify-center [&>div]:size-full [&>img]:size-full [&>img]:object-cover [&>video]:size-full [&>video]:object-cover"
            data-composer-attachment-preview={preview ? "true" : undefined}
          >
            {preview ?? (
              <Icon
                className="m-auto size-9 text-[var(--text-tertiary)]"
                aria-hidden
              />
            )}
          </div>
          {showZoomFeedback ? (
            <span
              aria-hidden="true"
              data-composer-attachment-zoom="true"
              className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center bg-[color-mix(in_srgb,var(--black-stationary)_20%,transparent)] opacity-0 transition-opacity duration-[var(--duration-tactile)] ease-[var(--ease-out)] group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100 motion-reduce:transition-none [@media(hover:none)]:items-end [@media(hover:none)]:justify-start [@media(hover:none)]:bg-transparent [@media(hover:none)]:p-1.5 [@media(hover:none)]:opacity-100"
            >
              <span className="flex size-7 scale-[0.94] items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--black-stationary)_48%,transparent)] text-[var(--white-stationary)] ring-1 ring-[color-mix(in_srgb,var(--white-stationary)_18%,transparent)] backdrop-blur-[4px] transition-transform duration-[var(--duration-tactile)] ease-[var(--ease-out)] group-hover/attachment:scale-100 group-focus-within/attachment:scale-100 motion-reduce:scale-100 motion-reduce:transition-none [@media(hover:none)]:size-5 [@media(hover:none)]:scale-100">
                <ZoomInIcon className="size-3.5 [@media(hover:none)]:size-3" />
              </span>
            </span>
          ) : (
            <span className="pointer-events-none absolute inset-0 bg-[color-mix(in_srgb,var(--black-stationary)_8%,transparent)] opacity-0 transition-opacity group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100" />
          )}
          {statusContent && !horizontal ? (
            <div
              className={cn(
                "absolute inset-0 z-[2] flex items-center justify-center bg-[color-mix(in_srgb,var(--background-fronted)_80%,transparent)] type-meta",
                status === "error" && "text-[var(--state-danger)]"
              )}
            >
              {statusContent}
            </div>
          ) : null}
        </div>
        {horizontal ? (
          <div
            className={cn(
              "flex min-w-0 flex-1 flex-col px-2",
              action
                ? "justify-between py-1.5 max-[640px]:py-1"
                : "justify-center gap-1 pr-5"
            )}
          >
            <span className={cn("truncate type-meta-strong", action && "pr-3")}>
              {name}
            </span>
            {statusContent ? (
              <div
                className={cn(
                  "min-w-0 type-meta",
                  status === "error" && "text-[var(--state-danger)]",
                  action && "truncate"
                )}
              >
                {statusContent}
              </div>
            ) : null}
            {action ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="relative z-[2] max-w-full self-start"
                data-composer-attachment-action="true"
                disabled={action.disabled}
                onMouseDown={(event) => {
                  // Keep the caret in the draft, where the action may write.
                  event.preventDefault();
                }}
                onClick={action.onClick}
              >
                <span className="min-w-0 truncate">{action.label}</span>
              </Button>
            ) : null}
          </div>
        ) : !preview ? (
          <div
            className="flex w-full shrink-0 border-t border-[var(--line-1)] px-1.5 py-1 type-meta"
          >
            <span className="min-w-0 truncate">{stem}</span>
            <span className="shrink-0">{extension}</span>
          </div>
        ) : null}
      </div>
      {onOpen ? <CardPrimaryAction label={openLabel || name} onClick={onOpen} /> : null}
      {removeAction ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="pointer-events-none absolute right-0 top-0 z-[3] size-5 items-start justify-end rounded-full border-0 bg-transparent p-0 before:absolute before:-top-[3px] before:-right-0.5 before:-bottom-[5px] before:-left-1.5 [@media(pointer:coarse)]:before:hidden opacity-0 transition-opacity hover:bg-transparent active:bg-transparent disabled:cursor-not-allowed group-hover/attachment:pointer-events-auto group-hover/attachment:opacity-100 group-hover/attachment:disabled:pointer-events-auto group-focus-within/attachment:pointer-events-auto group-focus-within/attachment:opacity-100 group-focus-within/attachment:disabled:pointer-events-auto [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100 [@media(hover:none)]:disabled:pointer-events-auto [@media(pointer:coarse)]:size-11"
          data-composer-attachment-remove="true"
          aria-label={removeAction.label}
          disabled={removeAction.disabled}
          onMouseDown={(event) => {
            // Keep the editor focused so touch blur cannot move the card
            // before the browser dispatches its click.
            event.preventDefault();
          }}
          onClick={(event) => {
            event.stopPropagation();
            removeAction.onClick(event);
          }}
        >
          <span
            aria-hidden="true"
            data-composer-attachment-remove-disc="true"
            className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--text-inverted)] [@media(pointer:coarse)]:m-0.5 [@media(pointer:coarse)]:size-6 [@media(pointer:coarse)]:bg-[var(--background-fronted)] [@media(pointer:coarse)]:text-[var(--text-primary)] [@media(pointer:coarse)]:ring-1 [@media(pointer:coarse)]:ring-[var(--floating-edge)]"
          >
            <CloseIcon size={12} className="size-3" />
          </span>
        </Button>
      ) : null}
      </Card>
      </div>
    </OverflowTooltip>
  );
}
