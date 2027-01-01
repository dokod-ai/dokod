import {
  registerAgentCustomMentionKind,
  type AgentCustomMentionChipContext,
} from "../../../../shared/chat/mentions";
import { preloadableLazy } from "../../../../shared/preloadableLazy";
import { FallbackErrorBoundary } from "../../../../shared/SurfaceErrorBoundary";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@dokod/ui-system/components/tooltip";
import { QuoteIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { createContext, createElement, Suspense, useContext } from "react";
import { parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import {
  isExcerptMessageQuote,
  MESSAGE_QUOTE_MENTION_KIND,
  parseMessageQuotePayload,
  shouldShowMessageQuoteTooltip,
} from "../../domain/messageQuoteMentions";
import { InputMentionsContext } from "../../presentation/inputMentionsContext";

const LazyAgentMessageMarkdown = preloadableLazy(() =>
  import("../../../../shared/chat/ChatMarkdown").then(({ AgentMessageMarkdown }) => ({
    default: AgentMessageMarkdown,
  })),
).Component;

const InsideMessageQuoteTooltipContext = createContext(false);
// User bubbles add 9px top padding plus ~2-3px line-height clearance above the
// inline pill; 18px places the card ~6px clear of the bubble's top edge.
const BUBBLE_QUOTE_TOOLTIP_SIDE_OFFSET = 18;
const COMPOSER_QUOTE_TOOLTIP_SIDE_OFFSET = 8;

function MessageQuoteChip({ context }: { context: AgentCustomMentionChipContext }) {
  const mentions = useContext(InputMentionsContext);
  const insideQuoteTooltip = useContext(InsideMessageQuoteTooltipContext);
  const mention = parseRichTextMentionHref(context.href, context.name);
  const payload = mention
    ? parseMessageQuotePayload(mention.scope?.payload ?? mentions?.get(`${MESSAGE_QUOTE_MENTION_KIND}/${mention.entityId}`))
    : null;
  const fullText = payload?.text ?? "";
  const plainExcerpt = isExcerptMessageQuote(payload);
  const showCardTooltip =
    !context.inline &&
    !insideQuoteTooltip &&
    shouldShowMessageQuoteTooltip(context.name, payload);
  const enableOverflowTooltip =
    !showCardTooltip && !context.inline && !insideQuoteTooltip;
  const clickableInComposer = Boolean(context.isEditable && context.onLinkClick);
  const pill = createElement(MentionPill, {
    kind: "app",
    icon: createElement(QuoteIcon, {
      size: 13,
      className: "size-3",
      "aria-hidden": true,
    }),
    label: context.name,
    className:
      context.onLinkClick
        ? "dokod-message-quote-pill top-0 max-w-[min(100%,16rem)] cursor-pointer font-normal"
        : "dokod-message-quote-pill top-0 max-w-[min(100%,16rem)] font-normal",
    style: { color: "var(--text-secondary)" },
    removable: context.isEditable,
    removeButtonProps: context.removeButtonProps,
    ...(clickableInComposer
      ? {
          role: "button",
          tabIndex: 0,
          "aria-label": context.name,
          onClick: (event: React.MouseEvent<HTMLSpanElement>) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest('[data-slot="mention-pill-remove"]')) return;
            event.preventDefault();
            event.stopPropagation();
            context.onLinkClick?.(context.href);
          },
          onKeyDown: (event: React.KeyboardEvent<HTMLSpanElement>) => {
            if (event.target !== event.currentTarget) return;
            if (isImeKeyboardEvent(event)) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              context.onLinkClick?.(context.href);
            }
          },
        }
      : {}),
    tooltipEnabled: enableOverflowTooltip,
    withTooltipProvider: enableOverflowTooltip,
  });

  if (!showCardTooltip) {
    return pill;
  }

  const origin = payload?.origin;
  const tooltipBody = plainExcerpt
    ? createElement(
        "div",
        {
          className:
            "text-[12.5px] leading-[1.55] text-[var(--text-primary)] whitespace-pre-wrap break-words",
        },
        fullText,
      )
    : createElement(
        FallbackErrorBoundary,
        {
          fallback: fullText,
          children: createElement(
            Suspense,
            { fallback: fullText },
            createElement(LazyAgentMessageMarkdown, {
              content: fullText,
              className: "dokod-message-quote-markdown",
              onLinkClick: context.onLinkClick,
            }),
          ),
        },
      );

  return createElement(
    TooltipProvider,
    null,
    createElement(
      Tooltip,
      null,
      createElement(TooltipTrigger, { asChild: true }, pill),
      createElement(
        TooltipContent,
        {
          variant: "card",
          side: "top",
          sideOffset: context.isEditable
            ? COMPOSER_QUOTE_TOOLTIP_SIDE_OFFSET
            : BUBBLE_QUOTE_TOOLTIP_SIDE_OFFSET,
          className:
            "dokod-message-quote-tooltip block max-h-72 w-auto max-w-[min(28rem,calc(100vw-24px))] overflow-y-auto break-words rounded-[var(--radius-card)] px-3.5 py-2.5 text-left",
          onClick: (event) => {
            event.stopPropagation();
          },
        },
        origin
          ? createElement(
              "div",
              { className: "mb-1.5 type-meta text-[var(--text-tertiary)] break-words" },
              origin.location ? `${origin.title}, ${origin.location}` : origin.title,
            )
          : null,
        createElement(
          InsideMessageQuoteTooltipContext.Provider,
          { value: true },
          tooltipBody,
        ),
      ),
    ),
  );
}

/** Registers the inline message-quote mention chip for both composer and transcript. */
export function registerMessageQuoteMentions(): void {
  registerAgentCustomMentionKind({
    kind: MESSAGE_QUOTE_MENTION_KIND,
    clickable: true,
    present(mention) {
      // History carries only the placeholder; its data comes with the message.
      const payload = mention.scope?.payload;
      if (payload !== undefined && !parseMessageQuotePayload(payload)) return null;
      const label = mention.label.trim().replace(/^@/, "");
      return label && label.length <= 160 ? { name: label } : null;
    },
    renderChip(context) {
      return createElement(MessageQuoteChip, { context });
    },
  });
}
