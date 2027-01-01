import { NoticeGroup } from "../../../shared/NoticeBanner";
import { memo, useCallback, useEffect, useMemo, type ComponentProps, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { AgentComposerDock, AgentTimelineViewport } from "../../../shared/chat/ChatLayout";
import { AgentConversationFlow } from "../../../shared/chat/ConversationMessages";
import { AgentPromptComposer } from "../../../shared/chat/PromptEditor";
import { routerDraftKey } from "../../../shared/chat/composerDraftStore";
import { projectDokodConversation } from "../../../shared/chat/conversation";
import { useComposerImagePreview } from "../../../shared/chat/useComposerImagePreview";
import { usePaneSnapshot, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench, type ConversationMessage } from "../../agent/contract";
import {
  PendingInitialDraftUserMessage,
  composerThreadCatalog,
  useComposerExtensionMentions,
  useComposerSlashCommands,
  useTurnProcessingLabel,
} from "../../agent/presentation";
import { TimeUsedUpBanner } from "../../account-credits/presentation/PlanRefusalBanner";
import { isLocalComputer } from "../../computer-directory/contract";
import { IRouterConversations, type AssistantSettingsSection, type IAssistantService as AssistantService, type RouterDraft } from "../contract";
import type { LightTrialConversation, LightTrialStarterId } from "../domain/lightTrialConversation";
import {
  doesUnavailableTargetNeedLogin,
  type PrimaryRouterFocusTarget,
  type PrimaryRouterGuidanceConversation,
} from "../domain/primaryRouterSendGate";
import { AssistantAgentInstallHint, useAssistantComposerSetup, type AssistantAgentInstall } from "./AssistantAgentInstall";
import { useAssistantComputerCatalog } from "./AssistantComputerCatalog";
import { AssistantEmptyOpeningSlot, assistantPrimarySetupGuide, AssistantPrimarySetupGuideSlot } from "./AssistantLazySlots";
import { useAssistantComposerLabels } from "./useAssistantComposerPlaceholder";
import { usePrimaryRouterSendBlock } from "./usePrimaryRouterSendBlock";
import { useQuoteOriginClick } from "./useQuoteOriginClick";

/** A side conversation the owner has opened but not started yet. */
export const RouterDraftConversation = memo(function RouterDraftConversation({
  service,
  agentInstall,
  draftId,
  draft,
  visible = true,
  primarySetupGuidance,
  lightTrial,
  onConfigureLightTrial,
  onPreloadConfigureLightTrial,
  onClearPrimarySetupGuidance,
  onOpenPrimaryAuth,
  onOpenSettings,
  onPreloadSettings,
  onSend,
  onSelectOpeningStarter,
}: {
  service: AssistantService;
  agentInstall: AssistantAgentInstall;
  draftId: string;
  draft: RouterDraft;
  visible?: boolean;
  primarySetupGuidance: PrimaryRouterGuidanceConversation | null;
  lightTrial: LightTrialConversation | null;
  onConfigureLightTrial?: () => void;
  onPreloadConfigureLightTrial?: () => void;
  onClearPrimarySetupGuidance: (scopeKey?: string) => void;
  onOpenPrimaryAuth: (target: PrimaryRouterFocusTarget | null) => void;
  onOpenSettings?: (section?: AssistantSettingsSection) => void;
  onPreloadSettings?: () => void;
  onSend(): Promise<void>;
  onSelectOpeningStarter: (
    prompt: string,
    targetRouterId: string,
    starterId?: LightTrialStarterId,
    scopeKey?: string,
    allowLightTrial?: boolean,
  ) => boolean | Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const computerCatalog = useAssistantComputerCatalog();
  const labels = useAssistantComposerLabels(Boolean(computerCatalog));
  const workbench = useService(IAgentWorkbench);
  const threads = useService(IRouterConversations);
  const directory = useVisibleSnapshot(workbench.store, visible);
  const state = useVisibleSnapshot(service.store, visible);
  const sidePrimarySendBlock = usePrimaryRouterSendBlock({
    installation: agentInstall.installation,
    agentState: state.agent,
    target: draft.profile,
  });
  const sideSetup = useAssistantComposerSetup(agentInstall, !!sidePrimarySendBlock, onOpenSettings);
  const shouldPreloadSidePrimaryGuide = Boolean(visible && sidePrimarySendBlock);
  useEffect(() => {
    if (!shouldPreloadSidePrimaryGuide) return;
    void assistantPrimarySetupGuide.preload().catch(() => undefined);
  }, [shouldPreloadSidePrimaryGuide]);
  const draftScopeKey = `draft:${draftId}`;
  const slashCommands = useComposerSlashCommands();
  const { catalog: extensionCatalog } = useComposerExtensionMentions();
  const threadCatalog = useMemo(
    () => composerThreadCatalog(workbench, directory, state.currentRouterThreadId),
    [directory.error, directory.loading, state.currentRouterThreadId, workbench],
  );
  const driveCatalog = useMemo(
    () => ({
      loading: directory.driveItemsLoading,
      error: directory.driveItemsError,
      onOpen: () => void workbench.refreshDriveItems(""),
      onSearch: (query: string) => void workbench.refreshDriveItems(query),
      onRefresh: () => void workbench.refreshDriveItems(),
    }),
    [directory.driveItemsError, directory.driveItemsLoading, workbench],
  );
  const draftComposer = useMemo(
    () => service.composerDraft(routerDraftKey(draftId)),
    [draftId, service],
  );
  const draftState = useVisibleSnapshot(draftComposer.store, visible);
  const handleDraftFiles = useCallback(
    (files: File[]) => {
      draftComposer.addFiles(files);
    },
    [draftComposer],
  );
  const handleRemoveDraftAttachment = useCallback(
    (id: string) => {
      draftComposer.removeAttachment(id);
    },
    [draftComposer],
  );
  const draftAttachmentRecovery = useMemo(() => ({
    reupload: (id: string) => { draftComposer.reupload(id); },
    replace: (id: string, file: File) => { draftComposer.replace(id, file); },
  }), [draftComposer]);
  const {
    canPreviewAttachment: canPreviewDraftAttachment,
    onPreviewAttachment: onPreviewDraftAttachment,
    onPreloadAttachmentPreview: onPreloadDraftAttachmentPreview,
  } = useComposerImagePreview(draftState.attachments, {
    resolveLocalFile: (id) => draftComposer.localFile(id),
  });
  const pending = draft.pending;
  const startedAt = useMemo(() => Date.now(), [pending?.inputId]);
  const pendingAttachments = pending?.attachments ?? [];
  const pendingConversation = useMemo(() => {
    if (!pending) return null;
    return projectDokodConversation({
      thread: {
        id: pending.inputId,
        agentKey: draft.profile.agentKey || "codex",
      },
      messages: [
        {
          id: `draft-pending:user:${pending.inputId}`,
          threadId: pending.inputId,
          ordinal: "1",
          version: "1",
          runId: "",
          commandId: "",
          role: "user",
          kind: "text",
          status: "completed",
          actorUserId: workbench.account.id,
          input: {
            inputId: pending.inputId,
            text: pending.text,
            content: [
              ...pendingAttachments.map((item) => ({ type: item.type, name: item.name })),
              ...(pending.text ? [{ type: "text" as const, text: pending.text }] : []),
            ],
          },
          occurredAtUnixMs: String(startedAt),
          createdAtUnixMs: String(startedAt),
          updatedAtUnixMs: String(startedAt),
        },
      ],
      runs: [],
      preparingInputId: pending.inputId,
    });
  }, [draft.profile.agentKey, pending, pendingAttachments, startedAt, workbench.account.id]);
  const renderPendingDraftUserMessage = useCallback(
    (message: ConversationMessage, footer?: ReactNode): ReactNode =>
      pendingAttachments.length > 0 ? (
        <PendingInitialDraftUserMessage
          message={message}
          attachments={pendingAttachments}
          footer={footer}
        />
      ) : undefined,
    [pendingAttachments],
  );
  const draftComputers = usePaneSnapshot(workbench.computers.store).directory.computers;
  const onCloud = draftComputers.some(computer => computer.computerId === draft.profile.computerId && !isLocalComputer(computer.kind));
  const draftProcessingLabel = useTurnProcessingLabel({
    active: Boolean(pending),
    computers: draftComputers,
    agentComputerId: draft.profile.computerId,
    isFirstTurn: true,
    defaultLabel: t("assistant.conversation.processing"),
  });
  const transcriptLabels = useMemo<ComponentProps<typeof AgentConversationFlow>["labels"]>(
    () => ({
      toolCallsLabel: count => t("assistant.conversation.toolCalls", { count }),
      thinkingLabel: t("assistant.conversation.thinking"),
      processing: draftProcessingLabel,
    }),
    [draftProcessingLabel, t],
  );
  const handleQuoteClick = useQuoteOriginClick();
  const handleSelectDraftStarter = useCallback(
    (prompt: string, starterId?: LightTrialStarterId) =>
      onSelectOpeningStarter(prompt, draftId, starterId, `draft:${draftId}`, false),
    [draftId, onSelectOpeningStarter],
  );
  return <>
    <AgentTimelineViewport>
      {pendingConversation ? (
        <AgentConversationFlow
          conversation={pendingConversation}
          hideSettledRunWork
          timeSeparators
          renderUserMessage={pendingAttachments.length > 0 ? renderPendingDraftUserMessage : undefined}
          isLoading={false}
          loadingLabel={t("assistant.conversation.restoringTranscript")}
          empty={null}
          labels={transcriptLabels}
        />
      ) : (
        <>
          <AssistantEmptyOpeningSlot
            resetKey={draftScopeKey}
            disabled={Boolean(draft.pending)}
            lightTrial={lightTrial}
            agentInstall={agentInstall}
            onConfigureLightTrial={onConfigureLightTrial}
            onPreloadConfigureLightTrial={onPreloadConfigureLightTrial}
            onSelectStarter={handleSelectDraftStarter}
          />
          {primarySetupGuidance ? (
            <AssistantPrimarySetupGuideSlot
              resetKey={`primary-setup:${draftScopeKey}`}
              guidance={primarySetupGuidance}
              block={sidePrimarySendBlock}
              showUnavailableLoginAction={doesUnavailableTargetNeedLogin({
                focusTarget: sidePrimarySendBlock?.focusTarget ?? null,
                computers: workbench.computers.store.directory.computers,
                agentsByComputer: workbench.management.store.agentsByComputer,
              })}
              onOpenAuth={onOpenPrimaryAuth}
              onOpenSettings={
                onOpenSettings ? () => onOpenSettings("general") : undefined
              }
              onPreloadSettings={onPreloadSettings}
              onResendLatest={(text) => {
                onClearPrimarySetupGuidance(draftScopeKey);
                service.changeText(text);
                void onSend();
              }}
            />
          ) : null}
        </>
      )}
    </AgentTimelineViewport>
    <AgentComposerDock>
      <AgentPromptComposer layout="dock" controlsPlacement="prompt-input" composerLayout="two-row" showPaletteTriggers
        computerCatalog={computerCatalog}
        setupAction={sideSetup}
        contentScopeKey={`assistant-draft:${draftId}`}
        value={draftState.text} focusRevision={state.composerFocusRevision} onChange={text => service.changeText(text)}
        onMentionClick={handleQuoteClick}
        onSend={() => {
          const hasContent = draftComposer.hasContent();
          const activeDraftTabId = threads.store.activeTabId;
          if (agentInstall.installation !== "installed" || agentInstall.interceptSend(hasContent, activeDraftTabId)) {
            return false;
          }
          onClearPrimarySetupGuidance(draftScopeKey);
          void onSend();
          return Boolean(
            hasContent &&
            (!draftComposer.hasContent() ||
              threads.store.drafts[threads.store.activeTabId]?.pending),
          );
        }} onCancel={() => {}} labels={labels} disabled={!!draft.pending}
        submitting={false}
      voiceInput
        threadCatalog={threadCatalog}
        driveCatalog={driveCatalog}
        extensionCatalog={extensionCatalog}
        slashCommands={slashCommands}
        attachments={draftState.attachments}
        onFiles={handleDraftFiles}
        onRemoveAttachment={handleRemoveDraftAttachment}
        attachmentRecovery={draftAttachmentRecovery}
        canPreviewAttachment={canPreviewDraftAttachment}
        onPreviewAttachment={onPreviewDraftAttachment}
        onPreloadAttachmentPreview={onPreloadDraftAttachmentPreview}
        note={
          <NoticeGroup>
            {onCloud ? <TimeUsedUpBanner /> : null}
            <AssistantAgentInstallHint
              install={agentInstall}
              suppressIdleGuide={!!sideSetup}
              ready={state.phase === "ready"}
            />
          </NoticeGroup>
        } />
    </AgentComposerDock>
  </>;
});
