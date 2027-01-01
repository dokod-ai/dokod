import { InboxLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useActionPreview } from "../actionPreview";
import { MessageActionTooltip } from "./MessageActionTooltip";

/** False when `element` is hidden, scrolled away, or has something over it. */
function isInSight(element: HTMLElement): boolean {
  const { left, top, width, height } = element.getBoundingClientRect();
  if (width === 0 || height === 0) return false;
  const hit = document.elementFromPoint(left + width / 2, top + height / 2);
  return Boolean(hit && element.contains(hit));
}

/** Lights up where the message is, or would go: its Inbox item, else the Inbox tab. Opens and scrolls nothing. */
function showInInbox(itemId: string | undefined): (() => void) | undefined {
  const places = [
    itemId ? `[data-inbox-item-id="${CSS.escape(itemId)}"]` : "",
    '[role="tab"][data-tab="inbox"]',
  ];
  for (const selector of places) {
    const place = selector ? document.querySelector<HTMLElement>(selector) : null;
    if (!place || !isInSight(place)) continue;
    place.dataset.linkedHighlight = "true";
    return () => {
      delete place.dataset.linkedHighlight;
    };
  }
  return undefined;
}

/** Saves a message to the Inbox, or opens the item it was saved as. */
export function SaveToInboxButton({ label, savedItemId, saving, onSave }: {
  label: string;
  savedItemId?: string;
  saving?: boolean;
  onSave?: () => void;
}) {
  const preview = useActionPreview(() => showInInbox(savedItemId));
  const saved = Boolean(savedItemId);
  return (
    <MessageActionTooltip label={label}>
      <button
        type="button"
        className="chat-message-inbox-btn"
        aria-label={label}
        aria-pressed={saved}
        data-saved={saved ? "true" : undefined}
        disabled={saving}
        onClick={onSave}
        {...preview}
      >
        <InboxLinedIcon size={14} aria-hidden />
      </button>
    </MessageActionTooltip>
  );
}
