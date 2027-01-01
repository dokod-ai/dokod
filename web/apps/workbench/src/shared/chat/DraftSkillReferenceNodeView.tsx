import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { DraftSkillReference } from "./draftRichExtensions";
import { SkillChipPill } from "./SkillChip";
import type { BuiltinSkillIconId } from "./promptTypes";

const VALID_SKILL_ICONS = new Set<BuiltinSkillIconId>([
  "review",
  "visual",
  "browser",
  "mac",
  "board",
  "bugfix",
]);

function readStringAttr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readIconAttr(value: unknown): BuiltinSkillIconId | null {
  if (typeof value !== "string") return null;
  return VALID_SKILL_ICONS.has(value as BuiltinSkillIconId)
    ? (value as BuiltinSkillIconId)
    : null;
}

export function DraftSkillReferenceNodeView({
  deleteNode,
  editor,
  node,
  selected,
}: NodeViewProps) {
  const slug = readStringAttr(node.attrs.slug);
  const prefix = node.attrs.prefix === "$" ? "$" : "/";
  const fallbackLabel = readStringAttr(node.attrs.label) || slug;
  const fallbackIcon = readIconAttr(node.attrs.icon);

  return (
    <NodeViewWrapper
      className={`inline-flex max-w-[min(100%,var(--agent-mention-max-width,16rem))] align-baseline${
        selected ? " is-selected" : ""
      }`}
      contentEditable={false}
      data-rich-text-skill-reference="true"
      data-skill-slug={slug}
      data-skill-prefix={prefix}
    >
      <SkillChipPill
        slug={slug}
        prefix={prefix}
        fallbackLabel={fallbackLabel}
        fallbackIcon={fallbackIcon}
        isEditable={editor.isEditable}
        className="top-0 max-w-full"
        removeButtonProps={{
          onMouseDown: (event) => {
            event.preventDefault();
            event.stopPropagation();
          },
          onClick: (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (editor.isEditable) deleteNode();
          },
        }}
      />
    </NodeViewWrapper>
  );
}

export const DraftSkillReferenceView = DraftSkillReference.extend({
  addNodeView() {
    return ReactNodeViewRenderer(DraftSkillReferenceNodeView, {
      as: "span",
      className:
        "inline-flex max-w-[min(100%,var(--agent-mention-max-width,16rem))] align-baseline",
    });
  },
});
