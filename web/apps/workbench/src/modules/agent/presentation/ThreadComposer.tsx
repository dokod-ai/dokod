import { NoticeBanner, NoticeGroup } from "../../../shared/NoticeBanner";
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { composerBlocksForInstallation } from "./composerInstallGate";
import { toast } from "@dokod/ui-system/components/sonner";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { ReplyQuote } from "./ReplyQuote";
import { InputMentionsContext } from "./inputMentionsContext";
import { PaneVisibilityProvider, usePaneSnapshot, usePaneVisibility, useRetainedStoreFields } from "../../../shared/useVisibleSnapshot";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { RetryLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { AgentComposerDock } from "../../../shared/chat/ChatLayout";
import { AgentPromptComposer, type AgentPromptComposerProps, type PromptComposerLabels } from "../../../shared/chat/PromptEditor";
import { useComposerPlaceholder } from "../../../shared/chat/composerPlaceholder";
import { useComposerImagePreview } from "../../../shared/chat/useComposerImagePreview";
import { AgentThreadCreatorPresentationProvider } from "../../../shared/chat/ChatLayout";
import { AgentMessageMarkdown } from "../../../shared/chat/ChatMarkdown";
import { conversationMessageText, isOpenRunStopRequested, resolveRunWaitState } from "../../../shared/chat/conversation";
import type { ThreadSettingsService } from "../../threads/contract";
import { settingsFailureMessage } from "../../threads/contract";
import {
  IAgentWorkbench,
  type ThreadService,
} from "../contract";
import { composerThreadCatalog } from "../domain/composerThreadCatalog";
import { threadAcceptsInput } from "../domain/models";
import { stopDisplay } from "../domain/stop";
import { parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import {
  MESSAGE_QUOTE_MENTION_KIND,
  parseMessageQuoteMentionHref,
  type ConversationQuotePayload,
} from "../domain/messageQuoteMentions";
import { MarkdownPullRequestContext, openQuoteOrigin } from "../../../shared/chat/MarkdownPullRequestContext";
import { ThreadBackgroundTasks } from "./ThreadBackgroundTasks";
import { ReconnectingNotice, RunConfirmingStatus, RunRecoveryNotice, UnconfirmedSendNotice } from "./ThreadDeliveryNotices";
import { useRunConfirmingShown } from "./useRunConfirmingShown";
import { useComposerSlashCommands } from "./composerSlashCommands";

import { useComposerExtensionMentions } from "./composerExtensionMentions";
import { IComputers } from "../../computers/contract";
import { IAccountCredits } from "../../account-credits/contract";
import { PaywallActions } from "../../account-credits/presentation/PaywallActions";
import { noticedPlanRefusal } from "../domain/conversationInputs";
import type { LocalHandoff } from "../domain/localHandoff";
import { useLocalHandoff } from "./useLocalHandoff";
import { minutesRefuse, planRefusalStands } from "../../account-credits/domain/credits";
import { isLocalComputer } from "../../computer-directory/contract";
import { PlanRefusalBanner, TimeUsedUpBanner } from "../../account-credits/presentation/PlanRefusalBanner";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { citeToThreadComposer } from "./sidebarCite";
import { ThreadBrowserNotice } from "./ThreadBrowserNotice";
import { threadSidebarScopeKey } from "../domain/sidebarScope";
import { proxy } from "valtio/vanilla";
import {
  isSameWebsiteArtifact,
  IWebsiteAnnotations,
  IWebPreview,
  sidebarArtifact,
} from "../../web-preview/contract";
import {
  IPromptSuggestions,
  promptSuggestionKey,
  type PromptSuggestionsService,
  type PromptSuggestionsState,
} from "../../prompt-suggestions/contract";
import {
  WebsiteCommentImagesContext,
  type WebsiteCommentImageSource,
} from "./websiteCommentImagesContext";

function buildComposerLabels(t: DokodTranslateFn): PromptComposerLabels {
  return {
    input: t("agent.composer.input"),
    placeholder: t("agent.composer.placeholder"),
    attach: t("agent.composer.attach"),
    send: t("agent.composer.send"),
    sending: t("agent.composer.sending"),
    cancel: t("agent.composer.cancel"),
    cancelling: t("agent.directoryStatus.stopping"),
    removeAttachment: name => t("agent.composer.removeAttachment", { name }),
    attachmentStatus: status => ({ pending: "", uploading: "", ready: "", failed: t("agent.composer.uploadFailed") })[status] ?? status,
  };
}
type Props = { service: ThreadService; settings?: ThreadSettingsService; onSend?: (mode?: "auto" | "queue") => boolean | void; dockLeading?: ReactNode; leading?: ReactNode; voiceInput?: boolean; toolbar: ReactNode; extraNote?: ReactNode; /** The refusal `extraNote` already explains: used-up Cloud Computer time or a plan limit. */ notedRefusal?: "time" | "limit"; /** The computer and Agent the next message runs on when it is not the Thread's: Router conversations follow the effective Router profile (`null` when explicitly cleared). */ nextExecutionTarget?: { readonly computerId: string; readonly agentKey: string } | null; /** The task on screen next to the main conversation. */ visibleTaskThreadId?: string | null; controlsPlacement?: "footer" | "prompt-input"; composerLayout?: AgentPromptComposerProps["composerLayout"]; showPaletteTriggers?: boolean; toolbarPlacement?: "end" | "top-start";
  /** False keeps the send action while a Run runs, for surfaces like the Assistant conversation that never offer stop. */
  cancellable?: boolean;
  /** Optional caller-side read-only disable (e.g. an archived UI topic tab). */
  setupAction?: AgentPromptComposerProps["setupAction"];
  computerCatalog?: AgentPromptComposerProps["computerCatalog"];
  isControlCommand?: (input: {
    text: string;
    hasAttachments: boolean;
    hasReplyTo: boolean;
    hasWebsiteComments: boolean;
  }) => boolean;
  disabled?: boolean;
  disabledReason?: string;
  /** Incrementing revision from the caller to focus the composer input. */
  focusRevision?: number;
  /** A dialog taking or returning focus must not replay a past focus request on remount. */
  ignoreInitialFocusRevision?: boolean;
  /** True while a Router message may be written before its Agent is installed. */
  allowInstallDraft?: boolean;
  /** Optional direct action to open Assistant settings when a Router target is missing or uninstalled. */
  onOpenAssistantSettings?: () => void;
  /** Optional scene-aware placeholder text supplied by the caller. */
  placeholder?: string;
  /** Called whenever the composer input gains or loses focus. */
  onFocusedChange?: (focused: boolean) => void;
  /** Optional placeholder override. */
  placeholderOverride?: string;
  /** Optional send button label/tooltip override. */
  sendLabelOverride?: string;
  /** Optional jump handler when clicking an inline message-quote chip inside the composer. */
  onJumpToQuote?: (payload: ConversationQuotePayload) => void;
};

/** One composer owns ordinary Thread input, queue, steer, cancellation and retries. */
export const ThreadComposer = memo(function ThreadComposer({
  draftMatterId = "",
  blocked = false,
  ...props
}: Props & {
  /** Takes no input, but still follows its draft. */
  readonly blocked?: boolean;
  /** The Matter whose draft this composer edits. While the Thread holds another draft, it stands still. */
  readonly draftMatterId?: string;
}) {
  const { service } = props;
  const paneVisible = usePaneVisibility();
  const heldDraft = useRetainedStoreFields(
    service.store,
    DRAFT_MATTER_FIELDS,
    paneVisible,
    () => service.store.draftMatterId ?? "",
  );
  const paused = heldDraft !== draftMatterId;
  // Its first content must not come from the other draft.
  const started = useRef(!paused);
  if (!paused) started.current = true;
  return (
    <AgentComposerDock inert={paused || blocked}>
      {started.current ? (
        <PaneVisibilityProvider visible={paneVisible && !paused}>
          <ThreadComposerContent {...props} draftMatterId={draftMatterId} paused={paused} />
        </PaneVisibilityProvider>
      ) : null}
    </AgentComposerDock>
  );
});

const DRAFT_MATTER_FIELDS = ["draftMatterId"] as const;

function ThreadComposerContent({ draftMatterId, paused, service, settings, computerCatalog, setupAction, isControlCommand, onSend, onFocusedChange, dockLeading, leading, voiceInput, toolbar, extraNote, notedRefusal, nextExecutionTarget, visibleTaskThreadId = null, controlsPlacement = "footer", composerLayout, showPaletteTriggers, toolbarPlacement, cancellable = true, disabled = false, disabledReason: disabledReasonOverride, focusRevision = 0, ignoreInitialFocusRevision = false, allowInstallDraft = false, onOpenAssistantSettings, placeholder, placeholderOverride, sendLabelOverride, onJumpToQuote }: Props & { draftMatterId: string; paused: boolean }) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store);
  const requestedFocus = state.composerFocusRevision + focusRevision;
  const initialFocus = useRef(ignoreInitialFocusRevision ? requestedFocus : 0);
  // Focus requests made while another draft was open were for that draft's composer.
  const wasPaused = useRef(paused);
  if (wasPaused.current && !paused) initialFocus.current = requestedFocus;
  wasPaused.current = paused;
  const pullRequestBridge = useContext(MarkdownPullRequestContext);
  const handleComposerMentionClick = useCallback(
    (href: string) => {
      const embedded = parseMessageQuoteMentionHref(href);
      const mention = embedded ? null : parseRichTextMentionHref(href);
      const payload =
        embedded?.payload ??
        (mention?.providerId.trim().toLowerCase() === MESSAGE_QUOTE_MENTION_KIND
          ? service.store.draftMessageQuotes?.[mention.entityId]
          : undefined);
      if (payload?.origin) {
        openQuoteOrigin(payload.origin.url, pullRequestBridge, {
          title: payload.origin.title,
          locate: {
            text: payload.text,
            ...(payload.origin.location ? { location: payload.origin.location } : {}),
          },
        });
        return;
      }
      if (!payload?.messageId) return;
      if (onJumpToQuote) {
        onJumpToQuote(payload);
        return;
      }
      if (service.store.messages.some((item) => item.id === payload.messageId)) {
        service.revealMessage(payload.messageId, undefined, payload);
      } else {
        void service.locateMessage(payload.messageId, [], undefined, payload);
      }
    },
    [onJumpToQuote, pullRequestBridge, service],
  );
  const taskPlaceholderPool = useMemo(
    () => [
      t("agent.composer.placeholders.task1"),
      t("agent.composer.placeholders.task2"),
      t("agent.composer.placeholders.task3"),
    ],
    [t],
  );
  const hasDraft = useCallback(
    () => Boolean(service.store.text.trim()),
    [service],
  );
  const taskPlaceholder = useComposerPlaceholder({
    pool: taskPlaceholderPool,
    scopeKey: state.thread.id,
    hasDraft,
  });
  const effectivePlaceholder =
    placeholderOverride ||
    (placeholder !== undefined
      ? placeholder
      : state.thread.origin !== "router"
        ? taskPlaceholder.placeholder
        : undefined);
  const composerLabels = useMemo(() => {
    const base = buildComposerLabels(t);
    if (effectivePlaceholder === undefined && !sendLabelOverride) return base;
    return {
      ...base,
      ...(effectivePlaceholder !== undefined
        ? { placeholder: effectivePlaceholder }
        : {}),
      ...(sendLabelOverride ? { send: sendLabelOverride } : {}),
    };
  }, [effectivePlaceholder, sendLabelOverride, t]);
  const lastToastedComposerErrorRef = useRef<{ message: string; revision: number }>({
    message: "",
    revision: 0,
  });
  useEffect(() => {
    const revision = state.commandErrorRevision ?? 0;
    const changed =
      state.commandError !== lastToastedComposerErrorRef.current.message ||
      (revision > 0 && revision !== lastToastedComposerErrorRef.current.revision);
    if (state.commandError && changed) {
      toast.error(state.commandError);
    }
    lastToastedComposerErrorRef.current = { message: state.commandError, revision };
  }, [state.commandError, state.commandErrorRevision]);
  const annotations = useService(IWebsiteAnnotations);
  const sidebar = useService(ICompanionSidebar);
  const websites = useService(IWebPreview);
  const promptSuggestions = useService(IPromptSuggestions) as PromptSuggestionsService | undefined;
  const annotationState = usePaneSnapshot(annotations.store);
  const sidebarState = usePaneSnapshot(sidebar.store);
  const commands = usePaneSnapshot(service.composer.store);
  const { catalog: extensionCatalog } = useComposerExtensionMentions();
  const account = useService(IAgentWorkbench);
  const computers = useService(IComputers);
  const directory = usePaneSnapshot(account.store);
  const management = usePaneSnapshot(account.management.store);
  const computerDirectory = usePaneSnapshot(account.computers.store.directory);
  const { machineMinutes } = usePaneSnapshot(useService(IAccountCredits).store);
  const targetComputerId =
    nextExecutionTarget === undefined
      ? state.thread.agentComputerId
      : (nextExecutionTarget?.computerId ?? "");
  const targetAgentKey =
    nextExecutionTarget === undefined
      ? state.thread.agentKey
      : (nextExecutionTarget?.agentKey ?? "");
  const managedSnapshot =
    targetComputerId && targetAgentKey
      ? management.agentsByComputer[targetComputerId]?.[targetAgentKey]
      : undefined;
  const managed = targetComputerId
    ? account.management.agents(targetComputerId).find(agent => agent.ref.agentKey === targetAgentKey)
    : undefined;
  const slashCommands = useComposerSlashCommands(
    state.thread.origin !== "router" && managedSnapshot?.management.state === "installed"
      ? {
          selectionKey: commands.commandsSelectionKey,
          commands: commands.commands,
          known: commands.commandsKnown,
          loading: commands.commandsLoading,
          error: commands.commandsError,
          onOpen: () => void service.composer.openCommands(),
          onRefresh: () => void service.composer.refreshCommands(),
        }
      : undefined,
  );
  const notInstalled =
    !managedSnapshot ||
    managedSnapshot.management.state === "not_installed" ||
    (managedSnapshot.availability.status === "unavailable" &&
      managedSnapshot.availability.reason === "not_installed");
  const isRouter = state.thread.origin === "router";
  const agentName = managed?.label || targetAgentKey || state.thread.agentKey || "Agent";
  // A closed Thread keeps the composer: sending reopens it on the server.
  const acceptsInput = threadAcceptsInput(state.thread.status);
  // While an install draft is staged, keep the composer open even if the
  // directory snapshot is missing or stale.
  const blocksForInstallation = composerBlocksForInstallation({
    notInstalled,
    hasSnapshot: !!managedSnapshot,
    directoryPhase: management.directory.phase,
    allowInstallDraft: isRouter && allowInstallDraft,
  });
  // The list was never read, which says nothing about how the Agent is set up.
  const directoryUnread = !managedSnapshot && management.directory.phase === "error";
  // A Task Thread runs only on its own computers; once a synced directory lacks
  // either one, the Thread can never run again. Router conversations move
  // computers through Router migration instead.
  const computerDeleted =
    state.thread.readOnlyReason === "computer_deleted" ||
    (!isRouter &&
      computerDirectory.synced &&
      [state.thread.agentComputerId, state.thread.workspaceComputerId].some(
        (id) => !!id && !computerDirectory.computers.some((computer) => computer.computerId === id),
      ));
  const source = managedSnapshot?.sourceSummary.find(item => item.modelSourceId === state.thread.modelSourceId);
  const taskNeedsSetup = !isRouter && management.directory.phase === "ready" && (
    notInstalled || managedSnapshot.availability.status === "unavailable" ||
    !state.thread.model || !source ||
    (source.kind === "official_subscription" && managedSnapshot.management.account === "signed_out")
  );
  const setup = taskNeedsSetup ? {
    label: t(notInstalled ? "common.chat.composer.connectAgent" : "common.chat.composer.configureAgent"),
    open: () => {
      computers.select(state.thread.agentComputerId);
      computers.showTab("agents");
      account.management.focus({ computerId: state.thread.agentComputerId, agentKey: state.thread.agentKey });
      account.navigate("computers");
    },
  } : setupAction;
  const composerDisabled =
    disabled ||
    state.switchingExecution ||
    !!state.thread.readOnlyReason ||
    computerDeleted ||
    !acceptsInput ||
    (blocksForInstallation && !setup);
  const disabledReason = disabled
    ? disabledReasonOverride
    : computerDeleted
      ? t("common.requestErrors.computerDeleted")
      : state.thread.readOnlyReason
        ? t("agent.composer.disabledReason.readOnly")
      : !acceptsInput
        ? t("agent.composer.disabledReason.notOpen", { status: state.thread.status })
        : blocksForInstallation && !setup
          ? !managedSnapshot
            ? management.directory.phase === "loading"
              ? t("agent.composer.disabledReason.loadingComputers")
              : directoryUnread
                ? t("agent.composer.disabledReason.computersLoadFailed")
                : isRouter
                  ? t("agent.composer.disabledReason.routerTargetMissing", { agent: agentName })
                  : t("agent.composer.disabledReason.threadTargetMissing", { agent: agentName })
            : isRouter
              ? t("agent.composer.disabledReason.routerAgentNotInstalled", { agent: agentName })
              : t("agent.composer.disabledReason.agentNotInstalled", { agent: agentName })
          : undefined;
  const hasActiveRun = cancellable && state.hasActiveRun;
  const runWaitState = resolveRunWaitState(state.runs, state.thread, computerDirectory.computers);
  const confirmingShown = useRunConfirmingShown(service.store, runWaitState, state.runs);
  const stop = stopDisplay({
    outcome: state.stopOutcome,
    stopRequested: isOpenRunStopRequested(state.runs),
    waitState: runWaitState,
  });
  const isStoppingRun =
    stop.stopping ||
    state.thread.currentRunState === "cancel_requested" ||
    directory.stoppingThreadIds.includes(state.thread.id);
  const commentDisabled = !!state.thread.readOnlyReason || computerDeleted || !acceptsInput;
  const staleWebsiteComments = state.websiteComments.filter(item => item.validity === "stale");
  const commentBlock = staleWebsiteComments[0];
  const commentError = (error = "") => t(error) || t("agent.composer.websiteComments.staleFallback");
  const submitDisabledReason = commentBlock ? commentError(commentBlock.error) : "";
  const draftWebsiteImageSources = useMemo(() => {
    const map = new Map<string, WebsiteCommentImageSource>();
    for (const [index, comment] of state.websiteComments.entries()) {
      if (comment.content.type === "image" && comment.previewUrl) {
        const number = comment.number ?? index + 1;
        map.set(`website-comment-${number}.png`, { kind: "url", url: comment.previewUrl });
      }
    }
    return map;
  }, [state.websiteComments]);
  const lookupThreadCreator = useCallback(
    (userId: string) =>
      userId === account.account.id
        ? {
            status: "ready" as const,
            userId: account.account.id,
            memberPresent: true,
            online: true,
            avatarUrl: account.account.avatarUrl || null,
            avatarTransform: false,
            displayName: account.account.displayName || t("agent.conversation.currentUserFallback"),
          }
        : null,
    [account, t],
  );

  const threadCatalog = useMemo(
    () => composerThreadCatalog(account, directory, state.thread.id),
    [account, directory.error, directory.loading, state.thread.id],
  );
  const driveCatalog = useMemo(
    () => ({
      loading: directory.driveItemsLoading,
      error: directory.driveItemsError,
      onOpen: () => void account.refreshDriveItems(""),
      onSearch: (query: string) => void account.refreshDriveItems(query),
      onRefresh: () => void account.refreshDriveItems(),
    }),
    [account, directory.driveItemsError, directory.driveItemsLoading],
  );

  const seenTextRef = useRef("");
  const handleTextChange = useCallback(
    (value: string, meta?: { readonly programmatic?: boolean }) => {
      service.changeText(value, !meta?.programmatic, { matterId: draftMatterId, seenText: seenTextRef.current });
      seenTextRef.current = value;
    },
    [draftMatterId, service],
  );
  const handleFocusedChange = useCallback(
    (focused: boolean) => {
      taskPlaceholder.onFocusedChange(focused);
      onFocusedChange?.(focused);
    },
    [onFocusedChange, taskPlaceholder.onFocusedChange],
  );
  const ownsDraft = useCallback(
    () => (service.store.draftMatterId ?? "") === draftMatterId,
    [draftMatterId, service],
  );
  const handleSend = useCallback((options: { readonly draftContinues: boolean }) => {
    // A send held back by an input method can arrive after another draft was opened.
    if (service.store.switchingExecution || !ownsDraft()) return false;
    const sentText = service.store.text.trim();
    const hadContent =
      Boolean(sentText) ||
      service.store.attachments.length > 0 ||
      service.store.websiteComments.length > 0;
    const parentResult = onSend ? onSend("auto") : undefined;
    if (!onSend) {
      void service.send("auto");
    }
    if (parentResult !== false && options.draftContinues) service.keepLastInputIfRejected();
    const cleared =
      parentResult !== false &&
      hadContent &&
      service.store.text === "" &&
      service.store.attachments.length === 0 &&
      service.store.websiteComments.length === 0;
    if (cleared && placeholder === undefined && state.thread.origin !== "router") {
      taskPlaceholder.notifySent();
    }
    return cleared;
  }, [onSend, ownsDraft, placeholder, service, state.thread.origin, taskPlaceholder.notifySent]);
  const nextComputer = targetComputerId
    ? computerDirectory.computers.find(computer => computer.computerId === targetComputerId)
    : undefined;
  // The main conversation already goes on with the Mac: a refusal of the Cloud Computer it leaves no longer stops it.
  const leftCloud = isRouter && !!nextComputer && isLocalComputer(nextComputer.kind);
  const planRefusal = leftCloud ? "" : noticedPlanRefusal(state);
  const typedRefusal = !leftCloud && !planRefusal && !!state.computerQuotaExhausted;
  // A send would be refused although none was tried yet: the time is used up and the Agent is on a Cloud Computer.
  const usedUp =
    !planRefusal && !typedRefusal && !state.thread.readOnlyReason && !computerDeleted &&
    !!machineMinutes && minutesRefuse(machineMinutes) &&
    !!nextComputer && !isLocalComputer(nextComputer.kind);
  const mac = useLocalHandoff(state.thread);
  const [movingLocal, setMovingLocal] = useState(false);
  /** Goes on from the Mac: a refused message, waiting in the queue or back in the composer, is sent again. */
  const resumeOnMac = () => {
    const refused = !!noticedPlanRefusal(service.store);
    service.clearPlanRefusal();
    if (!refused) return;
    if (service.store.queuedInputs.some(input => input.planRefusal)) void service.retrySend();
    else if (service.store.text.trim()) handleSend({ draftContinues: false });
  };
  const moveTaskToMac = async (target: LocalHandoff & { kind: "switch" }) => {
    if (!settings) return;
    setMovingLocal(true);
    try {
      const { computerId, agentKey, name } = target;
      const moved = await settings.moveExecution({ agentComputerId: computerId, workspaceComputerId: computerId, agentKey });
      if (!moved.ok) return void toast.error(settingsFailureMessage(moved.failure));
      toast.success(t("common.chat.recovery.localSwitched", { computer: name }));
      resumeOnMac();
    } finally {
      setMovingLocal(false);
    }
  };
  const localOffer = ((): ComponentProps<typeof PaywallActions>["local"] => {
    const { handoff } = mac;
    // Another computer does not have a Task's files, so without the Mac that does there is nothing to switch to.
    if (!isRouter && (!handoff || !settings)) return null;
    if (handoff?.kind !== "switch") return handoff ? { label: t("common.chat.recovery.localSetUp", { computer: handoff.name }), run: () => mac.open() } : undefined;
    return {
      label: planRefusal ? t("common.chat.recovery.localSend", { computer: handoff.name }) : t("common.chat.recovery.local"),
      busy: movingLocal,
      run: () => {
        if (!isRouter) return void moveTaskToMac(handoff);
        mac.open(saved => {
          const computer = account.computers.store.directory.computers.find(item => item.computerId === saved.computerId);
          if (computer && isLocalComputer(computer.kind)) resumeOnMac();
        });
      },
    };
  })();
  const getRecentSentMessages = useCallback(() => {
    const result: string[] = [];
    const messages = service.store.messages;
    for (let i = messages.length - 1; i >= 0 && result.length < 20; i -= 1) {
      const m = messages[i];
      if (!m || m.role !== "user" || m.bodyTruncated) continue;
      const text = conversationMessageText(m)?.trim();
      if (!text) continue;
      if (result[result.length - 1] !== text) {
        result.push(text);
      }
    }
    return result;
  }, [service]);
  const handleCancel = useCallback(() => void service.cancel(), [service]);
  const handleFiles = useCallback((files: File[]) => {
    if (ownsDraft()) service.addFiles(files);
  }, [ownsDraft, service]);
  const handleRemoveAttachment = useCallback(
    (id: string) => void service.removeAttachment(id),
    [service],
  );
  const attachmentRecovery = useMemo(() => ({
    reupload: (id: string) => service.reuploadAttachment(id),
    replace: (id: string, file: File) => service.replaceAttachment(id, file),
  }), [service]);
  const { canPreviewAttachment, onPreviewAttachment, onPreloadAttachmentPreview } =
    useComposerImagePreview(state.attachments, {
      resolveLocalFile: (id) => service.localAttachmentFile?.(id),
      attachmentResolver: service.historicalAttachments,
    });

  return (
      <AgentThreadCreatorPresentationProvider lookup={lookupThreadCreator}>
      <WebsiteCommentImagesContext.Provider value={draftWebsiteImageSources.size ? draftWebsiteImageSources : null}>
        <ThreadPromptTextBridge
          service={service}
          seenTextRef={seenTextRef}
          promptSuggestions={promptSuggestions}
          agentSupportsPromptSuggestions={managedSnapshot?.management.promptSuggestions === true}
          setupAction={setup}
          isControlCommand={isControlCommand}
          contentScopeKey={state.thread.id}
          note={<NoticeGroup key={state.thread.id}>
            {extraNote}
            <ThreadBrowserNotice
              threadId={state.thread.id}
              isRouter={isRouter}
              visibleTaskThreadId={visibleTaskThreadId}
              sentRevision={state.acceptedInputRevision}
            />
            {computerDeleted ? (
              <NoticeBanner className="chat-recovery" required tone="warning" role="status">
                <span className="chat-recovery__text">{t("common.requestErrors.computerDeleted")}</span>
              </NoticeBanner>
            ) : null}
            {!computerDeleted && !setup && blocksForInstallation && management.directory.phase !== "loading" && disabledReason ? (
              <NoticeBanner className="chat-recovery" required tone="warning" role="alert">
                <span className="chat-recovery__text">{disabledReason}</span>
                <div className="chat-recovery__actions">
                  {directoryUnread ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={management.directory.refreshing}
                      aria-busy={management.directory.refreshing}
                      onClick={() => void account.management.refresh()}
                    >
                      {t("common.actions.reload")}
                    </Button>
                  ) : isRouter && onOpenAssistantSettings ? (
                    <Button type="button" variant="outline" size="xs" onClick={onOpenAssistantSettings}>
                      {t("agent.composerFix.configureAssistant")}
                    </Button>
                  ) : (
                    <Button type="button" variant="outline" size="xs" onClick={() => account.navigate("computers")}>
                      {t("agent.navigation.openPage", { page: t("agent.navigation.labels.unifiedAgentComputers") })}
                    </Button>
                  )}
                </div>
              </NoticeBanner>
            ) : null}
            {!isRouter ? <ThreadBackgroundTasks service={service} /> : null}
            {settings && !state.thread.readOnlyReason && !computerDeleted ? <ThreadSettingsErrorNote settings={settings} /> : null}
            {planRefusal ? (
              <ComposerQuotaBanner key={planRefusal} refusal={planRefusal} noted={planRefusal === notedRefusal} onRecovered={() => service.clearPlanRefusal()} local={localOffer} />
            ) : typedRefusal ? (
              <ComposerQuotaBanner key="typed" refusal="time" noted={notedRefusal === "time"} onRecovered={() => service.clearPlanRefusal()} local={localOffer} />
            ) : usedUp && !notedRefusal ? (
              <TimeUsedUpBanner local={localOffer} />
            ) : null}
            {stop.retryable ? (
              <NoticeBanner className="chat-recovery" required
                tone="neutral"
              >
                <span role="status" className="chat-recovery__text">
                  {t("agent.composer.recovery.stopUnknown")}
                </span>
                <div className="chat-recovery__actions">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={!!state.thread.readOnlyReason || !!state.command}
                    onClick={() => void service.retryStop()}
                  >
                    <RetryLinedIcon size={12} aria-hidden />
                    <span>{t("agent.composer.recovery.retryStop")}</span>
                  </Button>
                </div>
              </NoticeBanner>
            ) : null}
            {confirmingShown ? <RunConfirmingStatus /> : null}
            {runWaitState === "waiting_reconnect" ? (
              <RunRecoveryNotice stopWaitsForComputer={stop.waitsForComputer} service={service} />
            ) : null}
            {!isRouter && directory.realtimeReconnecting ? <ReconnectingNotice service={service} /> : null}
            {state.sendUnconfirmed ? <UnconfirmedSendNotice service={service} /> : null}
          </NoticeGroup>}
          disabledReason={disabledReason || undefined}
          replyPreview={state.replyTo ? <ReplyQuote quote={state.replyTo} onClear={() => service.clearReply()} /> : undefined}
          focusRevision={requestedFocus === initialFocus.current ? 0 : requestedFocus}
          takePendingInsert={!paused && state.composerInsert ? () => service.takeComposerInsert() : undefined}
          onMentionClick={handleComposerMentionClick}
          onCancelReply={state.replyTo ? () => service.clearReply() : undefined}
          hasAdditionalContent={state.websiteComments.length > 0}
          draftReferenceCount={state.websiteComments.length}
          submitDisabledReason={submitDisabledReason}
          draftReferences={staleWebsiteComments.length ? (
            <div className="flex max-h-40 min-w-0 flex-col gap-1.5 overflow-y-auto px-2 py-1.5" aria-label={t("agent.composer.websiteComments.listAria")}>
              {staleWebsiteComments.map((comment) => <div key={comment.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-1)] px-2.5 py-1.5 type-meta">
                <AgentMessageMarkdown content={comment.anchor} inline />
                <span className="min-w-0 flex-1 text-[var(--state-danger)]">{commentError(comment.error)}</span>
                <div className="flex shrink-0 items-center gap-2">
                  <button type="button" disabled={commentDisabled} onClick={() => {
                    const isHome = state.thread.origin === "router";
                    const scopeKey = threadSidebarScopeKey(state.thread.id, isHome ? "home" : "thread");
                    const annotationContext = { kind: isHome ? "assistant" : "thread", threadId: state.thread.id } as const;
                    const { artifact } = comment;
                    if (!artifact) {
                      websites.open(comment.navigationUrl, scopeKey, { annotationContext });
                    } else if (artifact.kind === "attachment") {
                      websites.openAttachment({
                        scopeKey,
                        attachmentId: artifact.id,
                        name: artifact.name,
                        mimeType: artifact.mimeType,
                        resolver: service.historicalAttachments,
                        onCite: (target) => void citeToThreadComposer(service, target),
                        annotationContext,
                      });
                    } else {
                      websites.openDriveItem({
                        scopeKey,
                        itemId: artifact.id,
                        name: artifact.name,
                        mimeType: artifact.mimeType,
                        annotationContext,
                      });
                    }
                  }}>{t("agent.composer.websiteComments.openWebsite")}</button>
                  <button type="button" disabled={commentDisabled || annotationState.phase !== "ready" || !isSameWebsiteArtifact(comment.artifact, sidebarArtifact(sidebarState.content)) || !sidebarState.open || sidebarState.scopeKey !== threadSidebarScopeKey(state.thread.id, state.thread.origin === "router" ? "home" : "thread")} onClick={() => annotations.reselect(comment.id, state.thread.id)}>{t("agent.composer.websiteComments.reselect")}</button>
                  <button type="button" disabled={commentDisabled} onClick={() => service.removeWebsiteComment(comment.id)}>{t("agent.composer.websiteComments.deleteComment")}</button>
                </div>
              </div>)}
            </div>
          ) : null}
          actionPlacement="footer"
          layout="dock"
          threadCatalog={threadCatalog}
          driveCatalog={driveCatalog}
          extensionCatalog={extensionCatalog}
          slashCommands={slashCommands}
          dockLeading={dockLeading}
          leading={leading}
          voiceInput={voiceInput}
          toolbar={toolbar}
          controlsPlacement={controlsPlacement}
          composerLayout={composerLayout}
          showPaletteTriggers={showPaletteTriggers}
          computerCatalog={computerCatalog}
          toolbarPlacement={toolbarPlacement}
          onChange={handleTextChange}
          onFocusedChange={handleFocusedChange}
          onSend={handleSend}
          getRecentSentMessages={getRecentSentMessages}
          onCancel={handleCancel}
          onFiles={handleFiles}
          onRemoveAttachment={handleRemoveAttachment}
          attachmentRecovery={attachmentRecovery}
          canPreviewAttachment={canPreviewAttachment}
          onPreviewAttachment={onPreviewAttachment}
          onPreloadAttachmentPreview={onPreloadAttachmentPreview}
          attachments={state.attachments}
          disabled={composerDisabled}
          canCancel={
            hasActiveRun &&
            (!state.thread.readOnlyReason || state.thread.readOnlyReason === "guest_conversation") &&
            !state.command &&
            !state.stopOutcome &&
            !isStoppingRun
          }
          cancelling={
            hasActiveRun &&
            (!state.thread.readOnlyReason || state.thread.readOnlyReason === "guest_conversation") &&
            isStoppingRun
          }
          labels={composerLabels}
        />
      </WebsiteCommentImagesContext.Provider>
      </AgentThreadCreatorPresentationProvider>
  );
}

const PROMPT_SUGGESTION_MAX_AGE_MS = 10 * 60 * 1000;
const EMPTY_PROMPT_SUGGESTIONS_STATE: PromptSuggestionsState = proxy({
  loaded: false,
  enabled: true,
  saving: false,
  error: "",
  entries: {},
});

export function latestCompletedPromptSuggestionRunId(
  state: ReturnType<typeof usePaneSnapshot<ThreadService["store"]>>,
  agentSupportsPromptSuggestions: boolean,
  composerDisabled: boolean,
): string | null {
  if (
    composerDisabled ||
    !agentSupportsPromptSuggestions ||
    (state.thread.origin !== "router" && state.thread.origin !== "task") ||
    state.thread.status !== "open" ||
    state.thread.readOnlyReason ||
    state.hasActiveRun ||
    state.queuedInputs.length > 0 ||
    state.pendingInputs.length > 0 ||
    state.interactions.some((interaction) => interaction.status === "pending") ||
    state.attachments.length > 0 ||
    state.replyTo ||
    state.websiteComments.length > 0 ||
    (state.thread.backgroundTasks?.length ?? 0) > 0
  ) {
    return null;
  }
  const latest = state.runs[state.runs.length - 1]?.run;
  if (!latest || latest.state !== "completed" || !latest.id) return null;
  const createdMs = Date.parse(latest.createdAt);
  if (!Number.isFinite(createdMs)) return null;
  const elapsedMs = Math.max(0, Number(latest.totalElapsedMs ?? 0) || 0);
  if (Date.now() - (createdMs + elapsedMs) > PROMPT_SUGGESTION_MAX_AGE_MS) return null;
  return latest.id;
}

function isTouchPrimaryInput(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}

function ThreadPromptTextBridge({
  service,
  seenTextRef,
  promptSuggestions,
  agentSupportsPromptSuggestions,
  isControlCommand,
  ...props
}: Omit<AgentPromptComposerProps, "value"> &
  Pick<Props, "service" | "isControlCommand"> & {
    promptSuggestions?: PromptSuggestionsService;
    agentSupportsPromptSuggestions: boolean;
    /** The text of the draft as this composer last saw it. */
    seenTextRef: RefObject<string>;
  }) {
  const state = usePaneSnapshot(service.store);
  const { text, draftMessageQuotes } = state;
  if (usePaneVisibility()) seenTextRef.current = text;
  const hasSuggestionsService =
    typeof promptSuggestions?.requestForRun === "function" &&
    typeof promptSuggestions?.dismiss === "function" &&
    Boolean(promptSuggestions.store && "entries" in promptSuggestions.store);
  const suggestionsState = usePaneSnapshot(
    hasSuggestionsService ? promptSuggestions!.store : EMPTY_PROMPT_SUGGESTIONS_STATE,
  );
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === "undefined" || !document.hidden,
  );
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  const threadId = state.thread.id;
  const latestRunId = state.runs[state.runs.length - 1]?.run.id ?? null;
  const eligibleRunId = latestCompletedPromptSuggestionRunId(
    state,
    agentSupportsPromptSuggestions,
    Boolean(props.disabled),
  );
  const entryKey = threadId && eligibleRunId ? promptSuggestionKey(threadId, eligibleRunId) : null;
  const entry = entryKey ? suggestionsState?.entries?.[entryKey] : undefined;

  // Dismiss permanently whenever the user enters draft content or attaches files/replies.
  useEffect(() => {
    if (!hasSuggestionsService || !threadId || !latestRunId) return;
    if (
      text.length > 0 ||
      state.attachments.length > 0 ||
      Boolean(state.replyTo) ||
      state.websiteComments.length > 0
    ) {
      promptSuggestions!.dismiss(threadId, latestRunId);
    }
  }, [
    hasSuggestionsService,
    promptSuggestions,
    threadId,
    latestRunId,
    text.length,
    state.attachments.length,
    state.replyTo,
    state.websiteComments.length,
  ]);

  useEffect(() => {
    if (
      !hasSuggestionsService ||
      !pageVisible ||
      !threadId ||
      !eligibleRunId ||
      text.length > 0 ||
      isTouchPrimaryInput()
    ) {
      return;
    }
    promptSuggestions!.requestForRun(threadId, eligibleRunId);
  }, [
    hasSuggestionsService,
    promptSuggestions,
    pageVisible,
    threadId,
    eligibleRunId,
    text.length,
    suggestionsState?.loaded,
    suggestionsState?.enabled,
  ]);

  const activePromptSuggestion =
    hasSuggestionsService &&
    suggestionsState?.loaded &&
    suggestionsState?.enabled &&
    eligibleRunId &&
    text.length === 0 &&
    !isTouchPrimaryInput() &&
    entry?.status === "resolved" &&
    entry.text
      ? entry.text
      : undefined;

  const handleDismissOrAcceptSuggestion = useCallback(() => {
    if (!hasSuggestionsService || !threadId || !eligibleRunId) return;
    promptSuggestions!.dismiss(threadId, eligibleRunId);
  }, [hasSuggestionsService, promptSuggestions, threadId, eligibleRunId]);

  const draftMentions = useMemo(() => {
    const entries = Object.entries(draftMessageQuotes ?? {});
    if (entries.length === 0) return null;
    const map = new Map<string, string>();
    for (const [id, payload] of entries) {
      map.set(`${MESSAGE_QUOTE_MENTION_KIND}/${id}`, JSON.stringify(payload));
    }
    return map;
  }, [draftMessageQuotes]);
  const control = props.setupAction && isControlCommand?.({
    text,
    hasAttachments: props.attachments.length > 0,
    hasReplyTo: !!props.replyPreview,
    hasWebsiteComments: !!props.hasAdditionalContent,
  });
  const editor = (
    <AgentPromptComposer
      {...props}
      setupAction={control ? undefined : props.setupAction}
      value={text}
      promptSuggestion={activePromptSuggestion}
      onAcceptPromptSuggestion={handleDismissOrAcceptSuggestion}
      onDismissPromptSuggestion={handleDismissOrAcceptSuggestion}
    />
  );
  return draftMentions ? (
    <InputMentionsContext.Provider value={draftMentions}>{editor}</InputMentionsContext.Provider>
  ) : editor;
}

function ThreadSettingsErrorNote({ settings }: { settings: ThreadSettingsService }) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(settings.store);
  const error = state.error ?? state.catalogError;
  if (!error) return null;
  return (
    <NoticeBanner className="chat-recovery" required tone="danger" icon={null}>
      <WorkbenchError
        layout="compact"
        className="flex-[1_1_180px]"
        message={settingsFailureMessage(error)}
        retryLabel={t("agent.workbench.retry")}
        onRetry={() => void settings.retryComposer()}
      />
    </NoticeBanner>
  );
}

/**
 * Shown when a send was refused for used-up Cloud Computer time or a plan limit (`refusal`), or when typing could not
 * warm a Cloud Computer because the time is used up (`typed`). It re-reads the account, and once that has been seen
 * refusing and then no longer does (minutes or credits back, another plan) it goes and calls `onRecovered`. It watches
 * without showing itself while another notice already explains the refusal (`noted`).
 */
function ComposerQuotaBanner({ refusal, noted, onRecovered, local }: { refusal: "time" | "limit"; noted: boolean; onRecovered: () => void; local?: ComponentProps<typeof PaywallActions>["local"] }) {
  const credits = useService(IAccountCredits);
  const { machineMinutes: minutes } = usePaneSnapshot(credits.store);
  const planAtRefusal = useRef(minutes?.plan);
  const [seenStanding, setSeenStanding] = useState(false);
  useEffect(() => { void credits.refresh(); }, [credits]);
  const stands = planRefusalStands(refusal, minutes, planAtRefusal.current);
  useEffect(() => {
    if (stands) setSeenStanding(true);
    else if (seenStanding) onRecovered();
  }, [stands, seenStanding]);
  // A message still in the queue keeps its refusal until the server continues it.
  if (noted || (seenStanding && !stands)) return null;
  return <PlanRefusalBanner refusal={refusal} local={local} />;
}
