import { mergeAttributes, Node } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { mentionReferenceNodeName } from "./names.ts";
import { MentionReferenceNodeView } from "./MentionReferenceNodeView.tsx";

export const MentionReference = Node.create({
  name: mentionReferenceNodeName,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      entityId: {
        default: ""
      },
      label: {
        default: ""
      },
      presentation: {
        default: null
      },
      providerId: {
        default: ""
      },
      scope: {
        default: null
      },
      trigger: {
        default: "@"
      }
    };
  },

  parseHTML() {
    return [{ tag: "span[data-rich-text-mention-reference]" }];
  },

  renderHTML({ HTMLAttributes }) {
    const label =
      typeof HTMLAttributes.label === "string" ? HTMLAttributes.label : "";
    const displayLabel = label.trim().replace(/^@+/, "").trim();

    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-rich-text-mention-reference": "true",
        class:
          "inline-flex max-w-full items-center overflow-hidden rounded-md bg-transparency-block px-1.5 py-0.5 align-baseline type-small-strong text-[var(--text-primary)]"
      }),
      displayLabel ? `@${displayLabel}` : ""
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MentionReferenceNodeView, {
      as: "span",
      // Tiptap adds this wrapper outside the NodeView; it must share the pill's cap.
      className:
        "inline-flex max-w-[min(100%,var(--agent-mention-max-width,16rem))] align-baseline"
    });
  }
});
