import type { WebsiteCommentDraft } from "../../web-preview/contract";
import { extractWebsiteCommentIds, websiteCommentMention } from "./websiteCommentMentions";
export {
  INPUT_ATTACHMENT_BYTES,
  INPUT_IMAGE_BYTES,
  INPUT_TEXT_BYTES,
  inputBudgetError,
  isRunImageMime,
} from "../../../shared/chat/attachmentLimits";

/** Formats comments whose anchors are not already inline in the composer text. */
export function websiteCommentsText(comments: readonly WebsiteCommentDraft[]): string {
  if (!comments.length) return "";
  const anchors = comments
    .map((item, index) => websiteCommentMention(item, item.number ?? index + 1))
    .join("\n");
  const requests = comments
    .filter((item) => item.comment.trim())
    .map((item, index) =>
      comments.length === 1 ? item.comment.trim() : `#${item.number ?? index + 1} ${item.comment.trim()}`,
    )
    .join("\n\n");
  // Keep generated references in document body even if a user's later text has an unclosed code fence.
  return requests ? `${anchors}\n${requests}` : anchors;
}

export function websiteInputText(text: string, comments: readonly WebsiteCommentDraft[]): string {
  if (!comments.length) return text;
  const inlineIds = extractWebsiteCommentIds(text);
  const unlinked = comments.filter((item) => !inlineIds.has(item.id));
  if (!unlinked.length) return text;
  return [websiteCommentsText(unlinked), text].filter(Boolean).join("\n\n");
}
