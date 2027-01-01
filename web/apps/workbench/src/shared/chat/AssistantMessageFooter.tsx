import type { ReactNode } from "react";
import type { ReplyQuote } from "@dokod/sdk";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { CheckIcon, CopyIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { MessageActionTooltip } from "./MessageActionTooltip";
import { formatCompactMessageTimestamp, formatFullMessageTimestamp, parseMessageTimestampMs } from "./messageTimestamp";
import { AssistantReplyButton } from "./ReplyButton";
import { SaveToInboxButton } from "./SaveToInboxButton";

/** Reply, copy, save-to-inbox and time below something the assistant said: a published reply or a card. */
export function AssistantMessageFooter({
  reply,
  copy,
  saveToInbox,
  extraAction,
  createdAt,
}: {
  reply?: { readonly label: string; readonly quote?: () => ReplyQuote; readonly onReply?: () => void };
  copy?: { readonly label: string; readonly copied: boolean; readonly onCopy: (anchor: HTMLElement) => void };
  saveToInbox?: {
    readonly label: string;
    readonly savedItemId?: string;
    readonly saving?: boolean;
    readonly onSave: () => void;
  };
  extraAction?: ReactNode;
  createdAt?: string | number;
}) {
  const { locale } = useDokodI18n();
  const timeMs = parseMessageTimestampMs(createdAt);
  return (
    <footer className="chat-message-footer" data-agent-annotation-exclude="true">
      {reply || copy || saveToInbox || extraAction ? (
        <span className="chat-message-actions" role="group" data-copied={copy?.copied || undefined}>
          {reply ? (
            <span className="chat-message-action">
              <AssistantReplyButton {...reply} />
            </span>
          ) : null}
          {copy ? (
            <MessageActionTooltip label={copy.label}>
              <button
                type="button"
                data-sound="none"
                aria-label={copy.label}
                onClick={(event) => copy.onCopy(event.currentTarget)}
              >
                <CopyStateIcon
                  copied={copy.copied}
                  idleIcon={<CopyIcon size={14} aria-hidden />}
                  copiedIcon={<CheckIcon size={14} aria-hidden />}
                />
              </button>
            </MessageActionTooltip>
          ) : null}
          {saveToInbox ? (
            <SaveToInboxButton {...saveToInbox} />
          ) : null}
          {extraAction}
        </span>
      ) : null}
      {timeMs > 0 ? (
        <QuickTooltip label={formatFullMessageTimestamp(timeMs, locale) || undefined}>
          <time
            className="chat-message-time"
            dateTime={new Date(timeMs).toISOString()}
          >
            {formatCompactMessageTimestamp(timeMs, locale)}
          </time>
        </QuickTooltip>
      ) : null}
    </footer>
  );
}
