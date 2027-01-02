import type { AssistantDraftSelection, Assistant, RouterReply, GuestConversation, GuestConversationSettings, GuestParticipant } from "../contract";
import type { ThreadSettingsService } from "../../threads/contract";
import type { ConversationReadPort, ThreadService } from "../../agent/contract";
import type { AssistantInputReply, AssistantPendingItems, AssistantRouterProfileState, ChannelConnectionPermissions, ConversationReadOptions, ConversationReference, ConversationSnapshot, CreateRouterInput, InputBlock, InputMentions, MatterAttribution, MatterAttributionScope, MessageContextOptions, QueuedInput, RouterConversation, RouterConversationContext, RouterConversationPage, RouterSummary, SaveAssistantRouterProfileInput, StopRouterConversationResult, TaskOriginalPrompt, TelegramBotSettings } from "@dokod/sdk";
import type { AgentHandoff, RouterRunTaskLink } from "../../handoffs/contract";

export interface AssistantHomePayload {
  readonly assistant: Assistant;
  readonly routerConversation: RouterConversation | null;
  /** Opening page of the Router conversation's current Thread. */
  readonly conversation: ConversationSnapshot | null;
  readonly handoffs: AgentHandoff[];
  readonly runLinks: RouterRunTaskLink[];
  /** The handoff read failed on its own: `handoffs` and `runLinks` are unknown, not empty. */
  readonly handoffsUnavailable?: boolean;
  readonly replies: RouterReply[];
  readonly toolSettledRunIds?: readonly string[];
  readonly suppressedNativeReplyRunIds?: readonly string[];
  readonly dispatchReceiptRunIds?: readonly string[];
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
  readonly matters?: readonly import("@dokod/sdk").MatterRef[];
  readonly inputMattersByInputId?: Readonly<Record<string, readonly string[]>>;
  readonly runMattersByRunId?: Readonly<Record<string, readonly string[]>>;
  readonly taskMatterByThreadId?: Readonly<Record<string, string>>;
  readonly guestConversations: GuestConversation[];
  readonly missingReferences?: readonly ConversationReference[];
}
export interface AssistantApiPort {
  activeRouter(routerConversationId: string, signal: AbortSignal): Promise<RouterSummary>;
  listActiveRouters(after: string, limit: number, signal: AbortSignal): Promise<{ routers: RouterSummary[]; nextAfter: string }>;
  taskHandoff(threadId: string, signal: AbortSignal): Promise<AgentHandoff | undefined>;
  routerDialogue?(routerConversationId: string, signal: AbortSignal, cursor?: string): Promise<ConversationSnapshot>;
  taskDialogue(threadId: string, cursor: string | undefined, signal: AbortSignal): Promise<ConversationSnapshot>;
  originalPrompts(threadId: string, inputIds: readonly string[], signal: AbortSignal): Promise<Record<string, TaskOriginalPrompt>>;
  guestSettings(connectionId: string, signal: AbortSignal): Promise<GuestConversationSettings>;
  saveGuestSettings(connectionId: string, value: GuestConversationSettings, signal: AbortSignal): Promise<GuestConversationSettings>;
  guestParticipants(threadId: string, signal: AbortSignal): Promise<{ participants?: GuestParticipant[] }>;
  get(signal: AbortSignal): Promise<Assistant>;
  pendingItems?(signal: AbortSignal): Promise<AssistantPendingItems>;
  home?(
    signal: AbortSignal,
    routerConversationId?: string,
    options?: { readonly pageSize?: number; readonly maxBodyBytes?: number },
  ): Promise<AssistantHomePayload>;
  initialize(selection: AssistantDraftSelection | null, signal: AbortSignal): Promise<Assistant>;
  uploadFile?(file: File, signal: AbortSignal): Promise<string>;
  replies(routerConversationId: string, after: string, signal: AbortSignal, runIds?: readonly string[]): Promise<{ replies: RouterReply[]; toolSettledRunIds?: readonly string[]; suppressedNativeReplyRunIds?: readonly string[]; dispatchReceiptRunIds?: readonly string[]; nextCursor: string }>;
  /** Reads one page of a Router conversation with its hydrated references and Run work. */
  routerConversation?(
    routerConversationId: string,
    historyCursor: string | undefined,
    signal: AbortSignal,
    options?: boolean | ConversationReadOptions,
  ): Promise<RouterConversationPage>;
  /** Reads a context window around a message in a Router conversation with hydrated references and Run work. */
  routerMessageContext?(
    routerConversationId: string,
    messageId: string,
    signal: AbortSignal,
    options?: boolean | MessageContextOptions,
  ): Promise<RouterConversationPage>;
  /** Batch-hydrates explicit Router timeline references and Run-scoped work. */
  routerConversationContext?(
    routerConversationId: string,
    scope: {
      readonly references?: readonly ConversationReference[];
      readonly runIds?: readonly string[];
      readonly inputIds?: readonly string[];
    },
    signal: AbortSignal,
  ): Promise<RouterConversationContext>;
  /** Resolves Matter attribution for loaded inputs, Runs, and Tasks without waking sandboxes. */
  matterAttribution?(scope: MatterAttributionScope, signal: AbortSignal): Promise<MatterAttribution>;
  /** Explicitly dismisses a pending owner_decision question without waking sandboxes. */
  dismissQuestion?(routerConversationId: string, replyId: string, signal: AbortSignal): Promise<RouterReply>;
  /** Answers a pending question with one of its options, or with typed text when there is no option ID, whichever Router conversation asked it. */
  answerQuestion(routerConversationId: string, replyId: string, answer: { readonly id?: string; readonly label: string }, inputId: string, signal: AbortSignal): Promise<AssistantInputReply>;
  /** Closes a side conversation; the server refuses the main. */
  archive(routerConversationId: string, signal: AbortSignal): Promise<void>;
  /** Resets the main conversation, the explicit counterpart of IM `/clear`; the server refuses a side. */
  resetMain(routerConversationId: string, signal: AbortSignal): Promise<Assistant>;
  /** Stops the Router conversation's active Run and its unbound-topic Worker Runs, matching IM `/stop`. */
  stopRouter(routerConversationId: string, signal: AbortSignal): Promise<StopRouterConversationResult>;
  /** Renames the Router through its current Thread, whose title the Router shows. */
  rename(threadId: string, title: string, signal: AbortSignal): Promise<void>;
  routerProfile(signal: AbortSignal): Promise<AssistantRouterProfileState>;
  saveRouterProfile(input: SaveAssistantRouterProfileInput, signal: AbortSignal): Promise<AssistantRouterProfileState>;
  sendRecovery(routerId: string, failedRunId: string, inputId: string, text: string, signal: AbortSignal): Promise<AssistantInputReply>;
  queuedInput(inputId: string, signal: AbortSignal): Promise<QueuedInput>;
  createAndSend(profile: CreateRouterInput, inputId: string, content: readonly InputBlock[], signal: AbortSignal, mentions?: InputMentions): Promise<AssistantInputReply>;
  unbind(connectionId: string, signal: AbortSignal): Promise<void>;
  channelPermissions?(connectionId: string, signal: AbortSignal, options?: { readonly refresh?: boolean }): Promise<ChannelConnectionPermissions>;
  updateTelegramSettings?(connectionId: string, settings: TelegramBotSettings, signal: AbortSignal): Promise<ChannelConnectionPermissions>;
  repairTelegramWebhook?(
    connectionId: string,
    signal: AbortSignal,
    options?: { readonly takeOver?: boolean },
  ): Promise<unknown>;
  slackOAuthConfig?(signal: AbortSignal): Promise<{ readonly enabled: boolean }>;
  startSlackOAuth?(
    options: { readonly returnPath?: string; readonly connectionId?: string } | undefined,
    signal: AbortSignal,
  ): Promise<{ readonly authorizeUrl: string; readonly expiresAt: string }>;
}
export interface ThreadResources {
  readonly thread: ThreadService;
  readonly settings: ThreadSettingsService;
  initialRead(): Promise<void>;
  dispose(): void;
}
export interface ThreadFactory {
  /** Observes a Thread; a Router conversation's current Thread names that conversation, which its input is addressed to. */
  observe(
    id: string,
    routerConversationId: string,
    signal: AbortSignal,
    initialSnapshot?: ConversationSnapshot | null,
    viewMode?: "outline" | "dialogue",
    conversationReader?: ConversationReadPort,
  ): ThreadResources | Promise<ThreadResources>;
  prefetchDialogue?(threadId: string): void;
  hasPrefetchedDialogue?(threadId: string): boolean;
  pendingDialogue?(threadId: string): Promise<ConversationSnapshot | null> | undefined;
  /** Keeps settings only for the current Threads of active Routers. */
  reconcileRouters(threadIds: readonly string[]): void;
  dispose(): void;
}
