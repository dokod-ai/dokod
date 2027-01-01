import "./replyQuote.css";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@dokod/ui-system/components/tooltip";
import { ReplyIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { AgentMessageMarkdown } from "../../../shared/chat/ChatMarkdown";
import { extractInlineChoices } from "../../../shared/chat/inlineChoices";
import { formatCompactMessageTimestamp } from "../../../shared/chat/messageTimestamp";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { ReplyQuoteBar, ReplyQuoteLine } from "../../../shared/chat/ReplyQuoteLine";
import type { LeadingMessageQuoteMention } from "../domain/messageQuoteMentions";
import type { ReplyQuote as Quote } from "../domain/models";

export interface ReplyQuotePreviewContext {
  readonly fullText?: string;
  readonly createdAtMs?: number;
  readonly taskTitle?: string;
}

/** The same frozen quote is used for the draft and the accepted user input. */
export function ReplyQuote({
  quote,
  preview,
  note,
  onClear,
  onJump,
}: {
  quote: Quote;
  preview?: ReplyQuotePreviewContext;
  /** Said at the end of the line, before the clear button. */
  note?: string;
  onClear?: () => void;
  onJump?: () => void;
}) {
  const { locale, t } = useDokodI18n();
  const author =
    quote.role === "user"
      ? t("agent.conversation.currentUserFallback")
      : t("agent.conversation.assistantRole");
  const rawPreviewMarkdown = (preview?.fullText?.trim() || quote.excerpt).trim();
  const previewMarkdown =
    quote.role === "assistant"
      ? extractInlineChoices(rawPreviewMarkdown).body.trim() || rawPreviewMarkdown
      : rawPreviewMarkdown;
  const timestampLabel =
    preview?.createdAtMs && preview.createdAtMs > 0
      ? formatCompactMessageTimestamp(preview.createdAtMs, locale)
      : "";
  const content = <ReplyQuoteLine quote={quote} />;
  const triggerNode = onJump ? (
    <button
      type="button"
      aria-label={t("agent.conversation.replyQuote.jumpAria")}
      className="dokod-reply-quote__content"
      onClick={onJump}
    >
      {content}
    </button>
  ) : (
    <div
      className="dokod-reply-quote__content"
      tabIndex={previewMarkdown ? 0 : undefined}
    >
      {content}
    </div>
  );

  return (
    <ReplyQuoteBar quote={quote} note={note} onClear={onClear}>
      {previewMarkdown ? (
        <Tooltip delayDuration={240}>
          <TooltipTrigger asChild>{triggerNode}</TooltipTrigger>
          <TooltipContent
            side="top"
            align="start"
            sideOffset={6}
            variant="card"
            className="dokod-reply-quote-preview max-w-[min(34rem,calc(100vw-24px))] p-0"
          >
            <div className="dokod-reply-quote-preview__stack flex w-full min-w-0 flex-col">
              <div className="dokod-reply-quote-preview__header">
                <span className="dokod-reply-quote-preview__author">{author}</span>
                {timestampLabel ? (
                  <time className="dokod-reply-quote-preview__time tabular-nums">
                    {timestampLabel}
                  </time>
                ) : null}
                {preview?.taskTitle ? (
                  <span className="dokod-reply-quote-preview__tag">
                    {preview.taskTitle}
                  </span>
                ) : null}
              </div>
              <div className="dokod-reply-quote-preview__body max-h-[min(16rem,40vh)] overflow-y-auto px-3 py-2 text-left text-[12.5px] leading-[1.55] text-[var(--text-primary)]">
                <AgentMessageMarkdown content={previewMarkdown} />
              </div>
            </div>
          </TooltipContent>
        </Tooltip>
      ) : (
        triggerNode
      )}
    </ReplyQuoteBar>
  );
}

/**
 * Renders leading `mention://message-quote/...` passages inside a user bubble
 * with the same Option D whisper-hairline eyebrow style as `ReplyQuote`, while
 * preserving click-to-jump and hover full-passage Markdown preview.
 */
export function LeadingMessageQuotes({
  quotes,
  hasBody,
  onLinkClick,
}: {
  quotes: readonly LeadingMessageQuoteMention[];
  hasBody: boolean;
  onLinkClick?: (href: string) => void;
}) {
  const { t } = useDokodI18n();
  if (quotes.length === 0) return null;

  return (
    <>
      {quotes.map((quote, index) => {
        const isLast = index === quotes.length - 1;
        const payload = quote.payload;
        const author =
          payload?.role === "user"
            ? t("agent.conversation.currentUserFallback")
            : payload?.role === "assistant"
              ? t("agent.conversation.assistantRole")
              : "";
        const rawSource =
          payload && payload.startOffset !== undefined
            ? payload.text
            : quote.label || payload?.text || "";
        const cleanSource =
          stripMarkdownForPlainText(rawSource, { stripFencedCode: false }) ||
          rawSource.replace(/`([^`]+)`/g, "$1").replace(/\s+/g, " ").trim();
        const chars = Array.from(cleanSource);
        const excerpt =
          chars.length > 160 ? `${chars.slice(0, 160).join("")}…` : chars.join("");
        const fullText = payload?.text ?? "";
        const previewMarkdown =
          payload && payload.startOffset !== undefined
            ? fullText.replace(/\r?\n/gu, "  \n")
            : fullText;

        const rowContent = (
          <>
            <ReplyIcon
              size={12}
              className={payload?.role === "user" ? "-scale-x-100" : undefined}
              aria-hidden
            />
            {author ? <span className="shrink-0 font-medium">{author}</span> : null}
            <span className="dokod-reply-quote__excerpt">{excerpt}</span>
          </>
        );

        const trigger = onLinkClick ? (
          <button
            type="button"
            aria-label={t("agent.conversation.replyQuote.jumpAria")}
            className="dokod-reply-quote__content"
            onClick={() => onLinkClick(quote.href)}
          >
            {rowContent}
          </button>
        ) : (
          <div className="dokod-reply-quote__content">{rowContent}</div>
        );

        return (
          <section
            key={`${quote.id}:${index}`}
            className="dokod-reply-quote type-small"
            role="group"
            aria-label={
              author
                ? t("agent.conversation.replyQuote.ariaLabel", { author })
                : excerpt
            }
            data-reply-quote
            data-message-quote-eyebrow="true"
            data-standalone={isLast && !hasBody ? "true" : undefined}
            data-agent-annotation-exclude="true"
          >
            {fullText ? (
              <Tooltip>
                <TooltipTrigger asChild>{trigger}</TooltipTrigger>
                <TooltipContent
                  side="top"
                  align="start"
                  sideOffset={15}
                  variant="card"
                  className="dokod-message-quote-tooltip block max-h-72 w-auto max-w-[min(28rem,calc(100vw-24px))] overflow-y-auto break-words rounded-[var(--radius-card)] px-3.5 py-2.5 text-left"
                  onClick={(event) => {
                    event.stopPropagation();
                  }}
                >
                  <AgentMessageMarkdown
                    content={previewMarkdown}
                    className="dokod-message-quote-markdown"
                    onLinkClick={onLinkClick}
                  />
                </TooltipContent>
              </Tooltip>
            ) : (
              trigger
            )}
          </section>
        );
      })}
    </>
  );
}
