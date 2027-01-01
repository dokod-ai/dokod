import type { ReplyQuote } from "@dokod/sdk";
import type { ReactNode } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { QuickTooltip } from "../QuickTooltip";
import { CloseIcon, ReplyIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { extractInlineChoices } from "./inlineChoices";
import { stripMarkdownForPlainText } from "./textPreview";

export function ReplyQuoteBar({
  quote,
  note,
  onClear,
  children,
}: {
  quote: ReplyQuote;
  note?: string;
  onClear?: () => void;
  children?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const author =
    quote.role === "user"
      ? t("agent.conversation.currentUserFallback")
      : t("agent.conversation.assistantRole");
  return (
    <section
      className="dokod-reply-quote type-small"
      role="group"
      aria-label={t("agent.conversation.replyQuote.ariaLabel", { author })}
      data-reply-quote
      data-reply-target={quote.target.messageId}
      data-agent-annotation-exclude="true"
    >
      {children ?? (
        <div className="dokod-reply-quote__content">
          <ReplyQuoteLine quote={quote} />
        </div>
      )}
      {note ? <span className="dokod-reply-quote__note">{note}</span> : null}
      {onClear ? (
        <QuickTooltip label={t("agent.conversation.replyQuote.clearAria")} side="top">
          <BareIconButton
            title=""
            aria-label={t("agent.conversation.replyQuote.clearAria")}
            sound="off"
            onClick={onClear}
          >
            <CloseIcon size={14} aria-hidden />
          </BareIconButton>
        </QuickTooltip>
      ) : null}
    </section>
  );
}

export function ReplyQuoteLine({ quote }: { quote: ReplyQuote }) {
  const { t } = useDokodI18n();
  const author =
    quote.role === "user"
      ? t("agent.conversation.currentUserFallback")
      : t("agent.conversation.assistantRole");
  const rawExcerpt =
    quote.role === "assistant"
      ? extractInlineChoices(quote.excerpt).body.trim() || quote.excerpt
      : quote.excerpt;
  const cleanExcerpt =
    stripMarkdownForPlainText(rawExcerpt, { stripFencedCode: false }) ||
    rawExcerpt.replace(/`([^`]+)`/g, "$1").replace(/\s+/g, " ").trim();
  const chars = Array.from(cleanExcerpt);
  return (
    <>
      <ReplyIcon
        size={14}
        className={quote.role === "user" ? "-scale-x-100" : undefined}
        aria-hidden
      />
      <span className="shrink-0 font-medium">{author}</span>
      <span className="dokod-reply-quote__excerpt">
        {chars.slice(0, 160).join("")}
        {quote.truncated || chars.length > 160 ? "…" : ""}
      </span>
    </>
  );
}
