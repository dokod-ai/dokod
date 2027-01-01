import { createRichTextMentionMarkdown } from "@dokod/ui-rich-text/core";
import { stripWorkbenchPrefix } from "../../../shared/workbenchBase.ts";
const AUTOMATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function automationMentionMarkdown(id: string, title: string): string {
  const entityId = id.trim();
  if (!entityId) return "";
  const mention = (label: string) =>
    createRichTextMentionMarkdown({ providerId: "automation", entityId, label, scope: { scopeId: "dokod" } });
  // A title of nothing but "@" leaves no label.
  return mention(title) || mention(entityId);
}

export function parseAutomationMention(
  href: string,
  origin?: string,
): { id: string } | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  try {
    const url = origin ? new URL(trimmed, origin) : new URL(trimmed);
    if (url.protocol === "mention:") {
      if (
        url.hostname !== "automation" ||
        url.username ||
        url.password ||
        url.hash
      ) {
        return null;
      }
      const scope = url.searchParams.get("scopeId");
      if (scope && scope !== "dokod") return null;
      if (!/^\/[^/]+$/.test(url.pathname)) return null;
      const id = decodeURIComponent(url.pathname.slice(1));
      return AUTOMATION_ID_PATTERN.test(id) ? { id } : null;
    }
    if (
      origin &&
      url.origin === origin &&
      stripWorkbenchPrefix(url.pathname) === "/automations"
    ) {
      const id = (url.searchParams.get("automation") ?? "").trim();
      return AUTOMATION_ID_PATTERN.test(id) ? { id } : null;
    }
    return null;
  } catch {
    return null;
  }
}
