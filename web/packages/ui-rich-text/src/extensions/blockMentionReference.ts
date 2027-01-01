import { mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { MentionReference } from "./mentionReference.ts";
import { MentionReferenceNodeView } from "./MentionReferenceNodeView.tsx";
import { blockMentionReferenceNodeName } from "./names.ts";

export const BlockMentionReference = MentionReference.extend({
  name: blockMentionReferenceNodeName,
  group: "block",
  inline: false,

  parseHTML() {
    return [{ tag: "div[data-rich-text-block-mention-reference]" }];
  },

  renderHTML({ HTMLAttributes }) {
    const label =
      typeof HTMLAttributes.label === "string" ? HTMLAttributes.label : "";
    const displayLabel = label.trim().replace(/^@+/, "").trim();
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-rich-text-block-mention-reference": "true"
      }),
      displayLabel ? `@${displayLabel}` : ""
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MentionReferenceNodeView, { as: "div" });
  }
});
