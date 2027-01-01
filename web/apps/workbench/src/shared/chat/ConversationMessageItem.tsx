import {
  memo,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { playUiSound } from "@dokod/ui-system/sound";
import { MessageActionTooltip, messageCopyFeedback } from "./MessageActionTooltip";
import { useBubbleMatterAttribution } from "./bubbleMatterContext";
import { SaveToInboxButton } from "./SaveToInboxButton";
import { errorMessage } from "../errors";
import { useCopyFeedback } from "../useCopyFeedback";
import { useDetachedCallback } from "../useDetachedCallback";
import { usePaneSnapshot } from "../useVisibleSnapshot";
import {
  CheckIcon,
  CopyIcon,
  ArrowRightIcon,
  ThinkingIcon,
} from "@dokod/ui-system/icons/system-icons";
import {
  AgentMessageMarkdown,
  AgentMarkdownWorkspaceFileContext,
  type ChatReplyCollapseControl,
} from "./ChatMarkdown";
import { extractInlineChoices } from "./inlineChoices";
import { ChatMessageScopeContext, useChatExpandedState } from "./expansionState";
import { CreatorContext } from "./ChatLayout";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  conversationMessageText,
  copyableMessageText,
  isAssistantCommentary,
  type DokodTranscriptMessage,
  type TranscriptRun,
} from "./conversation";
import { ToolResult, type ChatAvatarActivity } from "./ToolResult";
import { formatCompactMessageTimestamp, formatFullMessageTimestamp } from "./messageTimestamp";
import { useDokodI18n } from "../../i18n";
import { AgentAvatar, resolveAgentArtwork } from "./agentArtwork";
import { ChatParticipant, Row } from "./ChatParticipant";
import { VoiceMinutesHeader, VoiceMinutesToggle } from "./VoiceMinutesChrome";
import { parseVoiceMinutes } from "./voiceMinutes";
import { QuoteSource } from "./QuoteSource";
import {
  ConversationMessagesConfigContext,
  ReferenceRowContext,
  RunFooter,
  messageFooterUnixMs,
  shouldPassThroughNativeContextMenu,
  type Attachment,
  type ConversationMessagesProps,
  type ReferenceRowAttributes,
} from "./ConversationMessagesContext";
import {
  displayAttachment,
  isMemorySync,
  isSystemNoticeMessage,
  isWork,
  noPreview,
  SETTLED_RUN_STATES,
  SystemNoticeView,
} from "./ConversationRunViews";
import type { InlineHtmlSend } from "./markdown/context";

function ReasoningDetails({
  messageId,
  label,
  content,
  onLinkClick,
  minimal = false,
}: {
  messageId: string;
  label: string;
  content: string;
  onLinkClick?: (href: string) => void;
  minimal?: boolean;
}) {
  const [open, setOpen] = useChatExpandedState(`reasoning:${messageId}`);
  return (
    <details
      className={minimal ? "chat-reasoning chat-reasoning--minimal" : "chat-reasoning"}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary
        data-agent-transcript-scroll-away-intent
        onClick={(event) => playUiSound("tick", { event })}
      >
        {minimal ? (
          <span className="chat-worklog-row__icon">
            <ThinkingIcon size={14} aria-hidden />
          </span>
        ) : null}
        <span className={minimal ? "chat-worklog-row__label" : undefined}>
          {label}
        </span>
        <ArrowRightIcon size={12} aria-hidden />
      </summary>
      {open && (
        <div className="chat-reasoning__body">
          <AgentMessageMarkdown content={content} onLinkClick={onLinkClick} />
        </div>
      )}
    </details>
  );
}

export const Message = memo(function Message() {
  const { t, locale } = useDokodI18n();
  const {
    message: m,
    run,
    final,
    header,
    avatarActivity,
    isLatest,
    inReplyAttachments,
    showInRowRunFooter,
    continuesPrevUser,
    continuesNextUser,
    choicesDismissed,
    choicesDisabled,
    readonlyChoices,
    choicesAnimateEnter,
    isPendingConfirmation,
    savedInboxItemId,
    isSavingToInbox,
    contextMenuOpen,
    collapseEnabled,
    collapsed,
    voiceMinutesCandidate,
    collapseMaxHeight,
    collapseMinOverflow,
  } = useContext(Row)!;
  const config = useContext(ConversationMessagesConfigContext)!;
  const [animateOnMount] = useState(() => config.isLiveArrival(m.id));
  const user = m.role === "user",
    systemNotice = !user && isSystemNoticeMessage(m),
    load = config.hasLoadMessageBody ? config.loadMessageBody : undefined,
    creator = useContext(CreatorContext);
  const [busy, setBusy] = useState(false);
  const { copied, copy: copyWithFeedback } = useCopyFeedback();
  const link = config.onLinkClick;
  const userIdentity = m.actorUserId && creator(m.actorUserId);
  const person = user
    ? userIdentity
      ? { name: userIdentity.displayName, avatarUrl: userIdentity.avatarUrl }
      : config.participantPresentation?.user
    : config.resolveAgentParticipant?.(config.agentKey, m.runId) ||
      config.participantPresentation?.agent;
  const text =
    conversationMessageText(m) ??
    (m.bodyTruncated ? "" : t("common.chat.messages.unrenderableMessage"));
  const isRunSettled = Boolean(run && SETTLED_RUN_STATES.has(run.state));
  const streaming =
    !user &&
    !isRunSettled &&
    m.role !== "system" &&
    m.status === "running";
  useEffect(() => {
    if (animateOnMount) config.consumeLiveArrival(m.id);
  }, [animateOnMount, config, m.id]);
  const enableChoices =
    !user &&
    !m.revealed &&
    m.kind === "text" &&
    !m.bodyTruncated &&
    config.hasOnSelectChoice;
  const hasReadonlyChoices =
    !user &&
    m.kind === "text" &&
    !m.bodyTruncated &&
    Boolean(readonlyChoices?.length);
  const visibleAssistantReply =
    !user &&
    !systemNotice &&
    !m.child &&
    m.kind === "text" &&
    !isWork(m) &&
    !isMemorySync(m) &&
    !m.revealed;
  const standaloneAssistantReply =
    config.avatarPerAssistantBubble && visibleAssistantReply;
  const replyAgentKey =
    config.showAssistantAgentIcon &&
    m.role === "assistant" &&
    visibleAssistantReply
      ? run?.agentKey?.trim() || config.agentKey?.trim() || ""
      : "";
  const replyAgentLabel = replyAgentKey
    ? resolveAgentArtwork(replyAgentKey, "providerRail").displayName
    : "";
  const copyText = copyableMessageText(m);
  const canCopy = m.bodyTruncated || Boolean(copyText);
  const copyMessageContent = async (anchor?: HTMLElement | null) => {
    try {
      const raw =
        m.bodyTruncated && load
          ? await load(m.id, m.detailVersion || m.version)
          : copyableMessageText(m);
      if (raw == null || raw.trim().length === 0) throw new Error();
      const textToCopy =
        !user && m.kind === "text" && config.hasOnSelectChoice
          ? extractInlineChoices(raw).body
          : raw;
      await copyWithFeedback(textToCopy, messageCopyFeedback(anchor));
    } catch {
      toast.error(t("common.chat.messages.copyFailed"));
    }
  };
  const customAction = config.renderMessageAction?.(m, final);
  const bubbleMatter = useBubbleMatterAttribution();
  const renderedAssistantFooter =
    !user && !streaming && visibleAssistantReply
      ? config.renderAssistantFooter?.(m, avatarActivity)
      : undefined;
  const bubbleMatterNode = !bubbleMatter || streaming
    ? null
    : user
      ? bubbleMatter.renderInputMatters({
          id: m.id,
          inputId: m.input?.inputId,
          runId: m.runId,
        })
      : renderedAssistantFooter || !m.runId
        ? null
        : bubbleMatter.renderRunMatters(m.runId, { messageId: m.id });
  const canSaveToInbox = Boolean(
    config.onSaveToInbox && config.canSaveToInbox?.(m, final),
  );
  const hasActions = canCopy || canSaveToInbox || Boolean(customAction) || Boolean(bubbleMatterNode);
  const footerTimeMs = messageFooterUnixMs(m, user, streaming);
  const footerTimeLabel =
    footerTimeMs > 0 ? formatCompactMessageTimestamp(footerTimeMs, locale) : "";
  const footerTimeTitle =
    footerTimeMs > 0 ? formatFullMessageTimestamp(footerTimeMs, locale) : "";
  const footerTimeIso =
    footerTimeMs > 0 ? new Date(footerTimeMs).toISOString() : undefined;
  const showFooterTime = Boolean(footerTimeLabel);
  const showFooter =
    !streaming &&
    (user || final || visibleAssistantReply) &&
    (hasActions || showFooterTime);
  const saveToInboxLabel = t(
    savedInboxItemId ? "common.chat.messages.savedInInbox" : "common.chat.messages.saveToInbox",
  );
  const footerContent = showFooter ? (
    <>
      {hasActions && (
        <span className="chat-message-actions" role="group" data-copied={copied || undefined}>
          {!user && customAction}
          {canCopy && (
            <MessageActionTooltip label={t("common.chat.messages.copyMessage")}>
              <button
                type="button"
                data-sound="none"
                aria-label={t("common.chat.messages.copyMessage")}
                onClick={(event) => {
                  void copyMessageContent(event.currentTarget);
                }}
              >
                <CopyStateIcon
                  copied={copied}
                  idleIcon={<CopyIcon size={14} aria-hidden />}
                  copiedIcon={<CheckIcon size={14} aria-hidden />}
                />
              </button>
            </MessageActionTooltip>
          )}
          {user && customAction}
          {canSaveToInbox ? (
            <SaveToInboxButton
              label={saveToInboxLabel}
              savedItemId={savedInboxItemId}
              saving={isSavingToInbox}
              onSave={() => config.onSaveToInbox?.(m)}
            />
          ) : null}
          {bubbleMatterNode}
        </span>
      )}
      {showFooterTime && (
        <QuickTooltip label={footerTimeTitle || undefined}>
          <time
            className="chat-message-time"
            dateTime={footerTimeIso}
          >
            {footerTimeLabel}
          </time>
        </QuickTooltip>
      )}
    </>
  ) : null;
  const footerNode = showFooter ? (
    <footer className="chat-message-footer" data-agent-annotation-exclude="true">
      {user ? <div className="chat-message-footer__track">{footerContent}</div> : footerContent}
    </footer>
  ) : null;
  const custom = user
    ? config.renderUserMessage?.(
        m,
        config.userMessageSeatsFooter ? footerNode : undefined,
      )
    : undefined;
  const customSeatsFooter = Boolean(
    user && custom && config.userMessageSeatsFooter,
  );
  const handleToggleCollapse = useDetachedCallback(() => {
    config.toggleAssistantCollapse(m, { final, isLatest });
  }, [config.toggleAssistantCollapse, final, isLatest, m]);
  const collapseControl = useMemo<ChatReplyCollapseControl | undefined>(
    () =>
      collapseEnabled &&
      !user &&
      (final || standaloneAssistantReply) &&
      !m.bodyTruncated &&
      m.kind === "text"
        ? {
            collapsed,
            onToggle: handleToggleCollapse,
            maxCollapsedHeight: collapseMaxHeight,
            minOverflowHeight: collapseMinOverflow,
          }
        : undefined,
    [
      collapseEnabled,
      collapsed,
      collapseMaxHeight,
      collapseMinOverflow,
      final,
      handleToggleCollapse,
      m.bodyTruncated,
      m.kind,
      standaloneAssistantReply,
      user,
    ],
  );
  const minutes = useMemo(
    () => (voiceMinutesCandidate ? parseVoiceMinutes(text) : undefined),
    [text, voiceMinutesCandidate],
  );
  const minutesFold = !streaming && collapseControl ? minutes?.fold : undefined;
  const assistantHeader = () =>
    user ? undefined : config.renderAssistantHeader?.(m, avatarActivity);
  const assistantFooter = () =>
    renderedAssistantFooter !== undefined
      ? renderedAssistantFooter
      : user
        ? undefined
        : config.renderAssistantFooter?.(m, avatarActivity);
  const workspaceFileContext = useMemo(
    () => ({ threadId: config.threadId, runId: m.runId || undefined }),
    [config.threadId, m.runId],
  );
  const handleSelectChoice = useDetachedCallback(
    (choice: string, page?: InlineHtmlSend) => {
      const rawText = conversationMessageText(m) ?? "";
      return config.onSelectChoice(choice, {
        messageId: m.id,
        runId: m.runId || undefined,
        bodyText: extractInlineChoices(rawText).body,
        rawText,
      }, page);
    },
    [config.onSelectChoice, m],
  );
  const handleEditChoice = useDetachedCallback(
    (choice: string) => {
      const rawText = conversationMessageText(m) ?? "";
      return config.onEditChoice(choice, {
        messageId: m.id,
        runId: m.runId || undefined,
        bodyText: extractInlineChoices(rawText).body,
        rawText,
      });
    },
    [config.onEditChoice, m],
  );
  const hasAssistantMarkdown =
    m.role === "assistant" &&
    !systemNotice &&
    m.kind !== "tool_call" &&
    m.kind !== "reasoning";
  const hasBubbleContextMenu = hasAssistantMarkdown || (user && !systemNotice);
  const canReplyInMenu = Boolean(
    hasAssistantMarkdown &&
      !m.revealed &&
      config.onReplyToMessage &&
      config.canReplyToMessage?.(m, final),
  );
  const handleBubbleContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!hasBubbleContextMenu) return;
    if (!canReplyInMenu && !canCopy && !canSaveToInbox) return;
    if (shouldPassThroughNativeContextMenu(event)) return;
    event.preventDefault();
    config.openAssistantContextMenu({
      messageId: m.id,
      x: event.clientX,
      y: event.clientY,
      canReply: canReplyInMenu,
      canCopy,
      canSaveToInbox,
      isSavedToInbox: Boolean(savedInboxItemId),
      onReply: canReplyInMenu
        ? () => config.onReplyToMessage?.(m)
        : undefined,
      onCopy: canCopy ? () => void copyMessageContent(null) : undefined,
      onSaveToInbox: canSaveToInbox ? () => config.onSaveToInbox?.(m) : undefined,
    });
  };
  const isContextMenuOpen = hasBubbleContextMenu && contextMenuOpen;
  const referenceRowAttrs = useMemo<ReferenceRowAttributes | null>(
    () =>
      m.kind === "reference"
        ? {
            className: "chat-row chat-reference-row",
            "data-message-id": m.id,
            "data-message-role": m.role,
            "data-chat-message": m.id,
            "data-agent-transcript-row": m.id,
            "data-reference-kind": m.reference?.refKind,
            "data-reference-id": m.reference?.refId,
          }
        : null,
    [m.id, m.kind, m.reference?.refId, m.reference?.refKind, m.role],
  );
  if (m.kind === "reference" && referenceRowAttrs) {
    const referenceRow = config.renderReferenceRow?.(m, referenceRowAttrs);
    if (referenceRow) {
      return (
        <ReferenceRowContext.Provider value={referenceRowAttrs}>
          {referenceRow}
        </ReferenceRowContext.Provider>
      );
    }
    const referenceContent = config.renderReferenceMessage?.(m);
    if (!referenceContent) return null;
    return (
      <div {...referenceRowAttrs}>
        <div className="chat-message-anchor">{referenceContent}</div>
      </div>
    );
  }
  return (
    <div
      className={user ? "chat-row chat-user" : "chat-row"}
      data-message-id={m.id}
      data-message-role={m.role}
      data-chat-message={m.id}
      data-agent-transcript-row={m.id}
      data-assistant-markdown={hasAssistantMarkdown ? "true" : undefined}
      data-narration={
        hasAssistantMarkdown && (m.revealed || (run?.state === "completed" && isAssistantCommentary(m)))
          ? "true"
          : undefined
      }
      data-pending-confirmation={
        hasAssistantMarkdown && isPendingConfirmation ? "true" : undefined
      }
      data-context-menu-open={isContextMenuOpen ? "true" : undefined}
      data-body-truncated={m.bodyTruncated ? "true" : undefined}
      data-user-continues-prev={user && continuesPrevUser ? "true" : undefined}
      data-user-continues-next={user && continuesNextUser ? "true" : undefined}
      data-has-agent-icon={replyAgentKey ? "true" : undefined}
    >
      {header && !systemNotice && config.participantPresentation?.enabled && person && (
        <ChatParticipant
          person={person}
          role={user ? "user" : "assistant"}
        />
      )}
      {replyAgentKey && (
        <QuickTooltip label={replyAgentLabel}>
          <span
            className="chat-assistant-agent-icon"
            data-agent-annotation-exclude="true"
          >
            <AgentAvatar agentKey={replyAgentKey} label={replyAgentLabel} size={22} />
          </span>
        </QuickTooltip>
      )}
      <div className="chat-message-anchor">
        <QuoteSource
          sourceId={systemNotice ? undefined : m.id}
          role={m.role}
          selectable={!m.bodyTruncated}
          onContextMenu={hasBubbleContextMenu ? handleBubbleContextMenu : undefined}
        >
          {custom ??
            (systemNotice ? (
              <SystemNoticeView
                message={m}
                isLatest={isLatest}
                onLoadFull={
                  load
                    ? () => load(m.id, m.detailVersion || m.version)
                    : undefined
                }
                resolveWorkspaceName={config.resolveWorkspaceName}
              />
            ) : (
              <ChatMessageScopeContext.Provider value={m.id}>
              <AgentMarkdownWorkspaceFileContext.Provider value={workspaceFileContext}>
                {m.kind === "tool_call" ? (
                  <ToolResult
                    message={m}
                    onLinkClick={link}
                    minimal={config.minimalTimeline}
                  />
                ) : m.kind === "reasoning" ? (
                  <ReasoningDetails
                    messageId={m.id}
                    label={config.thinkingLabel}
                    content={text}
                    onLinkClick={link}
                    minimal={config.minimalTimeline}
                  />
                ) : (
                  <AgentMessageMarkdown
                    content={minutesFold && collapsed ? minutesFold.body : minutes?.body ?? text}
                    className={minutes && "chat-voice-minutes"}
                    plainFormatting={user}
                    streamKey={`${config.threadId}:${m.id}`}
                    streaming={streaming}
                    animateOnMount={animateOnMount}
                    onLinkClick={link}
                    extractChoices={enableChoices}
                    staticChoices={hasReadonlyChoices ? readonlyChoices : undefined}
                    onSelectChoice={enableChoices ? handleSelectChoice : undefined}
                    onEditChoice={enableChoices && config.hasOnEditChoice ? handleEditChoice : undefined}
                    choicesDisabled={choicesDisabled || hasReadonlyChoices}
                    choicesDismissed={enableChoices ? choicesDismissed : undefined}
                    choicesAnimateEnter={choicesAnimateEnter}
                    pendingConfirmation={enableChoices && isPendingConfirmation}
                    pendingConfirmationLabel={
                      enableChoices ? config.pendingChoiceBadgeLabel : undefined
                    }
                    header={
                      minutes ? (
                        <>
                          {assistantHeader()}
                          <VoiceMinutesHeader title={minutes.title} />
                        </>
                      ) : assistantHeader()
                    }
                    footer={
                      minutesFold ? (
                        <>
                          <VoiceMinutesToggle
                            collapsed={collapsed}
                            hiddenSections={minutesFold.hiddenSections}
                            onToggle={handleToggleCollapse}
                          />
                          {assistantFooter()}
                        </>
                      ) : assistantFooter()
                    }
                    collapseControl={minutesFold ? undefined : collapseControl}
                  />
                )}
              </AgentMarkdownWorkspaceFileContext.Provider>
              </ChatMessageScopeContext.Provider>
            ))}
        </QuoteSource>
        {m.bodyTruncated && !custom && !systemNotice && load && (
          <button
            data-agent-transcript-scroll-away-intent
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void load(m.id, m.detailVersion || m.version)
                .catch((e) => toast.error(errorMessage(e)))
                .finally(() => setBusy(false));
            }}
          >
            {busy
              ? t("common.chat.messages.loadingFullReply")
              : t("common.chat.messages.expandFullReply")}
          </button>
        )}
        {!customSeatsFooter && footerNode}
      </div>
      {config.renderUserMessageAfter?.(m)}
      {inReplyAttachments?.map((a) => displayAttachment(a))}
      {showInRowRunFooter && run && (
        <RunFooter run={run} />
      )}
    </div>
  );
});
export const MemoVirtualMessageBody = memo(function MemoVirtualMessageBody({
  message: baseMessage,
  projectPreview,
  run,
  final,
  header,
  avatarActivity,
  assistantChromeKey,
  isLatest,
  inReplyAttachments,
  showInRowRunFooter,
  continuesPrevUser,
  continuesNextUser,
  choicesDismissed,
  choicesDisabled,
  readonlyChoices,
  choicesAnimateEnter,
  isPendingConfirmation,
  savedInboxItemId,
  isSavingToInbox,
  contextMenuOpen,
  collapseEnabled,
  collapsed,
  voiceMinutesCandidate,
  collapseMaxHeight,
  collapseMinOverflow,
}: {
  message: DokodTranscriptMessage;
  projectPreview?: ConversationMessagesProps["projectPreview"];
  run: TranscriptRun | undefined;
  final: boolean;
  header: boolean;
  avatarActivity: ChatAvatarActivity;
  assistantChromeKey: string;
  isLatest: boolean;
  inReplyAttachments: readonly Attachment[] | undefined;
  showInRowRunFooter: boolean;
  continuesPrevUser: boolean;
  continuesNextUser: boolean;
  choicesDismissed: boolean;
  choicesDisabled: boolean;
  readonlyChoices: readonly string[] | undefined;
  choicesAnimateEnter: boolean;
  isPendingConfirmation: boolean;
  savedInboxItemId: string | undefined;
  isSavingToInbox: boolean;
  contextMenuOpen: boolean;
  collapseEnabled: boolean;
  collapsed: boolean;
  voiceMinutesCandidate: boolean;
  collapseMaxHeight: number | undefined;
  collapseMinOverflow: number | undefined;
}) {
  const { current } = usePaneSnapshot(baseMessage.preview?.store ?? noPreview);
  const message = current && projectPreview ? projectPreview(current) : current ?? baseMessage;
  const rowValue = useMemo(
    () => ({
      message,
      run,
      final,
      header,
      avatarActivity,
      assistantChromeKey,
      isLatest,
      inReplyAttachments,
      showInRowRunFooter,
      continuesPrevUser,
      continuesNextUser,
      choicesDismissed,
      choicesDisabled,
      readonlyChoices,
      choicesAnimateEnter,
      isPendingConfirmation,
      savedInboxItemId,
      isSavingToInbox,
      contextMenuOpen,
      collapseEnabled,
      collapsed,
      voiceMinutesCandidate,
      collapseMaxHeight,
      collapseMinOverflow,
    }),
    [
      message,
      run,
      final,
      header,
      avatarActivity,
      assistantChromeKey,
      isLatest,
      inReplyAttachments,
      showInRowRunFooter,
      continuesPrevUser,
      continuesNextUser,
      choicesDismissed,
      choicesDisabled,
      readonlyChoices,
      choicesAnimateEnter,
      isPendingConfirmation,
      savedInboxItemId,
      isSavingToInbox,
      contextMenuOpen,
      collapseEnabled,
      collapsed,
      voiceMinutesCandidate,
      collapseMaxHeight,
      collapseMinOverflow,
    ],
  );
  return (
    <Row.Provider value={rowValue}>
      <Message />
    </Row.Provider>
  );
});
