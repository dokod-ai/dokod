import "../../../shared/inlineCard.css";
import { useEffect, useId, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { Input } from "@dokod/ui-system/components/input";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { ArrowUpIcon, ArrowUpRightIcon } from "@dokod/ui-system/icons";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";
import type { HandoffQuestion } from "../contract";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import { channelPresentation } from "../../../shared/channelPresentation";
import { AgentMessageMarkdown } from "../../../shared/chat/ChatMarkdown";
import type { CardReplyProps } from "../../../shared/chat/CardReplyFrame";
import { AnsweredSummary, InteractiveCard, hasActiveTextSelection } from "../../../shared/chat/InteractiveCard";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { QuestionDetails } from "../../../shared/chat/QuestionDetails";
import { QuestionOptionCopy } from "../../../shared/chat/QuestionOptionCopy";
import { QuestionOptionIndicator, flyOptionPlane } from "../../../shared/chat/QuestionOptionIndicator";
import { QuestionReceipt } from "../../../shared/chat/QuestionReceipt";
import { RelatedTaskCard } from "../../../shared/chat/RelatedTaskCard";
import { useDokodI18n } from "../../../i18n";

const OPTION_DRAG_GUARD_PX = 5;

function normalizeLabel(value: string): string {
  return (stripMarkdownForPlainText(value, { stripFencedCode: false }) || value)
    .replace(/\s+/gu, " ")
    .trim();
}

export function HandoffQuestionView({
  question,
  source,
  taskTitle,
  answer,
  answerOptionId,
  attachmentId,
  focusSignal,
  focusCustomAnswer = false,
  onFocusHandled,
  disabled,
  dismissing = false,
  onSelect,
  onSubmitAnswer,
  onDismiss,
  quote,
  onReply,
  createdAt,
  onOpenTask,
  onPrefetchTask,
  onLinkClick,
}: {
  question: HandoffQuestion;
  source: string;
  taskTitle?: string;
  /** What the owner picked or replied, when known (full untruncated text preferred). */
  answer?: string;
  /** Exact preset option ID chosen by the owner, when known. */
  answerOptionId?: string;
  attachmentId?: string;
  /** Monotonic signal bumped when an external locator focuses this card's inline input. */
  focusSignal?: number;
  /** The locator asked for the free-text answer, so open its field instead of focusing the first option. */
  focusCustomAnswer?: boolean;
  /** Focus moved for the current `focusSignal`; the owner drops it so a later remount leaves focus alone. */
  onFocusHandled?: () => void;
  disabled?: boolean;
  dismissing?: boolean;
  onSelect?: (optionId: string) => void;
  onSubmitAnswer?: (text: string) => void;
  onDismiss?: () => void;
  /** What a reply to the whole card quotes. A reply never closes the question. */
  quote?: string;
  onReply?: CardReplyProps["onReply"];
  createdAt?: CardReplyProps["createdAt"];
  /** Navigates to the linked task when the task link in the card header/receipt is clicked. */
  onOpenTask?: () => void;
  onPrefetchTask?: () => Promise<void>;
  onLinkClick?: (href: string) => void;
}) {
  const { t } = useDokodI18n();
  const [draft, setDraft] = useState("");
  const [otherOpen, setOtherOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const firstOptionRef = useRef<HTMLDivElement>(null);
  const otherButtonRef = useRef<HTMLButtonElement>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastFocusSignalRef = useRef(0);
  const channelLabel = channelPresentation(source)?.label ?? "";
  const cleanTaskTitle = taskTitle?.trim() ?? "";
  const hasOptions = question.options.length > 0;
  const actionable = question.pending && !!onSelect;
  const showCustomInput = Boolean(onSubmitAnswer) && (!hasOptions || otherOpen);
  const title = question.title?.trim() ?? "";
  const background = title ? (question.background?.trim() ?? "") : "";
  const details = title ? (question.details?.trim() ?? "") : "";
  const body = title ? background : question.prompt;
  const answerText = question.answerText?.trim() || answer?.trim() || "";
  const plainPromptSummary = normalizeLabel(title || question.prompt);

  const hoverKey = useId();
  const cancelTaskHover = () => getHoverPrefetcher().cancel(hoverKey);
  const taskHoverHandlers = {
    onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => {
      if (!onPrefetchTask || !isMouseHoverPointer(event)) return;
      const button = event.currentTarget;
      getHoverPrefetcher().schedule(hoverKey, async () => {
        if (button.isConnected) await onPrefetchTask();
      });
    },
    onPointerLeave: cancelTaskHover,
    onPointerCancel: cancelTaskHover,
    onPointerDown: cancelTaskHover,
  };
  const taskLink = !cleanTaskTitle ? null : onOpenTask ? (
    <OverflowTooltip label={cleanTaskTitle} targetSelector=".dokod-question-card__task-link-text">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="dokod-question-card__task-link"
        {...taskHoverHandlers}
        onClick={onOpenTask}
      >
        <span className="dokod-question-card__task-link-text">{cleanTaskTitle}</span>
        <ArrowUpRightIcon size={12} aria-hidden />
      </Button>
    </OverflowTooltip>
  ) : (
    <OverflowTooltip label={cleanTaskTitle}>
      <span className="dokod-question-card__task">
        {cleanTaskTitle}
      </span>
    </OverflowTooltip>
  );

  useEffect(() => {
    setDraft("");
    setOtherOpen(false);
  }, [attachmentId, question.pending]);

  useEffect(() => {
    if (!otherOpen || !question.pending || disabled || dismissing) return;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [disabled, dismissing, otherOpen, question.pending]);

  useEffect(() => {
    if (!focusSignal || focusSignal === lastFocusSignalRef.current) return;
    if (!question.pending || disabled || dismissing) return;
    const frame = window.requestAnimationFrame(() => {
      lastFocusSignalRef.current = focusSignal;
      if (focusCustomAnswer && onSubmitAnswer && !showCustomInput) {
        setOtherOpen(true);
      } else if (showCustomInput) {
        inputRef.current?.focus({ preventScroll: true });
      } else if (hasOptions && actionable) {
        firstOptionRef.current?.focus({ preventScroll: true });
      } else if (onSubmitAnswer) {
        otherButtonRef.current?.focus({ preventScroll: true });
      }
      onFocusHandled?.();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [actionable, disabled, dismissing, focusCustomAnswer, focusSignal, hasOptions, onFocusHandled, onSubmitAnswer, question.pending, showCustomInput]);

  if (!question.pending) {
    const dismissed = question.decisionState === "dismissed";
    const outcome = dismissed ? "" : answerText;
    const optionId = answerOptionId?.trim() || question.answerOptionId?.trim() || "";
    const pickedOption = outcome ? question.options.find((option) => option.id === optionId) : undefined;
    const plainOutcome = normalizeLabel(outcome);

    return (
      <InteractiveCard
        cardId={attachmentId}
        status={dismissed ? "skipped" : "completed"}
        label={t("common.handoffs.questionAriaLabel")}
        statusLabel={
          dismissed ? t("common.handoffs.dismissed") : outcome ? undefined : t("common.handoffs.answered")
        }
        summary={
          outcome ? (
            <AnsweredSummary question={plainPromptSummary} answer={plainOutcome} />
          ) : (
            <strong>{plainPromptSummary}</strong>
          )
        }
        summaryTitle={plainOutcome ? `${plainPromptSummary}\n${plainOutcome}` : plainPromptSummary}
        meta={taskLink}
        quote={quote}
        onReply={onReply}
        createdAt={createdAt}
      >
        <QuestionReceipt
          prompt={title || body}
          context={title ? [body, details] : []}
          options={question.options}
          pickedIds={pickedOption ? [pickedOption.id] : []}
          writtenAnswer={pickedOption ? undefined : outcome}
          onLinkClick={onLinkClick}
        />
      </InteractiveCard>
    );
  }

  const submitAnswer = () => {
    const trimmed = draft.trim();
    if (!trimmed || !onSubmitAnswer || disabled || dismissing) return;
    onSubmitAnswer(trimmed);
    setDraft("");
    setOtherOpen(false);
  };

  const closeOther = ({ restoreFocus = true }: { restoreFocus?: boolean } = {}) => {
    setDraft("");
    setOtherOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        otherButtonRef.current?.focus({ preventScroll: true });
      });
    }
  };

  const handleOptionPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    pointerDownPosRef.current = { x: event.clientX, y: event.clientY };
  };

  const handleOptionClick = (optionId: string, event: MouseEvent<HTMLDivElement>) => {
    if (disabled || dismissing || !onSelect) return;
    if (event.detail !== 0) {
      const down = pointerDownPosRef.current;
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > OPTION_DRAG_GUARD_PX) {
        return;
      }
      if (hasActiveTextSelection()) {
        return;
      }
    }
    flyOptionPlane(event.currentTarget);
    onSelect(optionId);
  };

  const customAnswerForm = onSubmitAnswer ? (
    <form
      className="dokod-question-card__custom-form"
      data-placement={hasOptions ? "inline-other" : "open-ended"}
      onKeyDown={preventImeSubmit}
      onSubmit={(event) => {
        event.preventDefault();
        submitAnswer();
      }}
    >
      <Input
        ref={inputRef}
        type="text"
        size="sm"
        value={draft}
        placeholder={t("common.handoffs.answerPlaceholder")}
        aria-label={t("common.handoffs.answerPlaceholder")}
        disabled={disabled || dismissing}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (hasOptions && event.key === "Escape" && !isImeKeyboardEvent(event)) {
            event.preventDefault();
            closeOther();
          }
        }}
      />
      <div className="dokod-question-card__custom-actions">
        {hasOptions ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="dokod-question-card__cancel"
            disabled={disabled || dismissing}
            onClick={(event) => closeOther({ restoreFocus: event.detail === 0 })}
          >
            {t("common.actions.cancel")}
          </Button>
        ) : null}
        <Button
          type="submit"
          size="icon-xs"
          variant="default"
          className="dokod-question-card__send-arrow"
          aria-label={t("common.handoffs.submitAnswer")}
          disabled={disabled || dismissing || !draft.trim()}
        >
          <ArrowUpIcon size={14} aria-hidden />
        </Button>
      </div>
    </form>
  ) : null;

  const customReplySlot = onSubmitAnswer ? (
    <div
      className="dokod-question-card__custom-shell"
      data-open={showCustomInput ? "true" : "false"}
      data-placement={hasOptions ? "inline-other" : "open-ended"}
    >
      {hasOptions && !otherOpen ? (
        <Button
          ref={otherButtonRef}
          type="button"
          variant="ghost"
          size="xs"
          data-sound="none"
          className="dokod-question-card__option--other"
          disabled={disabled || dismissing}
          onClick={() => setOtherOpen(true)}
        >
          <span>{t("common.handoffs.otherAnswerOption")}</span>
        </Button>
      ) : (
        customAnswerForm
      )}
    </div>
  ) : null;

  const footer =
    onSubmitAnswer || onDismiss ? (
      <>
        {customReplySlot}
        {onDismiss && (!hasOptions || !otherOpen) ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="dokod-question-card__dismiss"
            disabled={disabled || dismissing}
            onClick={onDismiss}
          >
            {t("common.handoffs.dismissQuestion")}
          </Button>
        ) : null}
      </>
    ) : null;

  return (
    <InteractiveCard
      cardId={attachmentId}
      status="pending"
      label={t("common.handoffs.questionAriaLabel")}
      statusLabel={t("common.handoffs.needsDecision")}
      summary={plainPromptSummary}
      meta={
        <>
          {onOpenTask ? null : taskLink}
          {channelLabel ? <span className="dokod-inline-card__pill">{channelLabel}</span> : null}
        </>
      }
      quote={quote}
      onReply={onReply}
      createdAt={createdAt}
      footer={footer}
    >
      <div className="dokod-question-card__content">
        {title ? (
          <div className="dokod-question-card__title" role="heading" aria-level={3}>
            <AgentMessageMarkdown content={title} onLinkClick={onLinkClick} />
          </div>
        ) : null}
        {body ? (
          <div className="dokod-question-card__body">
            <AgentMessageMarkdown content={body} onLinkClick={onLinkClick} />
          </div>
        ) : null}
        {details ? (
          <QuestionDetails
            key={`${attachmentId ?? ""}:${question.id}`}
            content={details}
            onLinkClick={onLinkClick}
          />
        ) : null}
      </div>

      {cleanTaskTitle && onOpenTask ? (
        <div className="dokod-question-card__related-task" data-agent-annotation-exclude="true">
          <RelatedTaskCard
            title={cleanTaskTitle}
            onOpen={onOpenTask}
            {...taskHoverHandlers}
          />
        </div>
      ) : null}

      {hasOptions ? (
        <div className="dokod-question-card__options">
          {question.options.map((option, index) =>
            actionable ? (
              <div
                key={option.id}
                ref={index === 0 ? firstOptionRef : undefined}
                role="button"
                tabIndex={disabled || dismissing ? -1 : 0}
                aria-disabled={disabled || dismissing || undefined}
                data-agent-quote-option="true"
                className="dokod-question-card__option"
                data-recommended={option.recommended || undefined}
                onPointerDown={handleOptionPointerDown}
                onClick={(event) => handleOptionClick(option.id, event)}
                onKeyDown={(event) => {
                  if (disabled || dismissing || isImeKeyboardEvent(event)) return;
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    flyOptionPlane(event.currentTarget);
                    onSelect!(option.id);
                  }
                }}
              >
                <QuestionOptionIndicator />
                <QuestionOptionCopy option={option} />
              </div>
            ) : (
              <div
                key={option.id}
                className="dokod-question-card__option"
                data-readonly="true"
                data-agent-quote-option="true"
                data-recommended={option.recommended || undefined}
              >
                <QuestionOptionCopy option={option} />
              </div>
            ),
          )}
        </div>
      ) : null}
    </InteractiveCard>
  );
}
