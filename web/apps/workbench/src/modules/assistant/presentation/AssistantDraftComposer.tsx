import { NoticeGroup } from "../../../shared/NoticeBanner";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ComponentProps,
} from "react";
import { useService } from "@dokod/infra/di";
import { toast } from "@dokod/ui-system/components/sonner";
import { useDokodI18n } from "../../../i18n";
import { AgentComposerDock } from "../../../shared/chat/ChatLayout";
import {
  AgentPromptComposer,
  type PromptComposerLabels,
} from "../../../shared/chat/PromptEditor";
import { useComposerImagePreview } from "../../../shared/chat/useComposerImagePreview";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench } from "../../agent/contract";
import {
  composerThreadCatalog,
  useComposerExtensionMentions,
  useComposerSlashCommands,
} from "../../agent/presentation";
import type {
  AssistantSettingsSection,
  IAssistantService as AssistantService,
} from "../contract";
import type { PrimaryRouterSendBlock } from "../domain/primaryRouterSendGate";
import {
  AssistantAgentInstallHint,
  useAssistantComposerSetup,
  type AssistantAgentInstall,
} from "./AssistantAgentInstall";
import { useComputers } from "../../computer-directory/presentation";
import { isLocalComputer } from "../../computer-directory/contract";
import { TimeUsedUpBanner } from "../../account-credits/presentation/PlanRefusalBanner";
import { TimeLeftBanner } from "../../account-credits/presentation/TimeLeftBanner";
import { AssistantRetentionBanner, useAssistantRetention } from "./AssistantRetentionBanner";
import { useAssistantComputerCatalog } from "./AssistantComputerCatalog";
import { AssistantSetupBlocker } from "./AssistantComposerControls";
import type { AssistantChatSetup } from "./useAssistantChatSetup";
import { assistantComposerPlaceholder } from "./useAssistantComposerPlaceholder";
import { useQuoteOriginClick } from "./useQuoteOriginClick";

/** Isolates draft text and focus-revision subscriptions so keystrokes never re-render AssistantDraftComposer. */
const AssistantDraftPromptBridge = memo(function AssistantDraftPromptBridge({
  service,
  ...props
}: Omit<ComponentProps<typeof AgentPromptComposer>, "value" | "focusRevision"> & {
  readonly service: AssistantService;
}) {
  const { text } = usePaneSnapshot(service.draft.store);
  const { composerFocusRevision } = usePaneSnapshot(service.store);
  return (
    <AgentPromptComposer
      {...props}
      value={text}
      focusRevision={composerFocusRevision}
    />
  );
});

export function AssistantDraftComposer({
  service,
  agentInstall,
  chatSetup,
  labels,
  hasActiveLightTrial = false,
  onClearLightTrial,
  primarySendBlock,
  onClearPrimarySetupGuidance,
  onSend,
  onOpenSettings,
}: {
  service: AssistantService;
  agentInstall: AssistantAgentInstall;
  chatSetup: AssistantChatSetup;
  labels: PromptComposerLabels;
  hasActiveLightTrial?: boolean;
  onClearLightTrial?: () => void;
  primarySendBlock?: PrimaryRouterSendBlock | null;
  onClearPrimarySetupGuidance?: (scopeKey?: string) => void;
  onSend: () => Promise<void>;
  onOpenSettings?: (section?: AssistantSettingsSection) => void;
}) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store);
  const draft = usePaneSnapshot(service.draft.store);
  const workbench = useService(IAgentWorkbench);
  const directory = usePaneSnapshot(workbench.store);
  const { interceptSend, cancelAutoContinuation } = agentInstall;
  // The conversation shows its own setup, which typing does not cancel.
  const inChatSetup = chatSetup.answers || chatSetup.running;
  const creatingComputer = agentInstall.creatingComputer && !chatSetup.answers;
  const computerSetupStage = inChatSetup && agentInstall.computerSetupStage === "installing" || chatSetup.answers
    ? "idle"
    : agentInstall.computerSetupStage;
  const managementState = usePaneSnapshot(workbench.management.store);
  const computers = useComputers();
  const retention = useAssistantRetention(draft.selection.computerId);
  const onCloud = computers.some((computer) => computer.computerId === draft.selection.computerId && !isLocalComputer(computer.kind));
  const slashCommands = useComposerSlashCommands();
  const computerCatalog = useAssistantComputerCatalog();
  const { catalog: extensionCatalog } =
    useComposerExtensionMentions();
  const setup =
    !!state.agent?.setupAvailable && !state.agent.mainRouterConversationId;
  const homeActive = directory.surface === "home";
  useEffect(() => {
    if (!setup || !homeActive) return;
    // Returning from the Agents page may have added a computer: reread the directory and the setup state.
    void service.draft.refresh();
    void service.refresh();
  }, [service, setup, homeActive]);
  const lastReboundSigRef = useRef("");
  useEffect(() => {
    if (!setup || !homeActive || creatingComputer) return;
    const needsComputerSync = draft.computerless && computers.length > 0;
    if (draft.selection.agentKey && !needsComputerSync) return;
    let availableSig = "";
    for (const computer of computers) {
      const byKey = managementState.agentsByComputer[computer.computerId];
      if (!byKey) continue;
      for (const [key, agent] of Object.entries(byKey)) {
        if (agent.availability.status === "available") {
          availableSig += `${computer.computerId}:${key}|`;
        }
      }
    }
    if (
      !needsComputerSync &&
      (!availableSig || availableSig === lastReboundSigRef.current)
    ) {
      return;
    }
    lastReboundSigRef.current = availableSig;
    void service.draft.refresh();
    void service.refresh();
  }, [
    creatingComputer,
    draft.computerless,
    draft.selection.agentKey,
    homeActive,
    managementState.agentsByComputer,
    computers,
    service,
    setup,
  ]);
  const threadCatalog = useMemo(
    () =>
      composerThreadCatalog(workbench, directory, state.currentRouterThreadId),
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
  const effectiveMainDraftLabels = useMemo(
    () => ({ ...labels, placeholder: labels.placeholder || assistantComposerPlaceholder(t, Boolean(computerCatalog)) }),
    [labels, t, computerCatalog],
  );
  const handleChange = useCallback(
    (text: string) => {
      if (computerSetupStage === "installing") cancelAutoContinuation();
      service.changeText(text);
    },
    [cancelAutoContinuation, computerSetupStage, service],
  );
  const composerSetup = useAssistantComposerSetup(agentInstall, !!primarySendBlock, onOpenSettings);
  const setupAction = inChatSetup ? undefined : composerSetup;
  const handleSend = useCallback(() => {
    if (chatSetup.answers) return chatSetup.send();
    if (chatSetup.running) return false;
    const hadContent = Boolean(service.draft.store.text.trim() || service.draft.store.attachments.length);
    if (agentInstall.installation !== "installed" || interceptSend(hadContent, "")) return false;
    onClearPrimarySetupGuidance?.("initial");
    if (hadContent) onClearLightTrial?.();
    void onSend();
    return Boolean(
      hadContent &&
        (service.store.pendingInitialDraft ||
          (!service.draft.store.text &&
            service.draft.store.attachments.length === 0)),
    );
  }, [
    agentInstall.installation,
    chatSetup.answers,
    chatSetup.running,
    chatSetup.send,
    interceptSend,
    onClearLightTrial,
    onClearPrimarySetupGuidance,
    onSend,
    service,
  ]);
  const handleCancel = useCallback(() => {
    if (computerSetupStage === "installing") cancelAutoContinuation();
  }, [cancelAutoContinuation, computerSetupStage]);
  const handleFiles = useCallback(
    (files: File[]) => {
      if (!files.length) {
        return;
      }
      if (computerSetupStage === "installing") cancelAutoContinuation();
      const beforeError = service.draft.store.error;
      service.draft.addFiles(files);
      const afterError = service.draft.store.error;
      if (afterError && afterError !== beforeError) {
        toast.error(afterError);
      }
    },
    [
      cancelAutoContinuation,
      computerSetupStage,
      service,
    ],
  );
  const handleRemoveAttachment = useCallback(
    (id: string) => {
      if (computerSetupStage === "installing") cancelAutoContinuation();
      service.draft.removeAttachment(id);
    },
    [cancelAutoContinuation, computerSetupStage, service],
  );
  const {
    canPreviewAttachment,
    onPreviewAttachment,
    onPreloadAttachmentPreview,
  } = useComposerImagePreview(draft.attachments, {
    resolveLocalFile: (id) => service.draft.localAttachmentFile?.(id),
  });
  const handleQuoteClick = useQuoteOriginClick();
  const draftToolbar = useMemo(
    () =>
      agentInstall.installation !== "installed" ? undefined : (
        <AssistantSetupBlocker
          placement="top-start"
          service={service}
          onOpenSettings={onOpenSettings}
        />
      ),
    [agentInstall.installation, onOpenSettings, service],
  );
  return (
    <AgentComposerDock>
      <AssistantDraftPromptBridge
        service={service}
        layout="dock"
        controlsPlacement="prompt-input"
        composerLayout="two-row"
        showPaletteTriggers
        computerCatalog={computerCatalog}
        onChange={handleChange}
        onMentionClick={handleQuoteClick}
        setupAction={setupAction}
        submitDisabledReason={chatSetup.running ? t("assistant.chatSetup.composerWaiting") : undefined}
        onSend={handleSend}
        onCancel={handleCancel}
        contentScopeKey={`assistant:${draft.selection.computerId}:${draft.selection.agentKey}`}
        voiceInput
        note={
          <NoticeGroup>
            <AssistantRetentionBanner {...retention} />
            <TimeLeftBanner />
            {onCloud && !retention.notedRefusal ? <TimeUsedUpBanner /> : null}
            {inChatSetup ? null : (
              <AssistantAgentInstallHint
                install={agentInstall}
                ready={state.phase === "ready"}
                suppressIdleGuide={!!setupAction || hasActiveLightTrial || !agentInstall.installGuideRevealed}
              />
            )}
          </NoticeGroup>
        }
        threadCatalog={threadCatalog}
        driveCatalog={driveCatalog}
        extensionCatalog={extensionCatalog}
        slashCommands={slashCommands}
        onFiles={handleFiles}
        onRemoveAttachment={handleRemoveAttachment}
        canPreviewAttachment={canPreviewAttachment}
        onPreviewAttachment={onPreviewAttachment}
        onPreloadAttachmentPreview={onPreloadAttachmentPreview}
        attachments={draft.attachments}
        disabled={
          state.phase !== "ready" ||
          computerSetupStage === "creating" ||
          !!state.command
        }
        submitting={!!state.command || creatingComputer}
        toolbarPlacement="top-start"
        toolbar={draftToolbar}
        labels={effectiveMainDraftLabels}
      />
    </AgentComposerDock>
  );
}
