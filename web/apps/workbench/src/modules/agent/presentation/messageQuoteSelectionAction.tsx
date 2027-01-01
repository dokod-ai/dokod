import { previewInComposer } from "../../../shared/chat/composerPreview";
import type {
  AgentTranscriptSelectionAction,
  QuoteCommand,
  QuoteCommandSecondaryAction,
} from "../../../shared/chat/quoteSelection";
import { InboxLinedIcon, QuoteIcon } from "@dokod/ui-system/icons/system-icons";
import { formatLocaleNumber, t } from "../../../i18n";
import {
  MESSAGE_QUOTE_MAX_TEXT,
  captureMessageQuoteSelection,
  createMessageQuotePlaceholder,
  messageQuoteLabel,
  toExcerptMessageQuotePayload,
  type ConversationQuotePayload,
} from "../domain/messageQuoteMentions";

export const MESSAGE_QUOTE_SELECTION_ACTION_ID = "message-quote";
export const MESSAGE_INBOX_SAVE_SELECTION_ACTION_ID = "save-to-inbox";

function buildSelectionCommand(
  root: HTMLElement,
  payload: ConversationQuotePayload,
  options: {
    readonly onInsertQuote?: (payload: ConversationQuotePayload) => boolean;
    readonly previewQuote?: QuoteCommand["preview"];
    readonly onSaveExcerpt?: (payload: ConversationQuotePayload) => boolean | void;
    readonly canSaveMessage?: (messageId: string) => boolean;
  },
): QuoteCommand | null {
  const canQuote = Boolean(options.onInsertQuote);
  const canSave = Boolean(
    options.onSaveExcerpt && (!options.canSaveMessage || options.canSaveMessage(payload.messageId)),
  );
  if (!canQuote && !canSave) return null;

  const secondaryActions: QuoteCommandSecondaryAction[] = canSave
    ? [
        {
          id: MESSAGE_INBOX_SAVE_SELECTION_ACTION_ID,
          label: t("agent.conversation.saveToInbox"),
          icon: <InboxLinedIcon size={13} aria-hidden />,
          execute: () => options.onSaveExcerpt?.(payload),
        },
      ]
    : [];

  if (!canQuote) {
    return {
      hidePrimary: true,
      secondaryActions,
      isValid: () => root.isConnected,
    };
  }

  if (payload.text.length > MESSAGE_QUOTE_MAX_TEXT) {
    return {
      label: t("agent.conversation.quoteSelection.tooLongLabel"),
      disabled: true,
      title: t("agent.conversation.quoteSelection.tooLongTitle", {
        max: formatLocaleNumber(MESSAGE_QUOTE_MAX_TEXT),
      }),
      ...(secondaryActions.length > 0 ? { secondaryActions } : {}),
      isValid: () => root.isConnected,
    };
  }

  return {
    ...(secondaryActions.length > 0 ? { secondaryActions } : {}),
    isValid: () => root.isConnected,
    ...(options.previewQuote ? { preview: options.previewQuote } : {}),
    execute: () => options.onInsertQuote?.(payload),
  };
}

export function createMessageQuoteSelectionAction({
  canInsertQuote,
  onInsertQuote,
  onSaveExcerpt,
  canSaveMessage,
}: {
  /** Whether the draft has room for one more quote. */
  canInsertQuote?: () => boolean;
  onInsertQuote?: (payload: ConversationQuotePayload) => boolean;
  onSaveExcerpt?: (payload: ConversationQuotePayload) => boolean | void;
  canSaveMessage?: (messageId: string) => boolean;
}): AgentTranscriptSelectionAction {
  const preview = (root: HTMLElement, text: string) => () =>
    root.isConnected && text.trim() && (canInsertQuote ? canInsertQuote() : true)
      ? previewInComposer(
          { kind: "quote", text: createMessageQuotePlaceholder("preview", messageQuoteLabel(text)) },
          root,
        )
      : undefined;
  return {
    id: MESSAGE_QUOTE_SELECTION_ACTION_ID,
    label: t("agent.conversation.quoteSelection.label"),
    icon: <QuoteIcon size={13} aria-hidden />,
    capture({ row, range: selectedRange }) {
      const selection = captureMessageQuoteSelection(row, selectedRange);
      if (!selection) return null;
      const { root, messageId, role, captured } = selection;
      const payload = toExcerptMessageQuotePayload({
        messageId,
        role,
        text: captured.text,
        startOffset: captured.startOffset,
        endOffset: captured.endOffset,
        ...(captured.prefix ? { prefix: captured.prefix } : {}),
        ...(captured.suffix ? { suffix: captured.suffix } : {}),
      });
      return buildSelectionCommand(root, payload, {
        onInsertQuote,
        previewQuote: onInsertQuote ? preview(root, captured.text) : undefined,
        onSaveExcerpt,
        canSaveMessage,
      });
    },
    captureText({ sourceElement, text }) {
      const root = sourceElement.closest<HTMLElement>('[data-agent-quote-selectable="true"]');
      const messageId = root?.dataset.agentQuoteSourceMessage;
      const role = root?.dataset.agentQuoteRole;
      if (!root || !messageId || (role !== "user" && role !== "assistant")) return null;
      const trimmed = text.trim();
      if (!trimmed) return null;
      // No offsets: the text is not part of the message's own text.
      const payload = toExcerptMessageQuotePayload({ messageId, role, text: trimmed });
      return buildSelectionCommand(root, payload, {
        onInsertQuote,
        previewQuote: onInsertQuote ? preview(root, trimmed) : undefined,
        onSaveExcerpt,
        canSaveMessage,
      });
    },
  };
}
