import { useEffect, type ComponentProps } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import {
  IDriveItemSummaryCatalog,
  IDriveItemViewer,
  isPreviewImageResource,
  parseDriveItemMention,
  resolveDriveFileIconKey,
} from "../contract";
import { preloadDriveItemViewerDialog } from "./DriveItemViewerDialogGate";

export function DriveMentionPill({
  href,
  fallbackName,
  removable = false,
  removeButtonProps,
}: {
  href: string;
  fallbackName: string;
  removable?: boolean;
  removeButtonProps?: ComponentProps<"button">;
}) {
  const parsed = parseDriveItemMention(href);
  const itemId = parsed?.id ?? "";
  const catalog = useService(IDriveItemSummaryCatalog);
  const driveViewer = useService(IDriveItemViewer);
  const snapshot = useSnapshot(catalog.store);
  const entry = itemId ? snapshot.entries[itemId] : undefined;
  const hint = itemId ? snapshot.hints[itemId] : undefined;

  useEffect(() => {
    if (itemId) catalog.ensure(itemId);
  }, [catalog, itemId]);

  const item = entry?.status === "ready" ? entry.item : null;
  const kind = item?.kind ?? hint?.kind;
  const sourceType = item ? item.contentSourceType : hint?.contentSourceType;
  const contentType = item?.kind === "file" ? item.contentType : hint?.contentType;
  const label = fallbackName.trim() || item?.name?.trim() || hint?.name?.trim() || itemId;
  const iconName = item?.name?.trim() || hint?.name?.trim() || label;

  const warmDriveItem = (priority: "high" | "intent" = "intent") => {
    if (removable || !itemId || kind === "folder" || sourceType === "link") return;
    driveViewer.prefetchItemPreview(itemId, {
      preloadContent: true,
      priority,
    });
    const isImage = isPreviewImageResource(iconName, contentType);
    if (!isImage) {
      warmFileViewerForResource(iconName, contentType);
    }
    preloadDriveItemViewerDialog({ includeDocumentViewer: !isImage });
  };

  if (kind === "folder") {
    return (
      <MentionPill
        kind="file"
        fileKind="folder"
        label={label}
        className="top-0 max-w-full"
        removable={removable}
        removeButtonProps={removeButtonProps}
        withTooltipProvider
      />
    );
  }

  const iconKey =
    sourceType === "link"
      ? "link"
      : resolveDriveFileIconKey(iconName, contentType);

  return (
    <MentionPill
      kind="file"
      fileKind="file"
      icon={
        <img
          alt=""
          aria-hidden="true"
          className="size-full object-contain"
          decoding="async"
          draggable={false}
          src={bootstrapArtifactIconUrls[iconKey]}
        />
      }
      label={label}
      className="top-0 max-w-full"
      removable={removable}
      removeButtonProps={removeButtonProps}
      onPointerEnter={removable ? undefined : () => warmDriveItem("intent")}
      onPointerDown={
        removable
          ? undefined
          : (event) => {
              if (event.pointerType === "mouse" && event.button !== 0) return;
              warmDriveItem("high");
            }
      }
      onFocus={removable ? undefined : () => warmDriveItem("intent")}
      withTooltipProvider
    />
  );
}
