import { createRichTextMentionMarkdown, findRichTextMarkdownLinks, parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import { t } from "../../../i18n";
import type { WebsiteCommentDraft, WebsiteCommentRect } from "../../web-preview/contract";
import { compactWebsiteDOMContext, type CompactWebsiteDOMContext } from "./websiteDOMContext";

export const WEBSITE_COMMENT_MENTION_KIND = "website-comment";
export const WEBSITE_COMMENT_CONTEXT_BYTES = 64 * 1024;

export type WebsiteCommentMentionPayload = {
  readonly version: 1;
  readonly page: string;
  readonly rect: WebsiteCommentRect;
} & (
  | { readonly selection: "element"; readonly dom: CompactWebsiteDOMContext; readonly image?: never }
  | { readonly selection: "rectangle"; readonly image: string; readonly dom?: never }
);

/** Canonical rich-text references keep their data across copy, history and queue edits. */
export function websiteCommentMentionPayload(comment: WebsiteCommentDraft, number: number): WebsiteCommentMentionPayload {
  const common = { version: 1 as const, page: comment.source.logicalUrl, rect: { ...comment.source.selection.rect } };
  return comment.content.type === "dom"
    ? { ...common, selection: "element", dom: compactWebsiteDOMContext(comment.content.context) }
    : { ...common, selection: "rectangle", image: `website-comment-${number}.png` };
}

export function websiteCommentMentionName(comment: WebsiteCommentDraft, number: number): string {
  if (comment.content.type === "image") return t("agent.composer.websiteComments.regionAnchor", { number });
  const target = comment.content.context.target;
  const label = target.text.trim().replace(/\s+/gu, " ") || `${target.tagName}${target.id ? `#${target.id}` : ""}`;
  return t("agent.composer.websiteComments.pageAnchor", { number, label: Array.from(label).slice(0, 60).join("") });
}

export function websiteCommentMention(comment: WebsiteCommentDraft, number: number): string {
  return createRichTextMentionMarkdown({ providerId: WEBSITE_COMMENT_MENTION_KIND, entityId: comment.id,
    label: websiteCommentMentionName(comment, number), scope: { payload: JSON.stringify(websiteCommentMentionPayload(comment, number)) } });
}

export function websiteCommentContextError(comment: WebsiteCommentDraft): string {
  // Use the largest supported image number so later mixed-input numbering cannot exceed this check.
  return new TextEncoder().encode(JSON.stringify(websiteCommentMentionPayload(comment, 32))).byteLength > WEBSITE_COMMENT_CONTEXT_BYTES
    ? t("agent.composer.websiteComments.contextTooLarge") : "";
}

/** Presentation reads only the bounded envelope; Server owns validation of the complete context. */
export function parseWebsiteCommentMentionPayload(
  value: string | undefined,
): WebsiteCommentMentionPayload | null {
  if (!value || new TextEncoder().encode(value).byteLength > WEBSITE_COMMENT_CONTEXT_BYTES) return null;
  try {
    const payload = JSON.parse(value) as Record<string, unknown>;
    if (!payload || payload.version !== 1 || typeof payload.page !== "string" || payload.page.length > 4096) return null;
    const page = new URL(payload.page);
    if (!["http:", "https:"].includes(page.protocol) || page.username || page.password) return null;
    const rect = payload.rect as WebsiteCommentRect | undefined;
    if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) return null;
    if (payload.selection === "rectangle") {
      return typeof payload.image === "string" &&
        /^website-comment-(?:[1-9]|[12]\d|3[0-2])\.png$/u.test(payload.image) &&
        payload.dom === undefined
        ? (payload as unknown as WebsiteCommentMentionPayload)
        : null;
    }
    if (payload.selection !== "element" || payload.image !== undefined || !payload.dom || typeof payload.dom !== "object") return null;
    const target = (payload.dom as { target?: { tagName?: unknown; selector?: unknown } }).target;
    return target && typeof target.tagName === "string" && !!target.tagName && typeof target.selector === "string" && !!target.selector
      ? (payload as unknown as WebsiteCommentMentionPayload)
      : null;
  } catch {
    return null;
  }
}

/** Collects all website-comment entity IDs currently referenced inline in markdown text. */
export function extractWebsiteCommentIds(text: string): Set<string> {
  const ids = new Set<string>();
  if (!text) return ids;
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (mention?.providerId === WEBSITE_COMMENT_MENTION_KIND && mention.entityId) {
      ids.add(mention.entityId);
    }
  }
  return ids;
}

/** Collects screenshot filenames (`website-comment-N.png`) referenced by rectangle mentions in text. */
export function extractWebsiteCommentImageNames(text: string): Set<string> {
  const names = new Set<string>();
  if (!text) return names;
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (mention?.providerId !== WEBSITE_COMMENT_MENTION_KIND) continue;
    const payload = parseWebsiteCommentMentionPayload(mention.scope?.payload);
    if (payload?.selection === "rectangle" && payload.image) {
      names.add(payload.image);
    }
  }
  return names;
}

/** Replaces (or removes when replacement is empty) every inline mention link matching `id`. */
export function replaceWebsiteCommentMention(
  text: string,
  id: string,
  replacement: string,
): { readonly text: string; readonly replaced: boolean } {
  if (!text) return { text, replaced: false };
  let cursor = 0;
  let result = "";
  let replaced = false;
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (mention?.providerId !== WEBSITE_COMMENT_MENTION_KIND || mention.entityId !== id) continue;
    result += text.slice(cursor, link.index) + replacement;
    cursor = link.to;
    replaced = true;
  }
  return { text: replaced ? result + text.slice(cursor) : text, replaced };
}
