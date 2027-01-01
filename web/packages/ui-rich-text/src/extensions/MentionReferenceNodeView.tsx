import { MentionAvatar } from "./MentionAvatar.tsx";
import { useContext, type JSX } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import {
  RichTextMentionContentContext,
  RichTextMentionIconContext
} from "../editor/RichTextMentionIconContext.tsx";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import {
  resolveMentionPillIconUrl,
  resolveMentionPillKind
} from "./mentionPillPresentation.ts";
import { blockMentionReferenceNodeName } from "./names.ts";

function readStringAttr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function MentionReferenceNodeView({
  deleteNode,
  editor,
  node,
  selected
}: NodeViewProps): JSX.Element {
  const renderContent = useContext(RichTextMentionContentContext);
  const renderIcon = useContext(RichTextMentionIconContext);
  const label =
    typeof node.attrs.label === "string"
      ? node.attrs.label.trim().replace(/^@+/, "").trim()
      : "";
  const iconUrl = resolveMentionPillIconUrl({
    presentation: node.attrs.presentation,
    scope: node.attrs.scope
  });
  const kind = resolveMentionPillKind(
    readStringAttr(node.attrs.providerId),
    node.attrs.scope
  );
  const block = node.type.name === blockMentionReferenceNodeName;

  const content = renderContent?.(
    {
      providerId: readStringAttr(node.attrs.providerId),
      entityId: readStringAttr(node.attrs.entityId),
      label,
      scope: node.attrs.scope
    },
    {
      editable: editor.isEditable,
      remove: () => {
        if (editor.isEditable) deleteNode();
      }
    }
  );

  return (
    <NodeViewWrapper
      // Match MentionPill's cap so inline references do not reserve truncated text width.
      className={`${block ? "block w-full" : "inline-flex max-w-[min(100%,var(--agent-mention-max-width,16rem))] align-baseline"}${
        selected ? " is-selected" : ""
      }`}
      contentEditable={false}
      data-rich-text-block-mention-reference={block ? "true" : undefined}
      data-rich-text-mention-reference="true"
      data-mention-entity-id={readStringAttr(node.attrs.entityId) || undefined}
    >
      {content ?? (
        <MentionPill
          icon={
            renderIcon?.({
              providerId: readStringAttr(node.attrs.providerId),
              entityId: readStringAttr(node.attrs.entityId),
              label,
              scope: node.attrs.scope
            }) ??
            (node.attrs.presentation?.avatar ? (
              <MentionAvatar
                avatar={node.attrs.presentation?.avatar}
                label={label}
              />
            ) : undefined)
          }
          iconUrl={iconUrl || undefined}
          kind={kind}
          label={label}
          removable={false}
        />
      )}
    </NodeViewWrapper>
  );
}
