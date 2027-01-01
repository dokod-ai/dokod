import { useLayoutEffect, useRef, useState } from "react";
import type { AssistantReply } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { cn } from "@dokod/ui-system/utils";
import { PencilLinedIcon, SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { ChevronDownIcon, ChevronUpIcon } from "@dokod/ui-system/icons/system-icons";
import { cardQuote } from "../../../shared/chat/cardQuote";
import { CHANNEL_REPLY_PREFIX } from "../../../shared/chat/messageContextTarget";
import { CardReplyFrame, type CardReplyProps } from "../../../shared/chat/CardReplyFrame";
import { QuoteSource } from "../../../shared/chat/QuoteSource";
import {
  normalizeProactiveCategoryKey,
  proactiveCategoryTone,
} from "../domain/proactiveSuggestions";
import { useDokodI18n } from "../../../i18n";

type ProactiveItem = NonNullable<AssistantReply["proactiveSuggestion"]>["items"][number];

export interface ProactiveSuggestionBubbleProps {
  readonly reply: AssistantReply;
  readonly disabled?: boolean;
  onFollowUp?(prompt: string): void;
  onReply?: CardReplyProps["onReply"];
}

function ProactiveDetail({ text }: { readonly text: string }) {
  const { t } = useDokodI18n();
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 2);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <>
      <p
        ref={ref}
        // Selecting truncated text would quote words the reader cannot see.
        data-agent-annotation-exclude={!expanded && overflows ? "true" : undefined}
        className={cn(
          "m-0 mt-0.5 text-[13px] leading-5 text-[var(--text-secondary)]",
          expanded ? "[overflow-wrap:anywhere] [text-wrap:pretty]" : "dokod-clamp-text",
        )}
      >
        <SoftWrapText text={text} />
      </p>
      {expanded || overflows ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          // Offsets the button's padding and 1px border so its text lines up with the detail.
          className="-ml-[9px] text-[var(--brand-ink)] hover:text-[var(--brand-ink)] aria-expanded:bg-transparent aria-expanded:text-[var(--brand-ink)] aria-expanded:hover:bg-[var(--transparency-hover)]"
          aria-expanded={expanded}
          onClick={() => setExpanded(prev => !prev)}
        >
          <span>{t(expanded ? "common.actions.collapse" : "common.actions.expand")}</span>
          {expanded ? <ChevronUpIcon size={13} aria-hidden /> : <ChevronDownIcon size={13} aria-hidden />}
        </Button>
      ) : null}
    </>
  );
}

function ProactiveItemRow({
  item,
  index,
  disabled,
  onFollowUp,
}: {
  readonly item: ProactiveItem;
  readonly index: number;
  readonly disabled: boolean;
  onFollowUp?(prompt: string): void;
}) {
  const { t } = useDokodI18n();
  const prompt = (item.suggestedAction || item.title).trim();
  return (
    <li className="col-span-full grid grid-cols-subgrid items-start border-t border-[var(--border-1)] py-3 first:border-t-0 first:pt-2.5">
      <StatusBadge
        tone={proactiveCategoryTone(item.category)}
        size="sm"
        label={t(`assistant.proactive.categories.${normalizeProactiveCategoryKey(item.category)}`)}
        className="w-full justify-center [&>[data-slot=status-badge-dot]]:hidden"
      />
      <div className="min-w-0 @max-[400px]:col-span-2">
        <div className="break-words text-[14px] font-semibold leading-5 text-[var(--surface-ink)]">
          {item.title}
        </div>
        {item.detail ? <ProactiveDetail text={item.detail} /> : null}
      </div>
      {onFollowUp && prompt ? (
        <div className="-mt-0.5 grid items-center justify-items-end whitespace-nowrap @max-[400px]:col-start-2 @max-[400px]:mt-1 @max-[400px]:justify-items-start">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={() => onFollowUp(prompt)}
            className="-mr-2 @max-[400px]:mr-0 @max-[400px]:-ml-2"
            data-testid={`proactive-follow-up-${index + 1}`}
          >
            <span>{t("assistant.proactive.followUpAction")}</span>
            <PencilLinedIcon aria-hidden size={12} />
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function ProactiveSuggestionBubble({
  reply,
  disabled = false,
  onFollowUp,
  onReply,
}: ProactiveSuggestionBubbleProps) {
  const { t } = useDokodI18n();
  const items = reply.proactiveSuggestion?.items ?? [];
  const cardId = `${CHANNEL_REPLY_PREFIX}${reply.id}`;
  const title = t("assistant.proactive.bubbleTitle");

  const quote = cardQuote(title, ...(items.length > 0 ? items.map((item) => item.title) : [reply.text]));

  return (
    <CardReplyFrame
      className="my-2"
      cardId={cardId}
      quote={quote}
      copyText={reply.text}
      onReply={onReply}
      createdAt={reply.createdAt}
    >
      <article
        className="@container w-full min-w-0 max-w-[680px] rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] px-4 pb-1 pt-2.5"
        data-testid="proactive-suggestion-bubble"
        data-reply-id={reply.id}
      >
        <header className="flex min-w-0 items-center gap-2 pb-1">
          <SparklesLinedIcon aria-hidden size={15} className="shrink-0 text-[var(--brand-ink)]" />
          <span className="truncate text-[14px] font-semibold text-[var(--surface-ink)]">{title}</span>
        </header>

        <QuoteSource sourceId={cardId} role="assistant">
          {items.length > 0 ? (
            <ol className="m-0 grid list-none grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 p-0">
              {items.map((item, idx) => (
                <ProactiveItemRow
                  key={`${reply.id}-item-${idx}`}
                  item={item}
                  index={idx}
                  disabled={disabled}
                  onFollowUp={onFollowUp}
                />
              ))}
            </ol>
          ) : (
            <div className="whitespace-pre-wrap break-words pb-3 pt-1 text-[13px] leading-5 text-[var(--surface-ink)]">
              {reply.text}
            </div>
          )}
        </QuoteSource>
      </article>
    </CardReplyFrame>
  );
}
