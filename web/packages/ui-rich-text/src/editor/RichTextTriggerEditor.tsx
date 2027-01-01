import { MentionReference } from "../extensions/mentionReference.ts";
import { BlockMentionReference } from "../extensions/blockMentionReference.ts";
import { WorkspaceReference } from "../extensions/workspaceReference.ts";

/** Mention nodes required when composing the trigger surface with another Tiptap editor. */
export function createRichTextTriggerExtensions({
  removeActionAriaLabel,
  blockMentions = false
}: {
  removeActionAriaLabel?: string;
  blockMentions?: boolean;
} = {}) {
  return [
    WorkspaceReference.configure({ removeActionAriaLabel }),
    MentionReference,
    ...(blockMentions ? [BlockMentionReference] : [])
  ];
}

