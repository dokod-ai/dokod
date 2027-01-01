import "../inlineCard.css";
import { useEffect, useId, useState, type MouseEvent, type ReactNode } from "react";
import { CheckIcon, ChevronDownIcon } from "@dokod/ui-system/icons";
import {
  CloseIcon,
  MinusIcon,
  RecentLinedIcon,
  RefreshIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { playUiSound } from "@dokod/ui-system/sound";
import { QuickTooltip } from "../QuickTooltip";
import { CardReplyFrame, type CardReplyProps } from "./CardReplyFrame";
import { QuoteSource } from "./QuoteSource";

/** `loading` is a card whose content has not been read yet; the others are where the request stands. */
export type InteractiveCardStatus = "loading" | "pending" | "completed" | "dismissed" | "skipped" | "expired";
/** A row that still needs attention: something is under way, or something went wrong. */
export type InteractiveCardTone = "waiting" | "warning";

/** Text is being selected, so the click that ends the drag must not act on what is under it. */
export function hasActiveTextSelection(): boolean {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim());
}

function StatusBadge({ status, tone }: { status: InteractiveCardStatus; tone?: InteractiveCardTone }) {
  const waiting = tone === "waiting" || (status === "loading" && !tone);
  return (
    <span
      className="dokod-inline-card__receipt-badge"
      data-tone={tone ?? (status === "completed" ? "success" : undefined)}
      aria-hidden
    >
      {waiting ? (
        <Spinner size={12} />
      ) : tone === "warning" ? (
        <WarningLinedIcon size={12} />
      ) : status === "completed" ? (
        <CheckIcon size={12} />
      ) : status === "expired" ? (
        <RecentLinedIcon size={12} />
      ) : status === "skipped" ? (
        <MinusIcon size={12} />
      ) : (
        <CloseIcon size={12} />
      )}
    </span>
  );
}

/** The line of a settled question: what was asked, then the answer, which stays readable longest. */
export function AnsweredSummary({ question, answer }: { question: string; answer: string }) {
  return (
    <span className="dokod-interactive-card__answered">
      <span>{question}</span>{" "}
      <strong>{answer}</strong>
    </span>
  );
}

/** Reads the card's request again; never starts anything. */
export function CardRefreshButton({
  label,
  loading,
  disabled,
  onRefresh,
}: {
  label: string;
  loading: boolean;
  disabled: boolean;
  onRefresh: () => void;
}) {
  return (
    <QuickTooltip label={label}>
      <button
        type="button"
        className="dokod-inline-card__refresh"
        data-loading={loading ? "true" : undefined}
        aria-label={label}
        disabled={disabled || loading}
        onClick={onRefresh}
      >
        <RefreshIcon aria-hidden size={13} />
      </button>
    </QuickTooltip>
  );
}

/**
 * Frame of an interactive card in the conversation. While pending it is open with its actions;
 * once settled it becomes one row that expands to the same content. It owns whole-card reply,
 * selection quoting and collapsing; the card supplies the text, the content and the actions.
 */
export function InteractiveCard({
  cardId,
  status,
  tone,
  label,
  statusLabel,
  note,
  summary,
  summaryTitle,
  meta,
  quote,
  onReply,
  createdAt,
  actions,
  alert,
  footer,
  children,
}: CardReplyProps & {
  status: InteractiveCardStatus;
  /** Overrides the settled row's badge while the outcome still needs attention. */
  tone?: InteractiveCardTone;
  /** Accessible name of the card. */
  label: string;
  /** Status text. Once the card is done its check mark says so, and this is left to screen readers. */
  statusLabel?: string;
  /** What the outcome means for the user, shown next to the status of a settled card. */
  note?: string;
  /** The settled row's line: what was asked or what came of it. */
  summary: ReactNode;
  /** Plain full text of `summary`, shown when the row truncates it. */
  summaryTitle?: string;
  /** Context next to the status, such as the task the card belongs to. */
  meta?: ReactNode;
  /** Actions that stay available in every status. */
  actions?: ReactNode;
  /** What went wrong, shown in full in every status. */
  alert?: string;
  /** Actions that settle the card, shown only while pending. */
  footer?: ReactNode;
  /** Quotable content: always shown while pending, behind the row once settled. */
  children?: ReactNode;
}) {
  const detailId = useId();
  const [expanded, setExpanded] = useState(false);
  const pending = status === "pending";

  useEffect(() => setExpanded(false), [cardId, pending]);

  const frame = (card: ReactNode) => (
    <CardReplyFrame className="dokod-inline-card-host" cardId={cardId} quote={quote} onReply={onReply} createdAt={createdAt}>
      {card}
    </CardReplyFrame>
  );

  const alertLine = alert ? (
    <p role="alert" className="dokod-inline-card__alert" data-agent-annotation-exclude="true">
      {alert}
    </p>
  ) : null;

  if (pending) {
    return frame(
      <section aria-label={label} className="dokod-inline-card dokod-interactive-card">
        <header className="dokod-interactive-card__header" data-agent-annotation-exclude="true">
          <div className="dokod-interactive-card__meta">
            {statusLabel ? (
              <span className="dokod-interactive-card__status">
                <span className="dokod-interactive-card__status-dot" aria-hidden />
                <span>{statusLabel}</span>
              </span>
            ) : null}
            {meta}
          </div>
          {actions ? <div className="dokod-interactive-card__bar-actions">{actions}</div> : null}
        </header>
        <QuoteSource sourceId={cardId} role="assistant" className="dokod-interactive-card__content">
          {children}
        </QuoteSource>
        {alertLine}
        {footer ? (
          <div className="dokod-interactive-card__footer" data-agent-annotation-exclude="true">
            {footer}
          </div>
        ) : null}
      </section>,
    );
  }

  const expandable = Boolean(children);
  const done = status === "completed" && !tone;
  const shownStatus = [done ? "" : statusLabel, note?.trim()].filter(Boolean).join(" ");
  const toggle = (event: MouseEvent) => {
    // Keyboard activation (detail 0) always toggles; a click that ends a text selection does not.
    if (event.detail !== 0 && hasActiveTextSelection()) return;
    playUiSound("tick", { event });
    setExpanded((value) => !value);
  };
  const line = (
    <>
      <StatusBadge status={status} tone={tone} />
      <span className="dokod-interactive-card__summary">
        {summary}
      </span>
    </>
  );
  const toggleControl = expandable ? (
    <button
      type="button"
      data-sound="none"
      className="dokod-interactive-card__toggle"
      aria-expanded={expanded}
      aria-controls={detailId}
      data-agent-transcript-scroll-away-intent
      onClick={toggle}
    >
      {line}
    </button>
  ) : (
    <span className="dokod-interactive-card__toggle">{line}</span>
  );

  return frame(
    <section
      aria-label={label}
      className="dokod-inline-card dokod-inline-card--receipt dokod-interactive-card--settled"
      data-expanded={expanded ? "true" : undefined}
    >
      <div
        className="dokod-interactive-card__bar"
        data-expandable={expandable ? "true" : undefined}
        data-actions={actions ? "true" : undefined}
        data-agent-annotation-exclude="true"
        onClick={(event) => {
          if (!expandable || (event.target as Element).closest("button, a")) return;
          toggle(event);
        }}
      >
        <div className="dokod-interactive-card__bar-main">
          <OverflowTooltip
            label={summaryTitle}
            targetSelector=".dokod-interactive-card__summary, .dokod-interactive-card__answered > *"
          >
            {toggleControl}
          </OverflowTooltip>
          {meta ? <span className="dokod-interactive-card__bar-meta">{meta}</span> : null}
        </div>
        <div className="dokod-interactive-card__bar-actions">
          {done && statusLabel ? <span className="sr-only">{statusLabel}</span> : null}
          {shownStatus ? <span className="dokod-inline-card__receipt-status">{shownStatus}</span> : null}
          {actions}
          {expandable ? (
            <span className="dokod-interactive-card__chevron" aria-hidden>
              <ChevronDownIcon size={13} />
            </span>
          ) : null}
        </div>
      </div>
      {alertLine}
      {expandable ? (
        <div id={detailId} className="dokod-reveal-grid" data-open={expanded} inert={!expanded}>
          <div className="dokod-reveal-clip">
            <div className="dokod-interactive-card__detail">
              <QuoteSource
                sourceId={cardId}
                role="assistant"
                selectable={expanded}
                className="dokod-interactive-card__content"
              >
                {children}
              </QuoteSource>
              {meta ? (
                <div className="dokod-interactive-card__detail-meta" data-agent-annotation-exclude="true">
                  {meta}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </section>,
  );
}
