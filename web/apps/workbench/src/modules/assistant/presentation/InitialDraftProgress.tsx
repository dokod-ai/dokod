import { useCallback, useMemo, type ComponentProps, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { AgentComposerDock, AgentTimelineViewport } from "../../../shared/chat/ChatLayout";
import { AgentConversationFlow } from "../../../shared/chat/ConversationMessages";
import { projectDokodConversation } from "../../../shared/chat/conversation";
import { AgentPromptComposer, type PromptComposerLabels } from "../../../shared/chat/PromptEditor";
import type { PromptAttachmentRecovery } from "../../../shared/chat/promptTypes";
import { useComposerImagePreview } from "../../../shared/chat/useComposerImagePreview";
import { IAgentWorkbench, type AttachmentDraft, type ConversationMessage } from "../../agent/contract";
import { PendingInitialDraftUserMessage, useTurnProcessingLabel } from "../../agent/presentation";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import type { PendingInitialDraft } from "../contract";

export function InitialDraftProgress({
  draft,
  computerId,
  followUpText,
  attachments,
  onFiles,
  onRemoveAttachment,
  attachmentRecovery,
  resolveLocalFile,
  focusRevision,
  labels,
  onChangeText,
  topBanner,
}: {
  draft: PendingInitialDraft;
  topBanner?: ReactNode;
  computerId?: string;
  followUpText: string;
  attachments: readonly AttachmentDraft[];
  onFiles: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  attachmentRecovery?: PromptAttachmentRecovery;
  resolveLocalFile?: (id: string) => File | undefined;
  focusRevision: number;
  labels: PromptComposerLabels;
  onChangeText: (text: string) => void;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const computers = usePaneSnapshot(workbench.computers.store).directory.computers;
  const startedAt = useMemo(() => Date.now(), [draft.inputId]);
  const conversation = useMemo(
    () =>
      projectDokodConversation({
        thread: {
          id: draft.inputId,
          agentKey: draft.agentKey || "codex",
        },
        messages: [
          {
            id: `client-submit:user:${draft.inputId}`,
            threadId: draft.inputId,
            ordinal: "1",
            version: "1",
            runId: "",
            commandId: "",
            role: "user",
            kind: "text",
            status: "completed",
            optimisticPrompt: true,
            actorUserId: workbench.account.id,
            input: {
              inputId: draft.inputId,
              text: draft.text,
              content: [
                ...draft.attachments.map((item) => ({
                  type: item.type,
                  name: item.name,
                })),
                ...(draft.text ? [{ type: "text", text: draft.text }] : []),
              ],
            },
            occurredAtUnixMs: String(startedAt),
            createdAtUnixMs: String(startedAt),
            updatedAtUnixMs: String(startedAt),
          },
        ],
        runs: [],
        preparingInputId: draft.inputId,
      }),
    [
      draft.agentKey,
      draft.attachments,
      draft.inputId,
      draft.text,
      startedAt,
      workbench.account.id,
    ],
  );
  const renderInitialDraftUserMessage = useCallback(
    (message: ConversationMessage, footer?: ReactNode): ReactNode =>
      draft.attachments.length > 0 ? (
        <PendingInitialDraftUserMessage
          message={message}
          attachments={draft.attachments}
          footer={footer}
        />
      ) : undefined,
    [draft.attachments],
  );
  const {
    canPreviewAttachment,
    onPreviewAttachment,
    onPreloadAttachmentPreview,
  } = useComposerImagePreview(attachments, { resolveLocalFile });
  const liveProcessingLabel = useTurnProcessingLabel({
    active: true,
    computers,
    agentComputerId: computerId,
    isFirstTurn: true,
    defaultLabel: t("assistant.conversation.processing"),
  });
  const transcriptLabels = useMemo<
    ComponentProps<typeof AgentConversationFlow>["labels"]
  >(
    () => ({
      toolCallsLabel: (count) => t("assistant.conversation.toolCalls", { count }),
      thinkingLabel: t("assistant.conversation.thinking"),
      processing: liveProcessingLabel,
    }),
    [liveProcessingLabel, t],
  );
  return (
    <>
      <AgentTimelineViewport>
        {topBanner}
        <AgentConversationFlow
          conversation={conversation}
          hideSettledRunWork
          timeSeparators
          renderUserMessage={
            draft.attachments.length > 0
              ? renderInitialDraftUserMessage
              : undefined
          }
          isLoading={false}
          loadingLabel={t("assistant.conversation.restoringTranscript")}
          empty={null}
          labels={transcriptLabels}
        />
      </AgentTimelineViewport>
      <AgentComposerDock>
        <AgentPromptComposer
          layout="dock"
          controlsPlacement="prompt-input"
          composerLayout="two-row"
          value={followUpText}
          focusRevision={focusRevision}
          onChange={onChangeText}
          onSend={() => false}
          onCancel={() => {}}
          onFiles={onFiles}
          onRemoveAttachment={onRemoveAttachment}
          attachmentRecovery={attachmentRecovery}
          canPreviewAttachment={canPreviewAttachment}
          onPreviewAttachment={onPreviewAttachment}
          onPreloadAttachmentPreview={onPreloadAttachmentPreview}
          attachments={attachments}
          submitting={false}
          labels={labels}
        />
      </AgentComposerDock>
    </>
  );
}
