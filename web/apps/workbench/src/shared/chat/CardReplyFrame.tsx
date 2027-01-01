import type { ReactNode } from "react";
import type { ReplyQuote } from "@dokod/sdk";
import { cn } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../i18n";
import { useCopyFeedback } from "../useCopyFeedback";
import { AssistantMessageFooter } from "./AssistantMessageFooter";
import { cardReplyQuote } from "./cardQuote";
import { messageCopyFeedback } from "./MessageActionTooltip";

export interface CardReplyProps {
  /** Stable ID used by replies and by jumps back to this card. */
  cardId?: string;
  /** What a reply to the whole card quotes. */
  quote?: string;
  /** Absent where nothing can be sent. */
  onReply?: (quote: ReplyQuote) => void;
  /** When the card appeared in the conversation. */
  createdAt?: string | number;
}

/** Gives a card the footer of an assistant message: below it, shown while the card is pointed at or focused. */
export function CardReplyFrame({
  cardId,
  quote,
  onReply,
  createdAt,
  copyText = quote,
  className,
  children,
}: CardReplyProps & {
  /** What copying the card gives, when a quote of it is shorter. */
  copyText?: string;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const { copied, copy } = useCopyFeedback();
  const reply = cardId && quote ? () => cardReplyQuote(cardId, quote) : undefined;
  return (
    <div className={cn("dokod-card-reply-frame", className)} data-chat-message={cardId || undefined}>
      {children}
      {reply && copyText ? (
        <AssistantMessageFooter
          reply={onReply ? { label: t("common.handoffs.replyAction"), quote: reply, onReply: () => onReply(reply()) } : undefined}
          copy={{
            label: t("common.chat.messages.copyMessage"),
            copied,
            onCopy: (anchor) => void copy(copyText, messageCopyFeedback(anchor)),
          }}
          createdAt={createdAt}
        />
      ) : null}
    </div>
  );
}
