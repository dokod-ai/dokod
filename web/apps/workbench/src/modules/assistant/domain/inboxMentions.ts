export const INBOX_ITEM_MENTION_KIND = "inbox-item";

const INBOX_ITEM_ID_PATTERN = /^[^\s/\\]{1,128}$/;

export function inboxItemMentionHref(id: string): string {
  const trimmed = id.trim();
  if (!trimmed || !INBOX_ITEM_ID_PATTERN.test(trimmed)) return "";
  return `mention://${INBOX_ITEM_MENTION_KIND}/${encodeURIComponent(trimmed)}?scopeId=dokod`;
}

export function inboxItemMentionMarkdown(id: string, title: string): string {
  const href = inboxItemMentionHref(id);
  if (!href) return "";
  const label = (title.trim() || id.trim()).replace(/[\\[\]]/g, "\\$&");
  return `[${label}](${href})`;
}

export function parseInboxItemMention(href: string): { id: string } | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (
      url.protocol !== "mention:" ||
      url.hostname !== INBOX_ITEM_MENTION_KIND ||
      url.username ||
      url.password ||
      url.hash
    ) {
      return null;
    }
    for (const key of url.searchParams.keys()) {
      if (key !== "scopeId") return null;
    }
    const scope = url.searchParams.get("scopeId");
    if (scope && scope !== "dokod") return null;
    if (!/^\/[^/]+$/.test(url.pathname)) return null;
    const id = decodeURIComponent(url.pathname.slice(1));
    if (!id || id === "." || id === ".." || !INBOX_ITEM_ID_PATTERN.test(id)) return null;
    return { id };
  } catch {
    return null;
  }
}
