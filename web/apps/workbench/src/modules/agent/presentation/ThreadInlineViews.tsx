import { memo, useCallback, useId, useMemo, useState, type ComponentProps, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { CheckIcon, FileIcon, ImageFileIcon, PhoneLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { AgentMessageMarkdown, AgentMarkdownWorkspaceFileContext } from "../../../shared/chat/ChatMarkdown";
import {
  shouldPassThroughNativeContextMenu,
  useChatAssistantContextMenu,
  useReferenceRowAttributes,
} from "../../../shared/chat/ConversationMessages";
import { AssistantMessageFooter } from "../../../shared/chat/AssistantMessageFooter";
import { useBubbleMatterAttribution } from "../../../shared/chat/bubbleMatterContext";
import { messageCopyFeedback } from "../../../shared/chat/MessageActionTooltip";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import type { Interaction, QuestionAnswer, ReplyQuote, ThreadService } from "../contract";
import type { CollapsedReplyDeliverableClues } from "../domain/collapsedReplyClues";
import { answered, interactionAttachmentId, interactionReceipts, interactionView } from "../domain/interaction";
import { cardQuote } from "../../../shared/chat/cardQuote";
import {
  AnsweredSummary,
  InteractiveCard,
  hasActiveTextSelection,
  type InteractiveCardStatus,
} from "../../../shared/chat/InteractiveCard";
import { QuestionReceipt } from "../../../shared/chat/QuestionReceipt";
import { QuoteSource } from "../../../shared/chat/QuoteSource";
import { threadAcceptsInput } from "../domain/models";
import type { prepareChannelReplies } from "../domain/threadRunAttachmentsProjection";
import { AssistantReplyTasks } from "./TaskTraceBar";

export function renderCollapsedReplyClues(
  clues: CollapsedReplyDeliverableClues,
  t: ReturnType<typeof useDokodI18n>["t"],
  toggle: () => void,
): ReactNode {
  const shownFiles = clues.files.slice(0, 2);
  const extraFiles = Math.max(0, clues.files.length - shownFiles.length);
  return (
    <>
      {clues.imageCount > 0 ? (
        <button
          type="button"
          className="chat-markdown-collapsible__clue-chip tabular-nums"
          data-agent-transcript-scroll-away-intent
          onClick={toggle}
        >
          <ImageFileIcon size={12} aria-hidden className="shrink-0 text-[var(--brand-ink)]" />
          <span className="chat-markdown-collapsible__clue-label">
            {t("agent.conversation.collapsedClues.images", { count: clues.imageCount })}
          </span>
        </button>
      ) : null}
      {shownFiles.map((file) => (
        <button
          key={file.key}
          type="button"
          className="chat-markdown-collapsible__clue-chip"
          data-agent-transcript-scroll-away-intent
          onClick={toggle}
        >
          <FileIcon size={12} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
          <span className="chat-markdown-collapsible__clue-label">{file.name}</span>
        </button>
      ))}
      {extraFiles > 0 ? (
        <button
          type="button"
          className="chat-markdown-collapsible__clue-chip tabular-nums"
          data-agent-transcript-scroll-away-intent
          onClick={toggle}
        >
          <span className="chat-markdown-collapsible__clue-label">
            {t("agent.conversation.collapsedClues.moreFiles", { count: extraFiles })}
          </span>
        </button>
      ) : null}
    </>
  );
}

export function ChannelReplyRow({
  replyAttachmentId,
  replyId,
  runId,
  hasTaskFooter = false,
  createdAt,
  copyableText,
  copyAriaLabel,
  copiedLabel,
  copyFailedLabel,
  replyAriaLabel,
  canReply,
  pendingConfirmation = false,
  replyQuote,
  onReply,
  saveToInbox,
  after,
  children,
}: {
  replyAttachmentId: string;
  replyId?: string;
  runId?: string;
  hasTaskFooter?: boolean;
  createdAt: string;
  copyableText: string;
  copyAriaLabel: string;
  copiedLabel: string;
  copyFailedLabel: string;
  replyAriaLabel: string;
  canReply: boolean;
  pendingConfirmation?: boolean;
  replyQuote?: ReplyQuote;
  onReply?: () => void;
  saveToInbox?: {
    readonly label: string;
    readonly savedItemId?: string;
    readonly saving?: boolean;
    readonly onSave: () => void;
  };
  after?: ReactNode;
  children: ReactNode;
}) {
  const { copied, copy: copyWithFeedback } = useCopyFeedback({
    copiedLabel,
    failedLabel: copyFailedLabel,
  });
  const bubbleMatter = useBubbleMatterAttribution();
  const replyMatterNode =
    bubbleMatter && !hasTaskFooter && runId
      ? bubbleMatter.renderRunMatters(runId, {
          messageId: replyAttachmentId,
          replyId,
        })
      : null;
  const assistantMenu = useChatAssistantContextMenu();
  const referenceRowAttrs = useReferenceRowAttributes();
  const canCopy = Boolean(copyableText.trim());
  const isContextMenuOpen = assistantMenu?.contextMenuMessageId === replyAttachmentId;
  const copyContent = useCallback(
    (anchor: HTMLElement | null) => {
      void copyWithFeedback(copyableText, messageCopyFeedback(anchor));
    },
    [copyWithFeedback, copyableText],
  );

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (!assistantMenu) return;
      if (!canReply && !canCopy && !saveToInbox) return;
      if (shouldPassThroughNativeContextMenu(event)) return;
      event.preventDefault();
      assistantMenu.openAssistantContextMenu({
        messageId: replyAttachmentId,
        x: event.clientX,
        y: event.clientY,
        canReply,
        canCopy,
        canSaveToInbox: Boolean(saveToInbox),
        isSavedToInbox: Boolean(saveToInbox?.savedItemId),
        onReply: canReply ? onReply : undefined,
        onCopy: canCopy ? () => copyContent(null) : undefined,
        onSaveToInbox: saveToInbox?.onSave,
      });
    },
    [assistantMenu, canCopy, canReply, copyContent, onReply, replyAttachmentId, saveToInbox],
  );

  return (
    <div
      {...referenceRowAttrs}
      className={referenceRowAttrs ? referenceRowAttrs.className : "chat-row"}
      data-message-role="assistant"
      data-chat-message={referenceRowAttrs ? referenceRowAttrs["data-chat-message"] : replyAttachmentId}
      data-assistant-markdown="true"
      data-pending-confirmation={pendingConfirmation ? "true" : undefined}
      data-context-menu-open={isContextMenuOpen ? "true" : undefined}
    >
      <div className="chat-message-anchor">
        <QuoteSource
          data-chat-message={referenceRowAttrs ? replyAttachmentId : undefined}
          sourceId={replyAttachmentId}
          role="assistant"
          onContextMenu={handleContextMenu}
        >
          {children}
        </QuoteSource>
        <AssistantMessageFooter
          reply={canReply ? { label: replyAriaLabel, quote: replyQuote ? () => replyQuote : undefined, onReply } : undefined}
          copy={canCopy ? { label: copyAriaLabel, copied, onCopy: copyContent } : undefined}
          saveToInbox={saveToInbox}
          extraAction={replyMatterNode || undefined}
          createdAt={createdAt}
        />
      </div>
      {after}
    </div>
  );
}

function cleanInlineInteractionText(value: string): string {
  return stripMarkdownForPlainText(value, { stripFencedCode: false }) || value;
}

const INTERACTION_CARD_STATUS: Record<Interaction["status"], InteractiveCardStatus> = {
  pending: "pending",
  answered: "completed",
  superseded: "expired",
  interrupted: "expired",
};

/** One question the Agent asked: a form while it waits, the question with its answer afterwards. */
export function InteractionCard({
  interaction,
  service,
  onLinkClick,
}: {
  interaction: Interaction;
  service: ThreadService;
  onLinkClick?: (href: string) => void;
}) {
  const { t } = useDokodI18n();
  const formId = useId();
  const state = usePaneSnapshot(service.store),
    [answers, setAnswers] = useState<Record<string, QuestionAnswer>>({}),
    view = interactionView(interaction.form),
    readOnly = !!state.thread.readOnlyReason || !threadAcceptsInput(state.thread.status),
    disabled = !!state.thread.readOnlyReason || !!state.command,
    change = (id: string, update: (answer: QuestionAnswer) => QuestionAnswer) =>
      setAnswers((current) => ({
        ...current,
        [id]: update(current[id] ?? { optionIds: [], text: "" }),
      }));
  const cardId = interactionAttachmentId(interaction.id);
  const label =
    interaction.form.kind === "INTERACTION_KIND_APPROVAL"
      ? t("agent.interaction.approvalTitle")
      : t("agent.interaction.questionTitle");
  const dismissed = Boolean(interaction.answer && "cancel" in interaction.answer.answer);
  const status = dismissed ? "dismissed" : INTERACTION_CARD_STATUS[interaction.status];

  const source = interaction.fromVoiceCall ? (
    <span className="dokod-interactive-card__source">
      <PhoneLinedIcon aria-hidden size={12} />
      <span>{t("agent.interaction.fromVoiceCall")}</span>
    </span>
  ) : undefined;

  if (view.kind === "unsupported") {
    return (
      <InteractiveCard
        cardId={cardId}
        status={status}
        label={label}
        meta={source}
        statusLabel={status === "pending" ? t("common.handoffs.needsAction") : undefined}
        summary={label}
        alert={view.reason}
      />
    );
  }

  const receipts = interactionReceipts(interaction).map((receipt) => {
    const picked = receipt.options
      .filter((option) => receipt.pickedIds.includes(option.id))
      .map((option) => cleanInlineInteractionText(option.label));
    const written = receipt.writtenAnswer ? cleanInlineInteractionText(receipt.writtenAnswer) : "";
    return { ...receipt, plainPrompt: cleanInlineInteractionText(receipt.prompt), picked, written };
  });
  const outcome =
    status === "completed"
      ? receipts.flatMap(({ picked, written }) => (written ? [...picked, written] : picked)).join(" / ")
      : "";
  const settledLabel =
    status === "dismissed"
      ? t("common.handoffs.dismissed")
      : status === "expired"
        ? t("common.handoffs.expired")
        : outcome
          ? undefined
          : t("common.handoffs.answered");
  const firstPrompt = receipts[0]?.plainPrompt || label;
  const onReply = readOnly ? undefined : (quote: ReplyQuote) => service.selectReplyQuote(quote);
  const quote = cardQuote(
    firstPrompt,
    ...receipts.flatMap(({ plainPrompt, options, picked, written }, index) => [
      index === 0 ? undefined : plainPrompt,
      status === "pending"
        ? options.map((option) => cleanInlineInteractionText(option.label)).join(" / ")
        : [...picked, written].filter(Boolean).join(" / ") || undefined,
    ]),
    status === "pending" ? undefined : settledLabel,
  );

  if (status !== "pending") {
    return (
      <InteractiveCard
        cardId={cardId}
        status={dismissed ? "skipped" : status}
        label={label}
        statusLabel={settledLabel}
        meta={source}
        summary={
          outcome ? (
            <AnsweredSummary question={firstPrompt} answer={outcome} />
          ) : (
            <strong>{firstPrompt}</strong>
          )
        }
        summaryTitle={outcome ? `${firstPrompt}\n${outcome}` : firstPrompt}
        quote={quote}
        onReply={onReply}
        createdAt={interaction.openedAtUnixMs}
      >
        {receipts.map((receipt, index) => (
          <QuestionReceipt
            key={index}
            prompt={receipt.prompt}
            options={receipt.options}
            pickedIds={receipt.pickedIds}
            writtenAnswer={receipt.writtenAnswer}
            onLinkClick={onLinkClick}
          />
        ))}
      </InteractiveCard>
    );
  }

  const incomplete =
    view.kind === "questions" && view.questions.some((question) => !answered(answers[question.id]));
  const submit = () => {
    if (disabled || incomplete) return;
    void service.answer(interaction, { questions: { byQuestionId: answers } });
  };

  return (
    <InteractiveCard
      cardId={cardId}
      status="pending"
      label={label}
      statusLabel={label}
      meta={source}
      summary={label}
      quote={quote}
      onReply={onReply}
      createdAt={interaction.openedAtUnixMs}
      footer={
        view.kind === "choice" ? (
          view.options.map((option, index) => (
            <Button
              key={option.optionId}
              type="button"
              size="sm"
              variant={index === 0 ? "default" : "secondary"}
              disabled={disabled}
              onClick={() => void service.answer(interaction, { optionId: option.optionId })}
            >
              {index === 0 ? <CheckIcon aria-hidden size={14} /> : null}
              {cleanInlineInteractionText(option.label)}
            </Button>
          ))
        ) : (
          <Button type="submit" form={formId} size="sm" disabled={disabled || incomplete}>
            <CheckIcon aria-hidden size={14} />
            {t("agent.interaction.submit")}
          </Button>
        )
      }
    >
      {view.kind === "choice" ? (
        interaction.form.title ? (
          <div className="dokod-question-card__title">
            <AgentMessageMarkdown content={view.title} onLinkClick={onLinkClick} />
          </div>
        ) : null
      ) : (
        <form
          id={formId}
          className="dokod-inline-card__form"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {view.questions.map((question) => (
            <div key={question.id} className="dokod-inline-card__question-group">
              {question.header ? (
                <span className="dokod-inline-card__question-kicker">{question.header}</span>
              ) : null}
              <div className="dokod-question-card__title">
                <AgentMessageMarkdown content={question.title} onLinkClick={onLinkClick} />
              </div>
              {question.options.length > 0 ? (
                <div className="dokod-inline-card__options">
                  {question.options.map((option) => {
                    const checked = (answers[question.id]?.optionIds ?? []).includes(option.id);
                    return (
                      <label
                        key={option.id}
                        className="dokod-inline-card__option"
                        data-selected={checked ? "true" : undefined}
                        onClick={(event) => {
                          // The click that ends a text selection does not pick the option.
                          if (event.detail !== 0 && hasActiveTextSelection()) event.preventDefault();
                        }}
                      >
                        <input
                          className="dokod-inline-card__option-input"
                          type={question.multiple ? "checkbox" : "radio"}
                          name={question.id}
                          disabled={disabled}
                          checked={checked}
                          onChange={(event) => {
                            playUiSound(
                              question.multiple
                                ? event.target.checked
                                  ? "detent"
                                  : "off"
                                : "detent",
                            );
                            change(question.id, (answer) => ({
                              optionIds: !question.multiple
                                ? [option.id]
                                : event.target.checked
                                  ? [...answer.optionIds, option.id]
                                  : answer.optionIds.filter((id) => id !== option.id),
                              text: question.multiple ? answer.text : "",
                            }));
                          }}
                        />
                        <span
                          className="dokod-inline-card__indicator"
                          data-multiple={question.multiple ? "true" : undefined}
                          data-checked={checked ? "true" : undefined}
                          aria-hidden
                        >
                          {checked ? <CheckIcon size={10} /> : null}
                        </span>
                        <span className="dokod-inline-card__option-copy">
                          <span className="dokod-inline-card__option-label">
                            {cleanInlineInteractionText(option.label)}
                          </span>
                          {option.description ? (
                            <span className="dokod-inline-card__option-desc">
                              {cleanInlineInteractionText(option.description)}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : null}
              {question.allowFreeText ? (
                <textarea
                  className="dokod-inline-card__textarea"
                  disabled={disabled}
                  aria-label={question.title}
                  placeholder={question.options.length ? t("agent.interaction.otherAnswerPlaceholder") : t("agent.interaction.enterAnswerPlaceholder")}
                  value={answers[question.id]?.text ?? ""}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      (event.metaKey || event.ctrlKey) &&
                      !isImeKeyboardEvent(event)
                    ) {
                      event.preventDefault();
                      submit();
                    }
                  }}
                  onChange={(event) =>
                    change(question.id, (answer) => ({
                      optionIds: question.multiple ? answer.optionIds : [],
                      text: event.target.value,
                    }))
                  }
                />
              ) : null}
            </div>
          ))}
        </form>
      )}
    </InteractiveCard>
  );
}

export const MemoWorkspaceFileProvider = memo(function MemoWorkspaceFileProvider({
  threadId,
  runId,
  children,
}: {
  threadId: string;
  runId?: string;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ threadId, runId }), [threadId, runId]);
  return (
    <AgentMarkdownWorkspaceFileContext.Provider value={value}>
      {children}
    </AgentMarkdownWorkspaceFileContext.Provider>
  );
});

type ReplyTasksProps = ComponentProps<typeof AssistantReplyTasks>;
type SharedChannelReplyFooterProps = Pick<ReplyTasksProps,
  "stoppingThreadIds" | "taskEnvironments" | "todoProgressByThreadId" | "unreadTaskTones" |
  "onAcknowledgeUnreadTask" | "onJumpToLatestTask" | "onOpenTask" | "onPrefetchTask" | "onStopTask"
>;

export function renderChannelReplyFooter({
  item,
  taskStatusById,
  runningTaskIds,
  shared,
}: {
  readonly item: ReturnType<typeof prepareChannelReplies>[number];
  readonly taskStatusById: ReplyTasksProps["taskStatuses"];
  readonly runningTaskIds: ReplyTasksProps["runningThreadIds"];
  readonly shared: SharedChannelReplyFooterProps;
}) {
  const {
    replyAttachmentId,
    replyTaskLinks,
    replyDispatchedLinks,
    replyFooterLinks,
    replyOriginPrompts,
    replyTaskStatuses,
    replySupersededTaskIds,
    replyRunningThreadIds,
  } = item;
  if (!replyDispatchedLinks.length && !replyFooterLinks.length) return undefined;
  return (
    <AssistantReplyTasks
      {...shared}
      taskLinks={replyTaskLinks}
      reportedLinks={replyFooterLinks}
      origins={replyOriginPrompts}
      identityKey={replyAttachmentId}
      sourceMessageId={replyAttachmentId}
      sourceRunId={item.reply.runId || undefined}
      sourceReplyId={item.reply.id || undefined}
      taskStatuses={taskStatusById}
      runningThreadIds={runningTaskIds}
      reportedStatuses={replyTaskStatuses}
      reportedRunningThreadIds={replyRunningThreadIds}
      supersededThreadIds={replySupersededTaskIds}
    />
  );
}
