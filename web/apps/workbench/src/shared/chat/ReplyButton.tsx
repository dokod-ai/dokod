import { createContext, useContext, useState } from "react";
import type { ReplyQuote } from "@dokod/sdk";
import { ReplyIcon } from "@dokod/ui-system/icons/system-icons";
import { useActionPreview } from "../actionPreview";
import { previewInComposer } from "./composerPreview";
import { MessageActionTooltip } from "./MessageActionTooltip";
import { ReplyQuoteBar } from "./ReplyQuoteLine";

export const ShowAssistantReplyLabelContext = createContext(false);

/** Before the click, shows the message where the draft will quote it. */
function useReplyPreview(quote: (() => ReplyQuote) | undefined) {
  const [previewing, setPreviewing] = useState(false);
  const handlers = useActionPreview(
    quote
      ? (trigger) => {
          const shown = quote();
          if (!shown.target.messageId || !shown.excerpt.trim()) return undefined;
          const hide = previewInComposer(
            {
              kind: "reply",
              messageId: shown.target.messageId,
              bar: (note) => <ReplyQuoteBar quote={shown} note={note} onClear={() => undefined} />,
            },
            trigger,
          );
          if (!hide) return undefined;
          setPreviewing(true);
          return () => {
            hide();
            setPreviewing(false);
          };
        }
      : null,
  );
  return { previewing, handlers };
}

interface ReplyButtonProps {
  label: string;
  /** What the draft will quote; read only when the button is pointed at. */
  quote?: () => ReplyQuote;
  onReply?: () => void;
}

export function UserReplyButton({ label, quote, onReply }: ReplyButtonProps) {
  const { previewing, handlers } = useReplyPreview(quote);
  return (
    <MessageActionTooltip label={label} hidden={previewing}>
      <button type="button" aria-label={label} className="chat-message-button" onClick={onReply} {...handlers}>
        <ReplyIcon size={14} className="-scale-x-100" aria-hidden />
      </button>
    </MessageActionTooltip>
  );
}

export function AssistantReplyButton({ label, quote, onReply }: ReplyButtonProps) {
  const showLabel = useContext(ShowAssistantReplyLabelContext);
  const { previewing, handlers } = useReplyPreview(quote);
  if (!showLabel) {
    return (
      <MessageActionTooltip label={label} hidden={previewing}>
        <button type="button" aria-label={label} className="chat-message-button" onClick={onReply} {...handlers}>
          <ReplyIcon size={14} aria-hidden />
        </button>
      </MessageActionTooltip>
    );
  }
  return (
    <button type="button" className="chat-assistant-reply" onClick={onReply} {...handlers}>
      <ReplyIcon size={14} aria-hidden />
      <span className="chat-assistant-reply__label">{label}</span>
    </button>
  );
}
