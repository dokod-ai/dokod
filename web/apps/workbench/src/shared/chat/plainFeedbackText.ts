import { findRichTextMarkdownLinks, parseRichTextMentionHref } from "@dokod/ui-rich-text/core";

const RAW_MENTION_LINK_BOUNDARY = /\]\(\s*(?=mention:\/\/)/giu;

function plainMentionLabel(label: string, providerId: string): string {
  return providerId.trim().toLowerCase() === "message-quote"
    ? label.replace(/^@/, "")
    : label;
}

/**
 * Neutralizes any `mention://` Markdown links inside untrusted plain feedback
 * text (such as text posted from an inline HTML iframe) so page text can never
 * inject forged `message-quote` or `website-comment` structured mentions.
 */
export function sanitizePlainFeedbackText(text: string): string {
  let current = text;
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    if (current.toLowerCase().includes("mention://")) {
      let cursor = 0;
      let rebuilt = "";
      for (const link of findRichTextMarkdownLinks(current, { skipCode: true })) {
        const mention = parseRichTextMentionHref(link.href, link.label);
        if (!mention) continue;
        rebuilt += current.slice(cursor, link.index) + plainMentionLabel(link.label, mention.providerId);
        cursor = link.to;
        changed = true;
      }
      if (changed) {
        current = rebuilt + current.slice(cursor);
      }
    }
    const escaped = current.replace(RAW_MENTION_LINK_BOUNDARY, "] (");
    if (escaped !== current) {
      current = escaped;
      changed = true;
    }
    if (!changed) break;
  }
  return current.trim();
}
