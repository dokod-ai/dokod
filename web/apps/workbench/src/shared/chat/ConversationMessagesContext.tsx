import {
  createContext,
  useContext,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Button } from "@dokod/ui-system/components/button";
import { RetryLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { ConfirmRetry } from "../ConfirmRetry";
import { accountPlanStore } from "../planUpgrade";
import { usePaneSnapshot } from "../useVisibleSnapshot";
import { runFailureNotice } from "./failure";
import { runFailureTone } from "./failureKeys";
import type { ChatReplyCollapseControl } from "./ChatMarkdown";
import {
  isExplicitWorkspaceFilePath,
  isWorkspaceFileLink,
  parseUnresolvedWorkspaceFileLink,
} from "./markdownPlugins";
import type { RevealMessageOptions } from "./transcriptNavigation";
import { readChatDockRect, type UnreadLiveScrollState } from "./useUnreadAssistantReplyShimmer";
import {
  computeEffectiveViewportRect,
  computeRevealScrollDeltaInViewport,
  type RevealAlignmentOptions,
  type UnreadAssistantDigest,
} from "./unreadAssistantReplyState";
import {
  copyableMessageText,
  type DokodTranscriptMessage,
  type Transcript,
  type TranscriptRun,
} from "./conversation";
import type { ChatAvatarActivity } from "./ToolResult";
import { formatLocaleDateTime, useDokodI18n, type DokodLocale, type DokodTranslateFn } from "../../i18n";
import { WorkbenchError } from "../WorkbenchError";
import type { InlineHtmlSend } from "./markdown/context";

export interface ExecutionBoundaryChange {
  readonly previousRun: TranscriptRun;
  readonly nextRun: TranscriptRun;
  readonly agentChanged: boolean;
  readonly modelChanged: boolean;
  readonly computerChanged: boolean;
  readonly workspaceChanged: boolean;
  /** The backup runs the message of `previousRun` again. */
  readonly resumedOnBackup?: boolean;
}
/** Server runs the message of a Run that used up its quota again under this input ID. */
export function backupReplayInputId(runId: string): string {
  return `usage-backup-${runId}`;
}
type LinkAction =
  | { type: "open-url"; url: string }
  | { type: "open-custom-mention"; kind: string; href: string }
  | { type: "open-agent-thread"; scopeId: string; agentThreadId: string }
  | { type: "open-workspace-file"; path: string };
export type Person = {
  name: string;
  userId?: string;
  avatarUrl?: string | null;
  avatarTransform?: boolean;
  memberPresent?: boolean;
  online?: boolean;
  model?: string | null;
  modelQuota?: ReactNode;
  agentKey?: string | null;
  agentArtworkKey?: string | null;
  agentLabel?: string | null;
  agentSectionLabel?: string;
  agentSectionLabelAsTitle?: boolean;
  hideAgentSectionTitle?: boolean;
  computerLabel?: string | null;
  computerLocation?: "cloud" | "local";
  computerOnline?: boolean;
  computerInAgentSection?: boolean;
  hideComputerDetail?: boolean;
  workspaceLabel?: string | null;
  workspaceLocation?: "cloud" | "local";
  workspaceSpec?: string;
  workspaceStatus?: { text: string; positive: boolean };
  workspaceInAgentSection?: boolean;
  profileTitle?: string;
  statusHidden?: boolean;
  profileAction?: { label: string; onSelect(): void };
  [field: string]: unknown;
};
export type Attachment = {
  id: string;
  anchorRunId: string | null;
  content: ReactNode;
  /** A transient status can coexist with starters before the first message. */
  preserveEmpty?: boolean;
  placement?: "before-reply" | "in-reply";
  occurredAt?: number;
  /** Persisted Thread item ordinal in the currently loaded window, when backed by one; 0 is before every message. */
  anchorOrdinal?: number;
  missingAnchorBehavior?: "hide" | "trailing";
};
export type QuickReplyChoiceSource = {
  readonly messageId: string;
  readonly runId?: string;
  readonly bodyText: string;
  readonly rawText?: string;
};
/** Reaches what is drawn between or after the messages: published replies, cards and open questions. */
export interface AttachmentNavigation {
  has(id: string): boolean;
  /** Resolves to the landed element, or null when the reader or a newer jump took over. */
  reveal(
    id: string,
    signal: AbortSignal,
    locate?: (row: HTMLElement) => HTMLElement | Range | null,
    options?: Pick<RevealMessageOptions, "behavior" | "align" | "topOffset" | "bottomClearance" | "skipHighlight">,
  ): Promise<HTMLElement | null>;
}

export interface ConversationScrollRestoreHandle {
  restorePosition(target: {
    readonly scrollTop: number;
    readonly anchorMessageId?: string;
    readonly anchorOffset?: number;
  }): {
    readonly anchorAligned: boolean;
    readonly hasAnchorInRows: boolean;
    readonly needsRenderPass: boolean;
  };
  alignMountedAnchor(anchorMessageId: string, anchorOffset: number): boolean;
  /** Returns true when earlier loaded rows exist above the currently mounted window. */
  hasEarlierRows(): boolean;
  /** Returns true when newer loaded rows exist below the currently mounted window. */
  hasLaterRows(): boolean;
  /** Stops any active post-landing reveal pin/glide stabilization. */
  clearRevealPin?(): void;
  /** Synchronously remounts the live tail window if currently viewing an earlier slice. */
  snapToLiveTail(): boolean;
  getLatestUserMessageElement(): HTMLElement | null;
  /** Refreshes the detached reading anchor after restore stabilization finishes. */
  refreshScrollAnchor?(): void;
  /** Advances loaded unread replies after a verified user-initiated downward scroll. */
  onUserDownwardScroll?(event: { readonly reachedLiveBottom: boolean }): void;
  acknowledgeLoadedUnreads?(): void;
  markAllRepliesRead?(through?: number): void;
}
export type ConversationMessagesProps = {
  conversation: Transcript;
  projectPreview?: (message: DokodTranscriptMessage) => DokodTranscriptMessage;
  isLoading: boolean;
  loadingLabel: string;
  empty: ReactNode;
  labels: {
    toolCallsLabel: (count: number) => string;
    thinkingLabel: string;
    processing: string;
    /** The `processing` text that says a Run's status is being confirmed; the row showing it is marked. */
    confirmingStatus?: string;
    reasoningProcessing?: string;
  };
  participantPresentation?: {
    enabled: boolean;
    status: string;
    user?: Person;
    agent?: Person;
  };
  resolveAgentParticipant?: (
    key: string,
    runId?: string | null,
  ) => Person | undefined;
  hideSettledRunDuration?: boolean;
  hideSettledRunWork?: boolean;
  avatarPerAssistantBubble?: boolean;
  showAssistantAgentIcon?: boolean;
  /** The conversation is the personal assistant's, so live statuses use its voice; an Agent's otherwise. */
  assistantVoice?: boolean;
  timeSeparators?: boolean;
  replyGroupById?: ReadonlyMap<string, string>;
  redundantAttachmentByReplyId?: ReadonlyMap<string, string>;
  renderExecutionBoundary?: (change: ExecutionBoundaryChange) => ReactNode;
  /** Names the computer a Workspace-move notice or a run's failure points at; unknown ids show no name. */
  resolveWorkspaceName?: (computerId: string) => string | undefined;
  /** Name of the computer a run's Agent is on. */
  resolveAgentComputerName?: (run: Pick<TranscriptRun, "agentComputerId">) => string | undefined;
  renderRunAttribution?: (run: TranscriptRun) => ReactNode;
  minimalTimeline?: boolean;
  followEndMode?: "following" | "detached";
  loadMessageBody?: (id: string, version: string) => Promise<string | null>;
  /** Runs whose steps are not all in `conversation`, by Run ID. Unfolding one asks `onLoadRunSteps` for them. */
  omittedSteps?: Readonly<Record<string, "unloaded" | "loading" | "failed">>;
  onLoadRunSteps?: (runId: string) => void;
  renderMessageAction?: (
    m: DokodTranscriptMessage,
    final: boolean,
  ) => ReactNode;
  canReplyToMessage?: (
    m: DokodTranscriptMessage,
    final: boolean,
  ) => boolean;
  onReplyToMessage?: (m: DokodTranscriptMessage) => void;
  savedInboxMessageIds?: Readonly<Record<string, string>>;
  savingInboxMessageIds?: ReadonlySet<string>;
  canSaveToInbox?: (m: DokodTranscriptMessage, final: boolean) => boolean;
  onSaveToInbox?: (m: DokodTranscriptMessage) => void;
  routerBackup?: "unknown" | "configured" | "none";
  /** Inputs the server still holds in the queue, without the blocked ones. */
  queuedInputIds?: readonly string[];
  /** Names the Agent and model a Run uses. */
  resolveRunTargetName?: (run: TranscriptRun) => string;
  renderRunFailureActions?: (run: TranscriptRun) => ReactNode;
  onOpenAgentThread?: (threadId: string) => void;
  onRetryStoppedRun?: (run: TranscriptRun, text: string) => void;
  retryStoppedRunDisabled?: boolean;
  renderUserMessage?: (
    m: DokodTranscriptMessage,
    footer?: ReactNode,
  ) => ReactNode;
  userMessageSeatsFooter?: boolean;
  renderUserMessageAfter?: (m: DokodTranscriptMessage) => ReactNode;
  renderReferenceRow?: (
    m: DokodTranscriptMessage,
    rowAttrs: ReferenceRowAttributes,
  ) => ReactNode;
  renderReferenceMessage?: (m: DokodTranscriptMessage) => ReactNode;
  referenceMessageSignature?: (m: DokodTranscriptMessage) => string;
  renderAssistantHeader?: (
    m: DokodTranscriptMessage,
    avatarActivity?: ChatAvatarActivity,
  ) => ReactNode;
  renderAssistantFooter?: (
    m: DokodTranscriptMessage,
    avatarActivity?: ChatAvatarActivity,
  ) => ReactNode;
  /** Per-message chrome signature (header/footer presence or header content) for fine-grained assistant row updates. */
  assistantChromeKeyByMessageId?: ReadonlyMap<string, string>;
  resolveAssistantCollapse?: (
    m: DokodTranscriptMessage,
    meta: { final: boolean; isLatest: boolean },
  ) => ChatReplyCollapseControl | undefined;
  /** Replies that are voice call minutes if their text opens like some; see `voiceMinutes.ts`. */
  voiceMinutesCandidateIds?: ReadonlySet<string>;
  onUserCollapseToggleStart?: () => void;
  onProgrammaticScroll?: () => void;
  convergeFollowingScroll?: (latestUserRowEl?: HTMLElement | null) => boolean;
  onLinkAction?: (a: LinkAction) => void;
  runAttachments?: readonly Attachment[];
  attachmentNavigationRef?: Ref<AttachmentNavigation>;
  scrollRestoreRef?: Ref<ConversationScrollRestoreHandle>;
  runActivities?: Readonly<Record<string, ChatAvatarActivity>>;
  messageActivities?: Readonly<Record<string, ChatAvatarActivity>>;
  pendingTransitionStatus?: {
    readonly kind: "task-summary" | "task-review";
    readonly label: string;
    readonly tooltip?: string;
    readonly count?: number;
  } | null;
  suppressEmptyProcessingIndicator?: boolean;
  /** Runs whose inputs were all finished by `assistant_reply_skip`; no reply follows. */
  toolSettledRunIds?: readonly string[];
  onSelectChoice?: (choice: string, source?: QuickReplyChoiceSource, page?: InlineHtmlSend) => boolean | void;
  onEditChoice?: (choice: string, source?: QuickReplyChoiceSource) => boolean | void;
  choicesDisabled?: boolean;
  readonlyChoicesByMessageId?: ReadonlyMap<string, readonly string[]>;
  choicesAnimateEnter?: boolean;
  suppressChoiceEnterMessageIds?: ReadonlySet<string>;
  hasPendingUserInput?: boolean;
  dismissedChoiceMessageIds?: ReadonlySet<string>;
  pendingChoiceMessageIds?: ReadonlySet<string>;
  pendingChoiceBadgeLabel?: string;
  /** True once canonical snapshot loading has settled (`phase === "ready"`). */
  liveReady?: boolean;
  /** True once an authoritative, caught-up server baseline has settled for live tail entrance (excludes disk cache and keep-alive catch-up). */
  tailEnterBaselineReady?: boolean;
  /** Monotonic server baseline revision (`liveSyncRevision`) so fast reconnect/resume catch-ups remain silent even when `liveReady` flips within one render batch. */
  tailEnterBaselineRevision?: number;
  /** True once an authoritative server snapshot has populated the thread (excludes stale disk cache). */
  unreadBaselineReady?: boolean;
  hasMoreHistory?: boolean;
  rawMessages?: readonly DokodTranscriptMessage[];
  silentUnreadRunIds?: readonly string[];
  focusedMatterByInputId?: Readonly<Record<string, string>>;
  readAboveOnly?: boolean;
  /** In a dialog: rows beyond the first screen are added in small steps, after its opening motion. */
  fillGradually?: boolean;
  /** With `fillGradually`: the first frame draws only the last few rows. Read once, on mount. */
  fewRowsFirst?: boolean;
  /** True only when the live tail bottom is inside the viewport (false when top-anchored or scrolled up). */
  isAtLiveBottom?: boolean;
  isChasingLiveBottom?: boolean;
  getLiveScrollState?: () => UnreadLiveScrollState;
  onUnreadDigestChange?: (
    digest: UnreadAssistantDigest,
    threadId: string,
    baselineReady: boolean,
  ) => void;
  unreadDividerMessageId?: string | null;
  unreadDividerLabel?: string;
  unreadDividerDismissing?: boolean;
  /** The reply `unreadRecap` is drawn above; the divider above it holds `unreadRecapToggle`. */
  unreadRecapMessageId?: string | null;
  unreadRecapToggle?: ReactNode;
  /** Null while it is folded. */
  unreadRecap?: ReactNode;
  historyFocused?: boolean;
  enteringMessageIds?: ReadonlySet<string>;
  footer?: ReactNode;
};
export function userMessageIdentity(m: DokodTranscriptMessage): string {
  return m.role === "user" && m.input?.inputId
    ? `client-submit:user:${m.input.inputId}`
    : m.id;
}
export const COLLAPSED_REPLY_SELECTOR =
  '.chat-markdown-collapsible[data-collapsed="true"], .chat-markdown-collapsible[data-reply-collapsed="true"]';
export function isReplyStillCollapsed(el: HTMLElement): boolean {
  return el.querySelector(COLLAPSED_REPLY_SELECTOR) !== null;
}
export function isRevealTargetConnected(
  target: HTMLElement | Range | null,
): target is HTMLElement | Range {
  if (!target) return false;
  if (target instanceof HTMLElement) return target.isConnected;
  return Boolean(
    target.startContainer?.isConnected && target.endContainer?.isConnected,
  );
}
export function computeRevealScrollDelta(
  viewport: HTMLElement,
  target: HTMLElement | Range,
  alignment?: RevealAlignmentOptions,
): number {
  const targetRect = target.getBoundingClientRect();
  const effectiveViewportRect = computeEffectiveViewportRect(
    viewport.getBoundingClientRect(),
    readChatDockRect(viewport),
  );
  return computeRevealScrollDeltaInViewport(
    effectiveViewportRect,
    targetRect,
    alignment,
  );
}
export function dispatchLink(href: string, handle: ConversationMessagesProps["onLinkAction"]) {
  if (!handle) {
    if (/^https?:\/\//i.test(href))
      window.open(href, "_blank", "noopener,noreferrer");
    return;
  }
  if (href.startsWith("mention://")) {
    const url = URL.parse(href);
    if (!url) return;
    if (url.hostname === "agent-session") {
      let agentThreadId: string;
      try {
        agentThreadId = decodeURIComponent(url.pathname.slice(1));
      } catch {
        return;
      }
      handle({
        type: "open-agent-thread",
        scopeId: url.searchParams.get("scopeId") || "",
        agentThreadId,
      });
    } else handle({ type: "open-custom-mention", kind: url.hostname, href });
  } else if (isWorkspaceFileLink(href)) {
    const link = parseUnresolvedWorkspaceFileLink(href, "");
    if (link) handle({ type: "open-workspace-file", path: link.path });
  } else if (isExplicitWorkspaceFilePath(href)) {
    handle({ type: "open-workspace-file", path: href });
  } else handle({ type: "open-url", url: href });
}
const NATIVE_CONTEXT_MENU_TARGET_SELECTOR = [
  "a[href]",
  "img",
  "video",
  "audio",
  "canvas",
  "iframe",
  "input",
  "textarea",
  "select",
  "[contenteditable='']",
  "[contenteditable='true']",
  "[contenteditable='plaintext-only']",
  "pre",
  ".chat-code",
  "button",
  "[role='button']",
  "[role='link']",
  ".chat-media-card",
  ".chat-html-card",
  ".chat-web-preview-card",
  ".dokod-inline-card",
  ".dokod-deliverable-card",
  ".chat-inline-choices",
  ".dokod-origin-header",
  "[data-agent-annotation-exclude='true']",
].join(", ");

export function shouldPassThroughNativeContextMenu(
  event: ReactMouseEvent<HTMLElement>,
): boolean {
  if (event.defaultPrevented) return true;
  const selected = window.getSelection()?.toString().trim() ?? "";
  if (selected.length > 0) return true;
  const rawTarget = event.target;
  const element =
    rawTarget instanceof Element
      ? rawTarget
      : rawTarget instanceof Node
        ? rawTarget.parentElement
        : null;
  if (!element) return false;
  if (element instanceof HTMLElement && element.isContentEditable) return true;
  if (element.closest(NATIVE_CONTEXT_MENU_TARGET_SELECTOR)) return true;
  return false;
}

export interface AssistantBubbleContextMenuState {
  readonly messageId: string;
  readonly x: number;
  readonly y: number;
  readonly canReply: boolean;
  readonly canCopy: boolean;
  readonly canSaveToInbox?: boolean;
  readonly isSavedToInbox?: boolean;
  readonly onReply?: () => void;
  readonly onCopy?: () => void;
  readonly onSaveToInbox?: () => void;
}

export interface ReferenceRowAttributes {
  readonly className: string;
  readonly "data-message-id": string;
  readonly "data-message-role": string;
  readonly "data-chat-message": string;
  readonly "data-agent-transcript-row": string;
  readonly "data-reference-kind"?: string;
  readonly "data-reference-id"?: string;
}

export interface ConversationMessagesConfig {
  readonly threadId: string;
  readonly agentKey: string;
  readonly thinkingLabel: string;
  readonly participantPresentation: ConversationMessagesProps["participantPresentation"];
  readonly resolveAgentParticipant: ConversationMessagesProps["resolveAgentParticipant"];
  readonly resolveWorkspaceName: ConversationMessagesProps["resolveWorkspaceName"];
  readonly resolveAgentComputerName: ConversationMessagesProps["resolveAgentComputerName"];
  readonly avatarPerAssistantBubble: boolean;
  readonly showAssistantAgentIcon: boolean;
  readonly minimalTimeline: boolean;
  readonly hasLoadMessageBody: boolean;
  readonly loadMessageBody: (id: string, version: string) => Promise<string | null>;
  readonly renderMessageAction: ConversationMessagesProps["renderMessageAction"];
  readonly canReplyToMessage: ConversationMessagesProps["canReplyToMessage"];
  readonly onReplyToMessage: ConversationMessagesProps["onReplyToMessage"];
  readonly canSaveToInbox: ConversationMessagesProps["canSaveToInbox"];
  readonly onSaveToInbox: ConversationMessagesProps["onSaveToInbox"];
  readonly openAssistantContextMenu: (menu: AssistantBubbleContextMenuState) => void;
  readonly onOpenAgentThread?: (threadId: string) => void;
  readonly onRetryStoppedRun: (run: TranscriptRun, text: string) => void;
  readonly renderUserMessage: ConversationMessagesProps["renderUserMessage"];
  readonly userMessageSeatsFooter: boolean;
  readonly renderUserMessageAfter: ConversationMessagesProps["renderUserMessageAfter"];
  readonly renderReferenceRow: ConversationMessagesProps["renderReferenceRow"];
  readonly renderReferenceMessage: ConversationMessagesProps["renderReferenceMessage"];
  readonly renderAssistantHeader: ConversationMessagesProps["renderAssistantHeader"];
  readonly renderAssistantFooter: ConversationMessagesProps["renderAssistantFooter"];
  readonly toggleAssistantCollapse: (
    m: DokodTranscriptMessage,
    meta: { final: boolean; isLatest: boolean },
  ) => void;
  readonly onLinkClick: (href: string) => void;
  readonly hasOnSelectChoice: boolean;
  readonly onSelectChoice: (choice: string, source?: QuickReplyChoiceSource, page?: InlineHtmlSend) => boolean | void;
  readonly hasOnEditChoice: boolean;
  readonly onEditChoice: (choice: string, source?: QuickReplyChoiceSource) => boolean | void;
  readonly pendingChoiceBadgeLabel?: string;
  readonly isLiveArrival: (messageId: string) => boolean;
  readonly consumeLiveArrival: (messageId: string) => void;
}

export const ConversationMessagesConfigContext = createContext<ConversationMessagesConfig | null>(null);
/** False where a conversation cannot move to the owner's local computer, so failure copy does not name it. */
export const LocalComputerRemedyContext = createContext(true);
export const ReferenceRowContext = createContext<ReferenceRowAttributes | null>(null);
export function useReferenceRowAttributes(): ReferenceRowAttributes | null {
  return useContext(ReferenceRowContext);
}
export const AssistantContextMenuIdContext = createContext<string | null>(null);
export const RunFooterContext = createContext<{
  readonly renderRunFailureActions?: ConversationMessagesProps["renderRunFailureActions"];
  readonly routerBackup?: ConversationMessagesProps["routerBackup"];
  readonly switchedRunIds: ReadonlySet<string>;
  /** Failed Runs whose message waits to start on the backup, with the backup's name once its Run is known. */
  readonly switchingRunTargets: ReadonlyMap<string, string>;
  readonly retryableStoppedRun: {
    readonly runId: string;
    readonly text: string;
  } | null;
  readonly retryStoppedRunDisabled: boolean;
}>({
  switchedRunIds: new Set(),
  switchingRunTargets: new Map(),
  retryableStoppedRun: null,
  retryStoppedRunDisabled: false,
});

export function isStoppedRunWithoutError(run: TranscriptRun): boolean {
  if (run.state === "canceled") return true;
  return run.state === "interrupted" && !run.errorClass && !run.errorMessage;
}
const resendableFailureClasses = new Set([
  "FAILURE_CLASS_COMPUTER_QUOTA",
  "FAILURE_CLASS_PLAN_LIMIT",
  "FAILURE_CLASS_PREPARATION_FAILED",
  "FAILURE_CLASS_AGENT_START_FAILED",
  "FAILURE_CLASS_AGENT_START_TIMEOUT",
]);
export function isResendableFailedRun(run: TranscriptRun): boolean {
  return (run.state === "failed" || run.state === "interrupted") && resendableFailureClasses.has(run.errorClass ?? "");
}
export function retryableRunText(
  run: TranscriptRun,
  messages: readonly DokodTranscriptMessage[],
): string | null {
  const opening = messages.find(
    (m) =>
      m.threadId === run.threadId &&
      !m.child &&
      m.runId === run.id &&
      m.role === "user",
  );
  if (!opening?.input) return null;
  const { input } = opening;
  if (
    input.guestSender ||
    input.inputOrigin ||
    input.inputChannels?.length ||
    (opening.bodyTruncated && !opening.bodyHydrated) ||
    input.replyTo ||
    input.messageQuotes?.length ||
    input.websiteComments?.length ||
    input.content?.some(
      (block) =>
        block.type !== "text" ||
        (block.inputKind && block.inputKind !== "message") ||
        block.attachmentId,
    )
  ) {
    return null;
  }
  const text = input.text?.trim() ? input.text : copyableMessageText(opening);
  return text?.trim() ? text : null;
}
export function hasVisibleRunFooter(run: TranscriptRun): boolean {
  const failed = run.state === "failed" || run.state === "interrupted";
  if (failed && Boolean(run.errorClass || run.errorMessage)) return true;
  return isStoppedRunWithoutError(run);
}
/** When the used-up limit behind a failure resets, shown after the failure's copy. */
export function failureResetsAt(unixMs: number, translate: DokodTranslateFn, locale: DokodLocale): string {
  return translate("common.chat.messages.errorResetsAt", {
    time: formatLocaleDateTime(unixMs, { dateStyle: "medium", timeStyle: "short" }, locale),
  });
}
export function RunFooter({
  run,
  suppressStoppedLabel = false,
}: {
  run: TranscriptRun;
  suppressStoppedLabel?: boolean;
}) {
  const { t, locale } = useDokodI18n();
  const {
    resolveAgentComputerName,
    resolveWorkspaceName,
    onRetryStoppedRun,
  } = useContext(ConversationMessagesConfigContext)!;
  const {
    routerBackup,
    renderRunFailureActions,
    switchedRunIds,
    switchingRunTargets,
    retryableStoppedRun,
    retryStoppedRunDisabled,
  } = useContext(RunFooterContext);
  const accountPlan = usePaneSnapshot(accountPlanStore);
  const localRemedy = useContext(LocalComputerRemedyContext);
  const failed = run.state === "failed" || run.state === "interrupted";
  const usageLimit = run.errorClass === "FAILURE_CLASS_USAGE_LIMIT";
  const usageExhausted = usageLimit || run.errorClass === "FAILURE_CLASS_BALANCE_INSUFFICIENT";
  const showError = failed && Boolean(run.errorClass || run.errorMessage) && !(usageExhausted && switchedRunIds.has(run.id));
  const switchingTarget = showError && usageExhausted ? switchingRunTargets.get(run.id) : undefined;
  const isStopped = isStoppedRunWithoutError(run);
  const retryText =
    (isStopped || isResendableFailedRun(run)) && retryableStoppedRun?.runId === run.id
      ? retryableStoppedRun.text
      : null;
  const showStoppedRow = isStopped && (!suppressStoppedLabel || retryText !== null);
  const errorTone = runFailureTone(run.errorClass);
  let errorText = "";
  if (showError) {
    errorText = usageLimit && routerBackup === "none"
      ? t("common.chat.failures.usageLimitNoBackup")
      : runFailureNotice(run.errorClass ?? "FAILURE_CLASS_UNKNOWN", t, { ...accountPlan, noLocal: !localRemedy }, resolveAgentComputerName?.(run), {
          agent: run.agentComputerId ? resolveWorkspaceName?.(run.agentComputerId) : undefined,
          workspace: run.workspaceComputerId && run.workspaceComputerId !== run.agentComputerId
            ? resolveWorkspaceName?.(run.workspaceComputerId)
            : undefined,
        });
    if (Number(run.errorResetsAtUnixMs) > 0) {
      errorText += ` ${failureResetsAt(Number(run.errorResetsAtUnixMs), t, locale)}`;
    }
  }
  const errorActions = showError && (
    <>
      {renderRunFailureActions?.(run)}
      {!isStopped && retryText !== null && (
        <ConfirmRetry
          disabled={retryStoppedRunDisabled}
          onRetry={() => onRetryStoppedRun(run, retryText)}
          trigger={
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="max-w-full h-auto min-h-7 whitespace-normal"
              disabled={retryStoppedRunDisabled}
            >
              <RetryLinedIcon size={12} aria-hidden />
              <span>{t("common.actions.retry")}</span>
            </Button>
          }
        />
      )}
    </>
  );
  if (switchingTarget !== undefined) {
    return (
      <div className="chat-run-error" data-tone="warning">
        <span role="status" className="min-w-0 flex-[1_1_20rem]">
          {switchingTarget
            ? t("common.chat.failures.usageLimitSwitching", { target: switchingTarget })
            : t("common.chat.failures.usageLimitSwitchingBackup")}
        </span>
        <div className="chat-run-error__actions" />
      </div>
    );
  }
  return (
    <>
      {showError && (
        <div className="chat-run-error" data-tone={errorTone}>
          {errorTone === "danger" ? (
            <WorkbenchError scene="chat" message={errorText}>
              <div className="chat-run-error__actions">{errorActions}</div>
            </WorkbenchError>
          ) : (
            <>
              <span role="alert" className="min-w-0 flex-[1_1_20rem]">{errorText}</span>
              <div className="chat-run-error__actions">{errorActions}</div>
            </>
          )}
        </div>
      )}
      {showStoppedRow && (
        <div className="chat-run-stopped" role="status">
          {!suppressStoppedLabel && (
            <span className="chat-run-stopped__label">
              <svg
                className="chat-run-stopped__icon"
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <circle
                  cx="8"
                  cy="8"
                  r="6.25"
                  stroke="currentColor"
                  strokeWidth="1.35"
                />
                <rect
                  x="5.75"
                  y="5.75"
                  width="4.5"
                  height="4.5"
                  rx="0.85"
                  fill="currentColor"
                />
              </svg>
              <span>{t("common.chat.messages.stoppedDefault")}</span>
            </span>
          )}
          {retryText !== null && (
            <ConfirmRetry
              disabled={retryStoppedRunDisabled}
              onRetry={() => onRetryStoppedRun(run, retryText)}
              trigger={
                <button type="button" className="chat-run-stopped__retry" disabled={retryStoppedRunDisabled}>
                  <RetryLinedIcon size={12} aria-hidden />
                  <span>{t("common.actions.retry")}</span>
                </button>
              }
            />
          )}
        </div>
      )}
    </>
  );
}

export function useChatAssistantContextMenu(): {
  readonly openAssistantContextMenu: (menu: AssistantBubbleContextMenuState) => void;
  readonly contextMenuMessageId: string | null;
} | null {
  const config = useContext(ConversationMessagesConfigContext);
  const contextMenuMessageId = useContext(AssistantContextMenuIdContext);
  if (!config) return null;
  return {
    openAssistantContextMenu: config.openAssistantContextMenu,
    contextMenuMessageId,
  };
}

export function escapeCssAttrValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\\n\r\f]/g, (ch) =>
    ch === '"' || ch === "\\" ? `\\${ch}` : `\\${ch.codePointAt(0)!.toString(16)} `,
  );
}

export const TIME_SEPARATOR_GAP_MS = 30 * 60 * 1000;
const relativeTimeFormatCache = new Map<DokodLocale, Intl.RelativeTimeFormat>();

function getRelativeTimeFormat(locale: DokodLocale): Intl.RelativeTimeFormat {
  let formatter = relativeTimeFormatCache.get(locale);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    relativeTimeFormatCache.set(locale, formatter);
  }
  return formatter;
}

export function messageUnixMs(m: DokodTranscriptMessage): number {
  return Number(
    m.occurredAtUnixMs || m.createdAtUnixMs || m.clientSubmittedAtUnixMs || 0,
  );
}

export function messageFooterUnixMs(
  m: DokodTranscriptMessage,
  user: boolean,
  streaming: boolean,
): number {
  if (user) {
    return messageUnixMs(m);
  }
  if (streaming) return 0;
  const updated = Number(m.updatedAtUnixMs || 0);
  if (Number.isFinite(updated) && updated > 0) return updated;
  return messageUnixMs(m);
}

export function formatChatTimeSeparator(unixMs: number, locale: DokodLocale): string {
  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setDate(startOfYesterday.getDate() - 1);
  const time = formatLocaleDateTime(
    unixMs,
    { hour: "2-digit", minute: "2-digit" },
    locale,
  );
  if (unixMs >= startOfToday.getTime()) return time;
  if (unixMs >= startOfYesterday.getTime()) {
    const yesterday = getRelativeTimeFormat(locale).format(-1, "day");
    return `${yesterday} ${time}`;
  }
  const sameYear = new Date(unixMs).getFullYear() === now.getFullYear();
  return formatLocaleDateTime(
    unixMs,
    sameYear
      ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
      : {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        },
    locale,
  );
}

export function parseRunStartMs(
  run?: TranscriptRun,
  fallbackMessage?: DokodTranscriptMessage,
): number {
  if (run?.createdAt) {
    const raw = run.createdAt.trim();
    if (/^\d+$/.test(raw)) {
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  if (fallbackMessage) {
    const ms = messageUnixMs(fallbackMessage);
    if (ms > 0) return ms;
  }
  return 0;
}

export function composeConversationFooter({
  hidden,
  leading,
  trailing,
}: {
  readonly hidden?: boolean;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
}): ReactNode {
  if (hidden || (!leading && !trailing)) {
    return null;
  }
  return (
    <>
      {leading}
      {trailing}
    </>
  );
}
