import {
  AudioFileIcon,
  FileArchiveIcon,
  FileCodeIcon,
  FileTextIcon,
  FolderIcon,
  ImageFileIcon,
  LinkIcon,
  SpreadsheetFileIcon,
  VideoFileIcon,
} from "@dokod/ui-system/icons";
import type { DriveItem } from "../contract";

export function DriveItemIcon({
  item,
  compact = false,
}: {
  item: Pick<DriveItem, "kind" | "contentSourceType" | "contentType" | "name">;
  compact?: boolean;
}) {
  const type = item.contentType;
  const [Icon, tone] =
    item.kind === "folder"
      ? [FolderIcon, "folder"]
      : item.contentSourceType === "link"
        ? [LinkIcon, "link"]
      : type.startsWith("image/")
        ? [ImageFileIcon, "image"]
        : type.startsWith("audio/")
          ? [AudioFileIcon, "audio"]
          : type.startsWith("video/")
            ? [VideoFileIcon, "video"]
            : /\.(zip|tar|gz|7z)$/i.test(item.name)
              ? [FileArchiveIcon, "archive"]
              : /\.(csv|xlsx?|ods)$/i.test(item.name)
                ? [SpreadsheetFileIcon, "sheet"]
                : /\.(json|tsx?|jsx?|py|go|css|html)$/i.test(item.name)
                  ? [FileCodeIcon, "code"]
                  : [FileTextIcon, "doc"];
  if (compact) return <Icon size={16} aria-hidden="true" className="drive-compact-icon" data-tone={tone} />;
  return (
    <span className="drive-item-icon" data-kind={item.kind} data-tone={tone} aria-hidden="true">
      <Icon size={17} />
    </span>
  );
}
