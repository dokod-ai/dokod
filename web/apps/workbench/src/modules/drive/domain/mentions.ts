import { stripWorkbenchPrefix } from "../../../shared/workbenchBase.ts";
import { t } from "../../../i18n";

const DRIVE_ITEM_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function driveItemMentionHref(id: string): string {
  const trimmed = id.trim();
  if (!trimmed) return "";
  return `mention://drive-item/${encodeURIComponent(trimmed)}?scopeId=dokod`;
}

export function driveItemMentionMarkdown(id: string, name: string): string {
  const href = driveItemMentionHref(id);
  if (!href) return "";
  const label = (name.trim() || id.trim()).replace(/[\\[\]]/g, "\\$&");
  return `[${label}](${href})`;
}

export function parseDriveItemMention(
  href: string,
  origin?: string,
): { id: string } | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  try {
    const url = origin ? new URL(trimmed, origin) : new URL(trimmed);
    if (url.protocol === "mention:") {
      if (url.hostname !== "drive-item" || url.username || url.password || url.hash) {
        return null;
      }
      const scope = url.searchParams.get("scopeId");
      if (scope && scope !== "dokod") return null;
      if (!/^\/[^/]+$/.test(url.pathname)) return null;
      const id = decodeURIComponent(url.pathname.slice(1));
      return DRIVE_ITEM_ID_PATTERN.test(id) ? { id } : null;
    }
    if (
      origin &&
      url.origin === origin &&
      stripWorkbenchPrefix(url.pathname) === "/drive"
    ) {
      const id = (url.searchParams.get("item") ?? "").trim();
      return DRIVE_ITEM_ID_PATTERN.test(id) ? { id } : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function driveItemAskAssistantPrompt(item: {
  id: string;
  name: string;
  kind: "file" | "folder";
}): string {
  const mention = driveItemMentionMarkdown(item.id, item.name);
  if (!mention) return "";
  return item.kind === "folder"
    ? t("drive.mentions.askAssistantFolder", { mention })
    : t("drive.mentions.askAssistantFile", { mention });
}
