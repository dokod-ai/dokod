import { useEffect, useState, type JSX, type PointerEvent } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@dokod/ui-system/components/tooltip";
import { getWorkspaceReferencePresentation } from "./workspaceReferencePresentation.ts";
import { defaultRichTextTriggerText } from "../editor/richTextTriggerText.ts";

const richTextWorkspaceReferencePillClassName = "max-w-[18rem]";

export function WorkspaceReferenceNodeView({
  deleteNode,
  editor,
  extension,
  node,
  selected
}: NodeViewProps): JSX.Element {
  const [isEditable, setIsEditable] = useState(editor.isEditable);
  const attrs = node.attrs as {
    kind?: string;
    label?: string;
    path?: string;
  };
  const extensionOptions = extension.options as {
    removeActionAriaLabel?: string;
  };
  const kind = attrs.kind === "folder" ? "folder" : "file";
  const label = typeof attrs.label === "string" ? attrs.label : "";
  const path = typeof attrs.path === "string" ? attrs.path : "";
  const presentation = getWorkspaceReferencePresentation(label, path);
  const removeActionAriaLabel =
    typeof extensionOptions.removeActionAriaLabel === "string"
      ? extensionOptions.removeActionAriaLabel
      : defaultRichTextTriggerText.removeReferenceActionLabel;

  useEffect(() => {
    const syncEditable = () => {
      setIsEditable(editor.isEditable);
    };

    syncEditable();
    editor.on("transaction", syncEditable);
    editor.on("update", syncEditable);
    return () => {
      editor.off("transaction", syncEditable);
      editor.off("update", syncEditable);
    };
  }, [editor]);

  const handleRemove = (event: PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!editor.isEditable) {
      return;
    }
    deleteNode();
  };

  const showPathTooltip = Boolean(
    presentation.fullPath && presentation.fullPath !== presentation.displayLabel
  );
  const pill = (
    <MentionPill
      className={richTextWorkspaceReferencePillClassName}
      fileKind={kind}
      kind="file"
      label={presentation.displayLabel}
      removable={isEditable}
      tooltipEnabled={!showPathTooltip}
      removeButtonProps={
        isEditable
          ? {
              "aria-label": removeActionAriaLabel,
              onPointerDown: handleRemove,
              tabIndex: -1
            }
          : undefined
      }
    />
  );

  return (
    <NodeViewWrapper
      as="span"
      className={`inline-flex max-w-full align-baseline ${
        selected ? "is-selected" : ""
      }`}
      contentEditable={false}
      data-rich-text-workspace-reference="true"
    >
      {showPathTooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{pill}</TooltipTrigger>
          <TooltipContent
            className="max-w-md whitespace-normal break-all"
            sideOffset={8}
          >
            {presentation.fullPath}
          </TooltipContent>
        </Tooltip>
      ) : (
        pill
      )}
    </NodeViewWrapper>
  );
}
