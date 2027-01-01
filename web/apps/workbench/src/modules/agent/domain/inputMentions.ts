import { createRichTextMentionMarkdown, findRichTextMarkdownLinks, parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import type { InputMentions, MessageQuote, WebsiteComment } from "@dokod/sdk";
import type { DraftAttachmentReference } from "./models";
import { MESSAGE_QUOTE_MENTION_KIND, parseMessageQuotePayload, parseQuoteOrigin, type MessageQuotePayload } from "./messageQuoteMentions";
import {
  extractWebsiteCommentImageNames,
  parseWebsiteCommentMentionPayload,
  WEBSITE_COMMENT_MENTION_KIND,
  type WebsiteCommentMentionPayload,
} from "./websiteCommentMentions";

/**
 * Message quotes and website comments are composed as mention links carrying
 * their data in the link. dokod receives the text with a bare placeholder
 * [label](mention://<kind>/<id>) at each one's place and the data as typed
 * fields; history returns them the same way.
 */

/** The text and mentions dokod receives for a composed text. */
export function submittedInput(
  text: string,
  imageReference: (name: string) => DraftAttachmentReference | undefined,
  draftMessageQuotes?: Readonly<Record<string, MessageQuotePayload>>,
): { readonly text: string; readonly mentions: InputMentions } {
  const messageQuotes: MessageQuote[] = [];
  const websiteComments: WebsiteComment[] = [];
  const seen = new Set<string>();
  let cursor = 0;
  let out = "";
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    const kind = mention?.providerId.trim().toLowerCase();
    if (!mention || (kind !== MESSAGE_QUOTE_MENTION_KIND && kind !== WEBSITE_COMMENT_MENTION_KIND)) continue;
    const id = mention.entityId;
    const key = `${kind}/${id}`;
    if (!seen.has(key)) {
      if (kind === MESSAGE_QUOTE_MENTION_KIND) {
        const payload = draftMessageQuotes?.[id] ?? parseMessageQuotePayload(mention.scope?.payload);
        if (payload) messageQuotes.push(messageQuote(id, payload));
      } else {
        const payload = parseWebsiteCommentMentionPayload(mention.scope?.payload);
        if (payload) websiteComments.push(websiteComment(id, payload, imageReference));
      }
      seen.add(key);
    }
    out += text.slice(cursor, link.index) + createRichTextMentionMarkdown({ providerId: kind, entityId: id, label: mention.label });
    cursor = link.to;
  }
  return {
    text: out + text.slice(cursor),
    mentions: {
      ...(messageQuotes.length ? { messageQuotes } : {}),
      ...(websiteComments.length ? { websiteComments } : {}),
    },
  };
}

function messageQuote(id: string, payload: MessageQuotePayload): MessageQuote {
  if (payload.origin) return { id, text: payload.text, scope: payload.scope, origin: payload.origin };
  return {
    id, messageId: payload.messageId, role: payload.role, text: payload.text,
    ...(payload.startOffset !== undefined ? { startOffset: payload.startOffset, endOffset: payload.endOffset } : {}),
    ...(payload.prefix ? { prefix: payload.prefix } : {}),
    ...(payload.suffix ? { suffix: payload.suffix } : {}),
    ...(payload.scope ? { scope: payload.scope } : {}),
  };
}

function websiteComment(
  id: string,
  payload: WebsiteCommentMentionPayload,
  imageReference: (name: string) => DraftAttachmentReference | undefined,
): WebsiteComment {
  const common = { id, page: payload.page, selection: payload.selection, rect: { ...payload.rect } };
  if (payload.selection === "element") return { ...common, dom: payload.dom };
  const image = imageReference(payload.image);
  return image?.resourceId
    ? { ...common, imageResourceId: image.resourceId }
    : { ...common, imageAttachmentId: image?.attachmentId };
}

/**
 * The data of each mention an input carries, keyed by `${kind}/${id}`, in the
 * form a composed link carries it, so chips read history the same way.
 */
export interface MentionSource extends InputMentions {
  readonly content?: readonly { readonly attachmentId?: string; readonly name?: string }[];
}

export function mentionPayloads(inputs: readonly (MentionSource | null | undefined)[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const input of inputs) {
    if (!input) continue;
    for (const quote of input.messageQuotes ?? []) {
      const origin = parseQuoteOrigin(quote.origin);
      if (quote.id && quote.text && origin) {
        const payload: MessageQuotePayload = { text: quote.text, scope: "excerpt", origin };
        out.set(`${MESSAGE_QUOTE_MENTION_KIND}/${quote.id}`, JSON.stringify(payload));
        continue;
      }
      if (!quote.id || !quote.messageId || !quote.text || (quote.role !== "user" && quote.role !== "assistant")) continue;
      const payload: MessageQuotePayload = {
        messageId: quote.messageId, role: quote.role, text: quote.text,
        ...(quote.startOffset !== undefined && quote.endOffset !== undefined ? { startOffset: quote.startOffset, endOffset: quote.endOffset } : {}),
        ...(quote.prefix ? { prefix: quote.prefix } : {}),
        ...(quote.suffix ? { suffix: quote.suffix } : {}),
        ...(quote.scope === "message" || quote.scope === "excerpt" ? { scope: quote.scope } : {}),
      };
      out.set(`${MESSAGE_QUOTE_MENTION_KIND}/${quote.id}`, JSON.stringify(payload));
    }
    const names = new Map<string, string>();
    for (const block of input.content ?? []) {
      if (block.attachmentId && block.name) names.set(block.attachmentId, block.name);
    }
    for (const comment of input.websiteComments ?? []) {
      const rect = comment.rect;
      if (!comment.id || !comment.page || !rect) continue;
      const common = {
        version: 1 as const, page: comment.page,
        rect: { x: rect.x ?? 0, y: rect.y ?? 0, width: rect.width ?? 0, height: rect.height ?? 0 },
      };
      const payload = comment.selection === "rectangle"
        ? { ...common, selection: "rectangle" as const, image: names.get(comment.imageAttachmentId ?? "") ?? "" }
        : { ...common, selection: "element" as const, dom: comment.dom };
      out.set(`${WEBSITE_COMMENT_MENTION_KIND}/${comment.id}`, JSON.stringify(payload));
    }
  }
  return out;
}

/**
 * The names of the screenshot images an input's region comments show: from
 * composed links in its text, or from the comments history returned.
 */
export function regionImageNames(text: string, input?: MentionSource | null): Set<string> {
  const names = extractWebsiteCommentImageNames(text);
  const byId = new Map<string, string>();
  for (const block of input?.content ?? []) {
    if (block.attachmentId && block.name) byId.set(block.attachmentId, block.name);
  }
  for (const comment of input?.websiteComments ?? []) {
    const name = comment.selection === "rectangle" ? byId.get(comment.imageAttachmentId ?? "") : undefined;
    if (name) names.add(name);
  }
  return names;
}

/**
 * text with each placeholder carrying its data again, as the composer writes
 * it: an input taken back into the composer is sent again from there.
 */
export function composedText(text: string, payloads: ReadonlyMap<string, string>): string {
  let cursor = 0;
  let out = "";
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    const kind = mention?.providerId.trim().toLowerCase();
    if (!mention || mention.scope?.payload || (kind !== MESSAGE_QUOTE_MENTION_KIND && kind !== WEBSITE_COMMENT_MENTION_KIND)) continue;
    const payload = payloads.get(`${kind}/${mention.entityId}`);
    if (!payload) continue;
    out += text.slice(cursor, link.index) + createRichTextMentionMarkdown({ providerId: kind, entityId: mention.entityId, label: mention.label, scope: { payload } });
    cursor = link.to;
  }
  return out + text.slice(cursor);
}
