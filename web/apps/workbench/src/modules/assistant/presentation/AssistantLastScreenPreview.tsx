import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { ImageFileIcon } from "@dokod/ui-system/icons/system-icons";
import { UserFileAttachmentCard } from "../../../shared/chat/UserFileAttachmentCard";
import { useDokodI18n } from "../../../i18n";
import {
  previewChoicesByMessageId,
  toPreviewConversationMessages,
  type AssistantLastScreenPreview,
} from "../../../shared/assistantLastScreenCacheSchema";
import {
  AgentComposerDock,
  AgentThreadCreatorPresentationProvider,
  AgentTimelineViewport,
} from "../../../shared/chat/ChatLayout";
import {
  AgentMarkdownStaticPreviewContext,
  AgentMessageMarkdown,
} from "../../../shared/chat/ChatMarkdown";
import { PreviewImagesContext } from "../../../shared/chat/previewImages";
import { MarkdownPullRequestContext } from "../../../shared/chat/MarkdownPullRequestContext";
import { projectDokodConversation, type DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { AgentPromptComposer, type PromptComposerLabels } from "../../../shared/chat/PromptEditor";
import type { PromptComposerAttachment, PromptSlashCommands } from "../../../shared/chat/promptTypes";
import { AgentConversationFlow } from "../../../shared/chat/ConversationMessages";
import { replyOpensFolded } from "../../../shared/chat/replyCollapseThreshold";
import { voiceMinutesCandidateIds, voiceMinutesFoldDefaults } from "../../../shared/chat/voiceMinutes";
import {
  captureViewportScrollAnchor,
  computeAnchorAlignedScrollTop,
  threadScrollStore,
} from "../../../shared/chat/threadScrollStorage";

const PREVIEW_BOTTOM_DETACH_THRESHOLD_PX = 24;
const EMPTY_PREVIEW_SLASH_COMMANDS: PromptSlashCommands = {
  selectionKey: "",
  commands: [],
  known: true,
  loading: false,
  error: "",
  skillsLoading: true,
  supportsInlineSkills: true,
  onOpen() {},
  onRefresh() {},
};

export function PreviewUserMessage({
  message,
  footer,
}: {
  message: DokodTranscriptMessage;
  footer?: ReactNode;
}) {
  const blocks = message.input?.content ?? [];
  const attachments = blocks.filter(
    (block) => (block.type === "image" || block.type === "file") && Boolean(block.name?.trim()),
  );
  const text = message.input?.text?.trim() ?? "";

  const images = attachments.filter(att => att.type === "image");
  const files = attachments.filter(att => att.type === "file");
  return (
    <>
      <div className="thread-user-message chat-input-bubble">
        <div className="dokod-historical-input">
          {images.length > 0 && (
            <div className="dokod-input-attachments">
              {images.map((att, index) => (
                <span key={index} className="dokod-historical-image" role="img" aria-label={att.name}>
                  <span className="chat-image-placeholder">
                    <ImageFileIcon aria-hidden size={16} />
                  </span>
                </span>
              ))}
            </div>
          )}
          {files.length > 0 && (
            <div className="dokod-input-files">
              {files.map((att, index) => (
                <UserFileAttachmentCard key={index} name={att.name!} mimeType={att.mimeType} />
              ))}
            </div>
          )}
          {text ? (
            <div className="dokod-input-text-anchor">
              <div className="dokod-input-text">
                <AgentMessageMarkdown
                  content={text}
                  plainFormatting
                  streamKey={`preview:${message.threadId}:${message.id}`}
                  streaming={false}
                  animateOnMount={false}
                />
              </div>
              {footer}
            </div>
          ) : null}
        </div>
      </div>
      {!text && footer}
    </>
  );
}

/**
 * Pure read-only static preview rendered immediately after identity confirmation
 * while `api.home()` is still in flight.
 *
 * - Allows free reading & scrolling through cached dialogue.
 * - Locks control actions (no reply/quote/choices/retry) and sending; the composer
 *   still accepts typing so the draft carries over once the real conversation attaches.
 * - Syncs scroll detachment into `threadScrollStore` so authoritative handover never steals scroll.
 */
export const AssistantLastScreenPreviewView = memo(function AssistantLastScreenPreviewView({
  preview,
  accountId,
  accountDisplayName,
  accountAvatarUrl,
  composerLabels,
  draftText,
  onChangeDraftText,
  attachments,
  onFiles,
  onRemoveAttachment,
}: {
  preview: AssistantLastScreenPreview;
  accountId: string;
  accountDisplayName: string;
  accountAvatarUrl: string;
  composerLabels: PromptComposerLabels;
  draftText: string;
  onChangeDraftText: (text: string) => void;
  attachments: readonly PromptComposerAttachment[];
  onFiles: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
}) {
  const { t } = useDokodI18n();
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const images = useMemo(() => ({ read: () => preview }), [preview]);
  const readonlyChoicesByMessageId = useMemo(() => {
    const map = previewChoicesByMessageId(preview.messages);
    return map.size > 0 ? map : undefined;
  }, [preview]);
  const conversation = useMemo(
    () =>
      projectDokodConversation({
        thread: {
          id: preview.threadId,
          agentKey: preview.agentKey || "codex",
        },
        messages: toPreviewConversationMessages(preview, accountId),
        runs: [],
      }),
    [accountId, preview],
  );

  const voiceMinutesCandidates = useMemo(
    () => voiceMinutesCandidateIds(conversation.messages, true),
    [conversation],
  );
  // Replies open folded as in the live conversation, so it takes over at the same height.
  const minutesFoldDefaults = useMemo(
    () => voiceMinutesFoldDefaults(conversation.messages, voiceMinutesCandidates),
    [conversation, voiceMinutesCandidates],
  );
  const latestReplyId = useMemo(
    () => conversation.messages.findLast((message) => message.role === "assistant")?.id,
    [conversation],
  );
  const [toggledReplies, setToggledReplies] = useState<readonly string[]>([]);
  const resolveReplyCollapse = (message: DokodTranscriptMessage) => {
    const toggled = toggledReplies.includes(message.id);
    const opensFolded = replyOpensFolded(message.id === latestReplyId, minutesFoldDefaults.get(message.id));
    return {
      collapsed: opensFolded !== toggled,
      onToggle: () => setToggledReplies((ids) => (toggled ? ids.filter((id) => id !== message.id) : [...ids, message.id])),
    };
  };

  const lookupCreator = useCallback(
    (userId: string) =>
      userId === accountId
        ? {
            displayName: accountDisplayName,
            avatarUrl: accountAvatarUrl || null,
            status: "active",
          }
        : null,
    [accountAvatarUrl, accountDisplayName, accountId],
  );

  const transcriptLabels = useMemo<ComponentProps<typeof AgentConversationFlow>["labels"]>(
    () => ({
      toolCallsLabel: (count) => t("assistant.conversation.toolCalls", { count }),
      thinkingLabel: t("assistant.conversation.thinking"),
      processing: t("assistant.conversation.processing"),
    }),
    [t],
  );

  const renderUserMessage = useCallback(
    (message: DokodTranscriptMessage, footer?: ReactNode): ReactNode => {
      const hasAttachments = Boolean(
        message.input?.content?.some(
          (block) => (block.type === "image" || block.type === "file") && Boolean(block.name?.trim()),
        ),
      );
      if (!hasAttachments) return undefined;
      return <PreviewUserMessage message={message} footer={footer} />;
    },
    [],
  );

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const saved = threadScrollStore.read(preview.threadId);
    if (saved && saved.mode === "detached") {
      let alignedByAnchor = false;
      if (saved.anchor?.messageId) {
        const escapedId =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(saved.anchor.messageId)
            : saved.anchor.messageId.replace(/["\\]/g, "\\$&");
        const anchorEl = viewport.querySelector<HTMLElement>(`[data-chat-message="${escapedId}"]`);
        if (anchorEl) {
          const { target } = computeAnchorAlignedScrollTop({
            viewportTop: viewport.getBoundingClientRect().top,
            anchorTop: anchorEl.getBoundingClientRect().top,
            desiredOffset: saved.anchor.offset,
            currentScrollTop: viewport.scrollTop,
            maxScrollTop: viewport.scrollHeight - viewport.clientHeight,
          });
          viewport.scrollTop = target;
          alignedByAnchor = true;
        }
      }
      if (!alignedByAnchor) {
        const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        viewport.scrollTop = Math.min(maxScroll, Math.max(0, saved.scrollTop));
      }
    } else {
      viewport.scrollTop = viewport.scrollHeight;
    }

    // Only update threadScrollStore when the user actually initiates manual scrolling
    // during the preview, so a shorter preview height never clobbers a saved detached anchor.
    let userScrollGestureSeen = false;
    let userScrolled = false;

    const markUserGesture = () => {
      userScrollGestureSeen = true;
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "PageUp" ||
        event.key === "PageDown" ||
        event.key === "Home" ||
        event.key === "End" ||
        event.key === " "
      ) {
        userScrollGestureSeen = true;
      }
    };

    const persistManualScroll = () => {
      const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      const distanceFromBottom = maxScroll - viewport.scrollTop;
      if (distanceFromBottom > PREVIEW_BOTTOM_DETACH_THRESHOLD_PX) {
        const anchor = captureViewportScrollAnchor(viewport);
        threadScrollStore.write(preview.threadId, {
          mode: "detached",
          scrollTop: viewport.scrollTop,
          ...(anchor ? { anchor } : {}),
        });
      } else {
        threadScrollStore.write(preview.threadId, {
          mode: "following",
          scrollTop: viewport.scrollTop,
        });
      }
    };

    let persistTimer: number | null = null;
    const handleScroll = () => {
      if (!userScrollGestureSeen) return;
      userScrolled = true;
      if (persistTimer !== null) return;
      persistTimer = window.setTimeout(() => {
        persistTimer = null;
        persistManualScroll();
      }, 150);
    };

    viewport.addEventListener("wheel", markUserGesture, { passive: true });
    viewport.addEventListener("touchmove", markUserGesture, { passive: true });
    viewport.addEventListener("pointerdown", markUserGesture, { passive: true });
    viewport.addEventListener("keydown", handleKeyDown);
    viewport.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      if (persistTimer !== null) {
        window.clearTimeout(persistTimer);
        persistTimer = null;
      }
      if (userScrolled) {
        persistManualScroll();
      }
      viewport.removeEventListener("wheel", markUserGesture);
      viewport.removeEventListener("touchmove", markUserGesture);
      viewport.removeEventListener("pointerdown", markUserGesture);
      viewport.removeEventListener("keydown", handleKeyDown);
      viewport.removeEventListener("scroll", handleScroll);
    };
  }, [preview.threadId]);

  return (
    <div
      className="chat-pane dokod-assistant-router-pane"
      data-testid="assistant-readonly-preview"
      data-readonly-preview="true"
    >
      <MarkdownPullRequestContext.Provider value={undefined}>
        <AgentMarkdownStaticPreviewContext.Provider value={true}>
          <PreviewImagesContext.Provider value={images}>
          <AgentThreadCreatorPresentationProvider lookup={lookupCreator}>
            <AgentTimelineViewport viewportRef={viewportRef}>
              <AgentConversationFlow
                conversation={conversation}
                hideSettledRunWork
                avatarPerAssistantBubble
                timeSeparators
                isLoading={false}
                liveReady
                choicesDisabled
                readonlyChoicesByMessageId={readonlyChoicesByMessageId}
                choicesAnimateEnter={false}
                voiceMinutesCandidateIds={voiceMinutesCandidates}
                resolveAssistantCollapse={resolveReplyCollapse}
                renderUserMessage={renderUserMessage}
                userMessageSeatsFooter
                loadingLabel={t("assistant.conversation.restoringTranscript")}
                empty={null}
                labels={transcriptLabels}
              />
            </AgentTimelineViewport>
          </AgentThreadCreatorPresentationProvider>
          </PreviewImagesContext.Provider>
        </AgentMarkdownStaticPreviewContext.Provider>
      </MarkdownPullRequestContext.Provider>
      <AgentComposerDock>
        <AgentPromptComposer
          layout="dock"
          controlsPlacement="prompt-input"
          composerLayout="two-row"
          showPaletteTriggers
          slashCommands={EMPTY_PREVIEW_SLASH_COMMANDS}
          value={draftText}
          onChange={onChangeDraftText}
          onSend={() => false}
          submitLocked
          onCancel={() => {}}
          onFiles={onFiles}
          onRemoveAttachment={onRemoveAttachment}
          attachments={attachments}
          labels={composerLabels}
        />
      </AgentComposerDock>
    </div>
  );
});
