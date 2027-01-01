import type { ConversationSnapshot, LatestRunModel, Thread } from "../agent/models.js";
import { normalizeConversationSnapshot } from "../agent/conversation-change.js";
import { DokodClientError } from "../transport/errors.js";
import type { Schemas } from "../transport/http.generated.js";
import {
  normalizeAssistantRouterProfile,
  parseAssistantRouterProfileStatus,
  type AssistantRouterProfile,
  type AssistantRouterProfileStatus,
} from "./router-profile.js";

export interface AssistantBinding {
  readonly connectionId: string;
  readonly channel: string;
  readonly brand: string;
  readonly appId: string;
  readonly displayName: string;
  readonly botOpenId: string;
  readonly listenerConnected: boolean;
  readonly lastConnectedAt: string;
  readonly lastError: string;
  readonly createdAt: string;
  /** Resource authorization status: unauthorized | pending | connected | denied | expired | wrong_user. */
  readonly resourceStatus: string;
  readonly bindingStatus?: string;
  readonly sharedApp?: boolean;
  readonly installationStatus?: string;
  readonly teamName?: string;
}
export type GuestPermission = "none" | "router";
export interface GuestConversationSettings {
  readonly requireGroupMention: boolean;
  readonly enabled: boolean;
  readonly permission: GuestPermission;
}
export interface GuestConversation {
  readonly threadId: string;
  readonly channel: string;
  readonly senderId: string;
  readonly displayName?: string;
  readonly chatName?: string;
  readonly runCount?: number;
  readonly createdAt: string;
}
/** Someone who spoke in a guest conversation, as its channel knows them. */
export interface GuestParticipant {
  readonly userId: string;
  readonly displayName?: string;
  readonly isOwner?: boolean;
  readonly avatarUrl?: string;
}
/** Who spoke the original message that triggered a guest-dispatched Task input. */
export interface TaskPromptSender {
  readonly userId?: string;
  readonly displayName?: string;
  readonly isOwner?: boolean;
  readonly channel?: string;
  readonly guestThreadId?: string;
}
/** Resolved original human prompt and optional guest IM sender for one Task input. */
export interface TaskOriginalPrompt {
  readonly text?: string;
  readonly sender?: TaskPromptSender;
}
export interface RouterExecutionTarget {
  readonly computerId: string;
  readonly agentKey: string;
  readonly modelSourceId: string;
  readonly model: string;
}
/** A Router conversation, mapped 1:1 to its Thread (same ID). */
export interface RouterConversation {
  readonly id: string;
  readonly status: "active" | "resetting" | "archived";
  /**
   * The Thread bound to this Router conversation, or null while creation has not committed yet.
   */
  readonly thread: Thread | null;
}
export type PendingSetupRequestKind = "environment_variable" | "connector" | "custom_mcp" | "browser_sign_in";

export interface PendingSetupRequest {
  readonly requestId: string;
  readonly kind: PendingSetupRequestKind;
  readonly routerConversationId: string;
  readonly runId: string;
  readonly referenceMessageId?: string;
  readonly sourceThreadId?: string;
  readonly createdAt: string;
  readonly expiresAt?: string;
  readonly variableNames?: readonly string[];
  readonly connectorKey?: string;
  readonly connectorQuery?: string;
  readonly serverName?: string;
  readonly serverUrl?: string;
  readonly requiredScopes?: readonly string[];
  /** The page that needs the sign-in. */
  readonly signInUrl?: string;
}

export interface AssistantPendingItems {
  readonly pendingQuestions: AssistantReply[];
  readonly pendingSetupRequests: PendingSetupRequest[];
}

export interface ConversationReference {
  readonly refKind: string;
  readonly refId: string;
}

export interface MatterRef {
  readonly id: string;
  readonly title: string;
}

export interface MatterAttributionScope {
  readonly inputIds?: readonly string[];
  readonly runIds?: readonly string[];
  readonly taskThreadIds?: readonly string[];
}

export interface MatterAttribution {
  readonly matters: MatterRef[];
  readonly inputMattersByInputId: Record<string, string[]>;
  readonly runMattersByRunId: Record<string, string[]>;
  readonly taskMatterByThreadId: Record<string, string>;
}

export interface RouterConversationContext {
  readonly replies: AssistantReply[];
  readonly guestConversations: GuestConversation[];
  readonly handoffs: AssistantWork[];
  readonly runLinks: RouterRunTaskLink[];
  readonly toolSettledRunIds: string[];
  readonly suppressedNativeReplyRunIds: string[];
  readonly dispatchReceiptRunIds: string[];
  readonly missingReferences: ConversationReference[];
  readonly handoffsUnavailable: boolean;
  readonly focusedMatterByInputId: Record<string, string>;
  readonly matters?: MatterRef[];
  readonly inputMattersByInputId?: Record<string, string[]>;
  readonly runMattersByRunId?: Record<string, string[]>;
  readonly taskMatterByThreadId?: Record<string, string>;
}

export interface RouterConversationPage {
  readonly conversation: ConversationSnapshot;
  readonly context: RouterConversationContext;
}

export interface AssistantHome {
  assistant: AssistantState;
  routerConversation: RouterConversation | null;
  /** Opening page of the Router conversation's current Thread. */
  conversation: ConversationSnapshot | null;
  handoffs: AssistantWork[];
  runLinks: RouterRunTaskLink[];
  /** The handoff read failed on its own: `handoffs` and `runLinks` are unknown, not empty. */
  handoffsUnavailable: boolean;
  replies: AssistantReply[];
  toolSettledRunIds: string[];
  suppressedNativeReplyRunIds: string[];
  dispatchReceiptRunIds: string[];
  guestConversations: GuestConversation[];
  missingReferences: ConversationReference[];
  focusedMatterByInputId: Record<string, string>;
  matters?: MatterRef[];
  inputMattersByInputId?: Record<string, string[]>;
  runMattersByRunId?: Record<string, string[]>;
  taskMatterByThreadId?: Record<string, string>;
}

export type UnreadRecapKind = "needs_you" | "done" | "failed";

export interface UnreadRecapItem {
  readonly kind: UnreadRecapKind;
  readonly text: string;
  /** The reply it is about. */
  readonly messageId: string;
}

/** What the replies the owner has not seen came to, written by the conversation's own Agent. */
export interface UnreadRecap {
  readonly routerConversationId: string;
  readonly items: readonly UnreadRecapItem[];
  /** `ItemOrdinal`s of the first and last reply it covers. */
  readonly fromOrdinal: number;
  readonly throughOrdinal: number;
  readonly createdAt: string;
  /** The owner closed it, on this device or another. */
  readonly dismissed: boolean;
}

export interface CreateRouterInput extends RouterExecutionTarget {
  readonly reasoningEffort?: string;
  readonly title?: string;
}

/** A Router conversation (1:1 with its Thread, same ID); the profile, title, status and queue describe its Thread. */
export interface RouterSummary extends RouterExecutionTarget {
  readonly routerConversationId: string;
  readonly title: string;
  readonly userTitleSet: boolean;
  readonly status: "active" | "resetting" | "archived";
  readonly createdAt: string;
  readonly updatedAt: string;
  /**
   * `ready` only when the server checked this conversation's Cloud Computer, Agent and
   * model source and found them usable (the main). A problem it found is a setup
   * reason such as `setup_unusable`. `unchecked` means it did not check (a side
   * conversation): not a verdict, a problem is refused when the conversation is used.
   */
  readonly setupState: string;
  readonly runningRunId: string;
  readonly queuedInputs: number;
  /**
   * Change cursor of its Thread (decimal uint64), the same counter as
   * `ConversationSnapshot.changeCursor`: equal values mean nothing newer to read.
   */
  readonly version: string;
}

export type HandoffReportState = "none" | "pending" | "processing" | "reported" | "skipped" | "failed";

export interface HandoffMessageLocation {
  readonly routerConversationId: string;
  readonly messageId: string;
  readonly replyId?: string;
  readonly routerRunId?: string;
}

export interface PendingRouterReport {
  readonly taskThreadId: string;
  readonly taskRunId: string;
  readonly routerConversationId: string;
  readonly reportState: "pending" | "processing";
  readonly routerRunId?: string;
  readonly reportChannel?: string;
}

export interface AssistantState {
  readonly routers: readonly RouterSummary[];
  readonly routersNextAfter: string;
  readonly mainRouterConversationId: string;
  readonly setupState: string;
  /** The account has no main Router, so the next Web send sets one up. */
  readonly setupAvailable: boolean;
  /** Account-level Router execution profile (primary and optional backup). */
  readonly routerProfile: AssistantRouterProfile | null;
  /** Account-level Router profile state from Server storage / inheritance. */
  readonly routerProfileState: AssistantRouterProfileStatus;
  readonly bindings: readonly AssistantBinding[];
  readonly pendingReports: readonly PendingRouterReport[];
}
export type HandoffPhase =
  | "preparing"
  | "submitted"
  | "steering"
  | "escalated"
  | "waiting_environment_variable"
  | "waiting_dependencies"
  | "completed"
  | "failed"
  | "canceled"
  | "interrupted";

export type HandoffQuestionDecisionState = "pending" | "replied" | "dismissed";

export interface HandoffQuestionOption {
  readonly id: string;
  readonly label: string;
  /** One line on what choosing this option leads to. */
  readonly description?: string;
  /** The option the asker recommends; never a preselection. */
  readonly recommended?: boolean;
}
export interface HandoffQuestion {
  readonly id: string;
  readonly interactionId: string;
  /** One-line decision question when asked with structured fields. */
  readonly title?: string;
  /** Optional short context shown under title (Markdown). */
  readonly background?: string;
  /** Optional further details folded by default on Web (Markdown). */
  readonly details?: string;
  readonly prompt: string;
  readonly options: readonly HandoffQuestionOption[];
  readonly pending: boolean;
  readonly kind?: string;
  readonly decisionState?: HandoffQuestionDecisionState | "";
  readonly responseInputId?: string;
  readonly resolvedAt?: string;
  readonly answerOptionId?: string;
  readonly answerText?: string;
}
export interface HandoffTopic {
  readonly status: string;
  readonly generation: string;
  readonly failureReason: string;
}
export interface HandoffRunReport {
  readonly routerConversationId: string;
  readonly routerRunId: string;
  readonly replyId: string;
  readonly excerpt: string;
  readonly createdAt: string;
  readonly content?: AssistantReply["content"];
}
export interface RouterRunTaskLink {
  readonly routerConversationId: string;
  readonly routerRunId: string;
  readonly taskThreadId: string;
  readonly handoffId: string;
  readonly taskRunId: string;
  readonly relation: "dispatch" | "report" | "question";
  readonly dispatchKind?: "start" | "continue";
  readonly originRunId?: string;
  readonly originPromptExcerpt?: string;
  readonly originMessageId?: string;
  readonly originInputId?: string;
  readonly inputId?: string;
  readonly messageId?: string;
  readonly createdAt?: string;
}
/** The Router Runs and Tasks whose handoffs one read returns. */
export interface AssistantWorkScope {
  readonly runIds?: readonly string[];
  readonly taskThreadIds?: readonly string[];
}

export interface AssistantWorkSnapshot {
  readonly handoffs: AssistantWork[];
  readonly runLinks: RouterRunTaskLink[];
  readonly matters?: MatterRef[];
  readonly taskMatterByThreadId?: Record<string, string>;
  readonly mattersResolved?: boolean;
}
export interface AssistantWork {
  readonly handoffId: string;
  readonly routerConversationId: string;
  readonly sourceRunId: string;
  readonly taskThreadId: string;
  readonly taskThreadStatus: string;
  readonly agentComputerId: string;
  readonly agentKey?: string;
  /** Model selection for the Task's next Run. */
  readonly model?: string;
  readonly latestRunModel?: LatestRunModel;
  readonly title: string;
  readonly initialTitle?: string;
  readonly firstRunPromptExcerpt?: string;
  readonly latestMessageLocation?: HandoffMessageLocation | null;
  readonly target: { readonly workspaceComputerId: string; readonly cwd: string; readonly baseCwd: string };
  readonly phase: HandoffPhase | "";
  readonly lastRun: {
    readonly runId: string;
    readonly status: string;
    readonly sourceRunId: string;
    readonly userPromptExcerpt?: string;
    readonly report?: HandoffRunReport | null;
    readonly reportState?: HandoffReportState;
    readonly reportRouterRunId?: string;
    readonly reportChannel?: string;
  } | null;
  readonly question: HandoffQuestion | null;
  readonly topic: HandoffTopic | null;
  readonly updatedAt: string;
}
export interface ProactiveSuggestionItem {
  readonly category: "pending_task" | "next_step" | "risk_or_automation" | string;
  readonly title: string;
  readonly detail: string;
  readonly suggestedAction: string;
}
export interface ProactiveSuggestion {
  readonly summary: string;
  readonly items: readonly ProactiveSuggestionItem[];
}
/** An ended voice call, as it was at the moment of hanging up. */
export interface VoiceCallRecord {
  readonly durationSeconds: number;
  /** Empty while it is being written and when there is none. */
  readonly summary: string;
  readonly summarizing: boolean;
}
export interface AssistantReply {
  readonly cursor?: string;
  readonly content?: readonly {
    type: string;
    text?: string;
    attachmentId?: string;
    name?: string;
    mimeType?: string;
    sizeBytes?: string;
  }[];
  readonly proactiveSuggestion?: ProactiveSuggestion | null;
  readonly voiceCall?: VoiceCallRecord;
  readonly taskThreadId?: string;
  readonly handoffId?: string;
  readonly question?: HandoffQuestion | null;
  readonly id: string;
  readonly routerConversationId: string;
  readonly runId: string;
  readonly inputId: string;
  readonly kind: string;
  readonly origin: string;
  readonly text: string;
  readonly channel: string;
  readonly connectionId: string;
  readonly createdAt: string;
  readonly runInputChannels?: readonly string[];
  readonly referenceMessageId?: string;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new DokodClientError("Invalid assistant response", 200, "INVALID_RESPONSE");
  return value as Record<string, unknown>;
}
function text(value: Record<string, unknown>, key: string): string {
  return typeof value[key] === "string" ? value[key] : "";
}
function optionalText(value: Record<string, unknown>, key: string): Record<string, string> {
  const found = text(value, key);
  return found ? { [key]: found } : {};
}
function rows(value: Record<string, unknown>, key: string): Record<string, unknown>[] {
  if (value[key] === undefined) return [];
  if (!Array.isArray(value[key]))
    throw new DokodClientError("Invalid assistant list", 200, "INVALID_RESPONSE");
  return value[key].map(record);
}
function question(value: unknown): HandoffQuestion | null {
  if (value === undefined || value === null) return null;
  const row = record(value);
  if (!text(row, "prompt") || (row.options !== undefined && !Array.isArray(row.options)))
    throw new DokodClientError("Invalid handoff question", 200, "INVALID_RESPONSE");
  const kind = text(row, "kind");
  const rawDecisionState = text(row, "decisionState");
  const decisionState: HandoffQuestionDecisionState | undefined =
    rawDecisionState === "pending" ||
    rawDecisionState === "replied" ||
    rawDecisionState === "dismissed"
      ? rawDecisionState
      : undefined;
  const responseInputId = text(row, "responseInputId");
  const resolvedAt = text(row, "resolvedAt");
  const answerOptionId = text(row, "answerOptionId");
  const answerText = text(row, "answerText");
  const title = text(row, "title");
  const background = text(row, "background");
  const details = text(row, "details");
  return {
    id: text(row, "id"),
    interactionId: text(row, "interactionId"),
    ...(title ? { title } : {}),
    ...(background ? { background } : {}),
    ...(details ? { details } : {}),
    prompt: text(row, "prompt"),
    pending: row.pending === true,
    ...(kind ? { kind } : {}),
    ...(decisionState ? { decisionState } : {}),
    ...(responseInputId ? { responseInputId } : {}),
    ...(resolvedAt ? { resolvedAt } : {}),
    ...(answerOptionId ? { answerOptionId } : {}),
    ...(answerText ? { answerText } : {}),
    options: rows(row, "options").map((option) => {
      if (!text(option, "id") || !text(option, "label"))
        throw new DokodClientError("Invalid question option", 200, "INVALID_RESPONSE");
      const description = text(option, "description");
      return {
        id: text(option, "id"),
        label: text(option, "label"),
        ...(description ? { description } : {}),
        ...(option.recommended === true ? { recommended: true } : {}),
      };
    }),
  };
}
function routerStatus(value: unknown): value is RouterSummary["status"] {
  return value === "active" || value === "resetting" || value === "archived";
}
export function parseRouter(value: unknown): RouterSummary {
  const row = record(value);
  const status = row.status;
  const routerConversationId = text(row, "routerConversationId");
  if (!routerConversationId || !routerStatus(status))
    throw new DokodClientError("Invalid Router summary", 200, "INVALID_RESPONSE");
  return {
    routerConversationId, status, title: text(row, "title"), userTitleSet: row.userTitleSet === true,
    computerId: text(row, "computerId"), agentKey: text(row, "agentKey"), modelSourceId: text(row, "modelSourceId"),
    model: text(row, "model"), runningRunId: text(row, "runningRunId"), queuedInputs: Number(row.queuedInputs ?? 0),
    setupState: text(row, "setupState"), createdAt: text(row, "createdAt"), updatedAt: text(row, "updatedAt"),
    version: text(row, "version"),
  };
}
export function parseRouters(value: unknown): RouterSummary[] {
  return rows(record(value), "routers").map(parseRouter);
}
function parseRouterConversation(value: unknown): RouterConversation | null {
  if (value === undefined || value === null) return null;
  const row = record(value);
  const id = text(row, "id");
  const rawThread = row.thread;
  const thread = rawThread === undefined || rawThread === null ? null : (rawThread as Thread);
  if (!id || !routerStatus(row.status) || (thread !== null && (typeof thread.id !== "string" || !thread.id)))
    throw new DokodClientError("Invalid Router conversation", 200, "INVALID_RESPONSE");
  return { id, status: row.status, thread };
}

export function assistant(value: unknown): AssistantState {
  const row = record(value);
  if (!text(row, "setupState"))
    throw new DokodClientError("Missing assistant setup state", 200, "INVALID_RESPONSE");
  const bindings: AssistantBinding[] = rows(row, "bindings").map((row) => ({
    connectionId: text(row, "connectionId"),
    channel: text(row, "channel"),
    brand: text(row, "brand"),
    appId: text(row, "appId"),
    displayName: text(row, "displayName"),
    botOpenId: text(row, "botOpenId"),
    listenerConnected: row.listenerConnected === true,
    lastConnectedAt: text(row, "lastConnectedAt"),
    lastError: text(row, "lastError"),
    createdAt: text(row, "createdAt"),
    resourceStatus: text(row, "resourceStatus"),
    ...optionalText(row, "bindingStatus"),
    ...(row.sharedApp === true ? { sharedApp: true } : {}),
    ...optionalText(row, "installationStatus"),
    ...optionalText(row, "teamName"),
  }));
  let routerProfile: AssistantRouterProfile | null = null;
  if (row.routerProfile !== undefined && row.routerProfile !== null) {
    const raw = record(row.routerProfile) as Schemas["dokod.v1.AssistantRouterProfile"];
    routerProfile = normalizeAssistantRouterProfile(raw);
    if (!routerProfile)
      throw new DokodClientError("Invalid assistant router profile", 200, "INVALID_RESPONSE");
  }
  const routerProfileState = parseAssistantRouterProfileStatus(
    text(row, "routerProfileState"),
    routerProfile,
  );
  const pendingReports: PendingRouterReport[] = rows(row, "pendingReports")
    .map((item): PendingRouterReport | null => {
      const taskThreadId = text(item, "taskThreadId");
      const routerConversationId = text(item, "routerConversationId");
      const rawState = text(item, "reportState");
      if (!taskThreadId || !routerConversationId || (rawState !== "pending" && rawState !== "processing")) {
        return null;
      }
      const routerRunId = text(item, "routerRunId");
      const reportChannel = text(item, "reportChannel");
      return {
        taskThreadId,
        taskRunId: text(item, "taskRunId"),
        routerConversationId,
        reportState: rawState,
        ...(routerRunId ? { routerRunId } : {}),
        ...(reportChannel ? { reportChannel } : {}),
      };
    })
    .filter((item): item is PendingRouterReport => item !== null);
  return {
    routers: parseRouters(row),
    routersNextAfter: text(row, "routersNextAfter"),
    mainRouterConversationId: text(row, "mainRouterConversationId"),
    setupState: text(row, "setupState"),
    setupAvailable: row.setupAvailable === true,
    routerProfile,
    routerProfileState,
    bindings,
    pendingReports,
  };
}
function parseRunIdList(value: unknown, field: string): string[] {
  const raw = record(value)[field];
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}
export function parseToolSettledRunIds(value: unknown): string[] {
  return parseRunIdList(value, "toolSettledRunIds");
}
export function parseSuppressedNativeReplyRunIds(value: unknown): string[] {
  return parseRunIdList(value, "suppressedNativeReplyRunIds");
}
export function parseDispatchReceiptRunIds(value: unknown): string[] {
  return parseRunIdList(value, "dispatchReceiptRunIds");
}
export function parseReply(value: unknown): AssistantReply {
  const row = record(value);
  return {
    id: text(row, "id"),
    routerConversationId: text(row, "routerConversationId"),
    runId: text(row, "runId"),
    ...(typeof row.cursor === "string" ? { cursor: row.cursor } : {}),
    ...(Array.isArray(row.content) ? { content: row.content as AssistantReply["content"] } : {}),
    inputId: text(row, "inputId"),
    kind: text(row, "kind"),
    origin: text(row, "origin"),
    text: text(row, "text"),
    channel: text(row, "channel"),
    connectionId: text(row, "connectionId"),
    createdAt: text(row, "createdAt"),
    ...(Array.isArray(row.runInputChannels)
      ? {
          runInputChannels: row.runInputChannels.filter(
            (ch): ch is string => typeof ch === "string" && ch.length > 0,
          ),
        }
      : {}),
    ...(text(row, "referenceMessageId") ? { referenceMessageId: text(row, "referenceMessageId") } : {}),
    ...(text(row, "taskThreadId") ? { taskThreadId: text(row, "taskThreadId") } : {}),
    ...(text(row, "handoffId") ? { handoffId: text(row, "handoffId") } : {}),
    ...(row.question ? { question: question(row.question) } : {}),
    ...(row.proactiveSuggestion ? { proactiveSuggestion: parseProactiveSuggestion(row.proactiveSuggestion) } : {}),
    ...(row.voiceCall ? { voiceCall: parseVoiceCallRecord(row.voiceCall) } : {}),
  };
}
function parseVoiceCallRecord(value: unknown): VoiceCallRecord {
  const row = record(value);
  const seconds = row.durationSeconds;
  return {
    durationSeconds: typeof seconds === "number" && seconds > 0 ? Math.floor(seconds) : 0,
    summary: text(row, "summary").trim(),
    summarizing: row.summarizing === true,
  };
}
function parseProactiveSuggestion(value: unknown): ProactiveSuggestion | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const items = rows(row, "items").map((item) => ({
    category: text(item, "category") || "next_step",
    title: text(item, "title"),
    detail: text(item, "detail"),
    suggestedAction: text(item, "suggestedAction"),
  })).filter((item) => item.title.length > 0);
  return {
    summary: text(row, "summary"),
    items,
  };
}
export function parseReplies(value: unknown): AssistantReply[] {
  return rows(record(value), "replies").map(parseReply);
}
export function parsePendingQuestions(value: unknown): AssistantReply[] {
  return rows(record(value), "pendingQuestions").map(parseReply);
}
export function parsePendingSetupRequest(value: unknown): PendingSetupRequest | null {
  const row = record(value);
  const requestId = text(row, "requestId");
  const rawKind = text(row, "kind");
  if (
    !requestId ||
    (rawKind !== "environment_variable" && rawKind !== "connector" && rawKind !== "custom_mcp" && rawKind !== "browser_sign_in")
  ) {
    return null;
  }
  const referenceMessageId = text(row, "referenceMessageId");
  const sourceThreadId = text(row, "sourceThreadId");
  const expiresAt = text(row, "expiresAt");
  const connectorKey = text(row, "connectorKey");
  const connectorQuery = text(row, "connectorQuery");
  const serverName = text(row, "serverName");
  const serverUrl = text(row, "serverUrl");
  const signInUrl = text(row, "signInUrl");
  const variableNames = Array.isArray(row.variableNames)
    ? row.variableNames.filter((item): item is string => typeof item === "string" && item.length > 0)
    : undefined;
  const requiredScopes = Array.isArray(row.requiredScopes)
    ? row.requiredScopes.filter((item): item is string => typeof item === "string" && item.length > 0)
    : undefined;
  return {
    requestId,
    kind: rawKind,
    routerConversationId: text(row, "routerConversationId"),
    runId: text(row, "runId"),
    ...(referenceMessageId ? { referenceMessageId } : {}),
    ...(sourceThreadId ? { sourceThreadId } : {}),
    createdAt: text(row, "createdAt"),
    ...(expiresAt ? { expiresAt } : {}),
    ...(variableNames && variableNames.length > 0 ? { variableNames } : {}),
    ...(connectorKey ? { connectorKey } : {}),
    ...(connectorQuery ? { connectorQuery } : {}),
    ...(serverName ? { serverName } : {}),
    ...(serverUrl ? { serverUrl } : {}),
    ...(signInUrl ? { signInUrl } : {}),
    ...(requiredScopes && requiredScopes.length > 0 ? { requiredScopes } : {}),
  };
}
export function parsePendingSetupRequests(value: unknown): PendingSetupRequest[] {
  const out: PendingSetupRequest[] = [];
  for (const item of rows(record(value), "pendingSetupRequests")) {
    const parsed = parsePendingSetupRequest(item);
    if (parsed) out.push(parsed);
  }
  return out;
}
export function parseAssistantPendingItems(value: unknown): AssistantPendingItems {
  const payload = record(value);
  return {
    pendingQuestions: parsePendingQuestions(payload),
    pendingSetupRequests: parsePendingSetupRequests(payload),
  };
}
function parseConversationSnapshot(value: unknown): ConversationSnapshot | null {
  if (value === undefined || value === null) return null;
  return normalizeConversationSnapshot(record(value) as unknown as ConversationSnapshot);
}
function handoffTopic(value: unknown): HandoffTopic | null {
  if (value === undefined || value === null) return null;
  const row = record(value);
  if (!text(row, "status")) throw new DokodClientError("Missing topic status", 200, "INVALID_RESPONSE");
  return {
    status: text(row, "status"),
    generation: String(row.generation ?? "0"),
    failureReason: text(row, "failureReason"),
  };
}
function parseRunReport(value: unknown): HandoffRunReport | null {
  if (value === undefined || value === null) return null;
  const row = record(value);
  return {
    routerConversationId: text(row, "routerConversationId"),
    routerRunId: text(row, "routerRunId"),
    replyId: text(row, "replyId"),
    excerpt: text(row, "excerpt"),
    createdAt: text(row, "createdAt"),
    ...(Array.isArray(row.content) ? { content: row.content as AssistantReply["content"] } : {}),
  };
}
export function parseRouterRunTaskLink(value: unknown): RouterRunTaskLink {
  const row = record(value);
  const rel = text(row, "relation");
  const relation: RouterRunTaskLink["relation"] =
    rel === "report" || rel === "question" ? rel : "dispatch";
  const dispatchKind = text(row, "dispatchKind");
  const originRunId = text(row, "originRunId");
  const originPromptExcerpt = text(row, "originPromptExcerpt");
  const originMessageId = text(row, "originMessageId");
  const originInputId = text(row, "originInputId");
  const inputId = text(row, "inputId");
  const messageId = text(row, "messageId");
  const createdAt = text(row, "createdAt");
  return {
    routerConversationId: text(row, "routerConversationId"),
    routerRunId: text(row, "routerRunId"),
    taskThreadId: text(row, "taskThreadId"),
    handoffId: text(row, "handoffId"),
    taskRunId: text(row, "taskRunId"),
    relation,
    ...(dispatchKind === "start" || dispatchKind === "continue" ? { dispatchKind } : {}),
    ...(originRunId ? { originRunId } : {}),
    ...(originPromptExcerpt ? { originPromptExcerpt } : {}),
    ...(originMessageId ? { originMessageId } : {}),
    ...(originInputId ? { originInputId } : {}),
    ...(inputId ? { inputId } : {}),
    ...(messageId ? { messageId } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}
function parseLatestRunModel(value: unknown): LatestRunModel | null {
  if (!value) return null;
  const row = record(value);
  const model = text(row, "model");
  if (!model) return null;
  const reasoningEffort = text(row, "reasoningEffort");
  const reportedModel = text(row, "reportedModel");
  return {
    runSequence: text(row, "runSequence"),
    model,
    modelSourceId: text(row, "modelSourceId"),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(reportedModel ? { reportedModel } : {}),
  };
}
export function parseAgentHandoff(value: unknown): AssistantWork {
  const row = record(value),
    target = record(row.target ?? {}),
    last = row.lastRun ? record(row.lastRun) : null;
  if (!text(row, "handoffId") || !text(row, "taskThreadId") || !text(row, "phase"))
    throw new DokodClientError("Invalid handoff identity", 200, "INVALID_RESPONSE");
  const agentKey = text(row, "agentKey");
  const model = text(row, "model");
  const latestRunModel = parseLatestRunModel(row.latestRunModel);
  const initialTitle = text(row, "initialTitle");
  const firstRunPromptExcerpt = text(row, "firstRunPromptExcerpt");
  const lastUserPromptExcerpt = last ? text(last, "userPromptExcerpt") : "";
  const lastReport = last ? parseRunReport(last.report) : null;
  const rawReportState = last ? text(last, "reportState") : "";
  const lastReportState: HandoffReportState | undefined =
    rawReportState === "none" ||
    rawReportState === "pending" ||
    rawReportState === "processing" ||
    rawReportState === "reported" ||
    rawReportState === "skipped" ||
    rawReportState === "failed"
      ? rawReportState
      : undefined;
  const lastReportRouterRunId = last ? text(last, "reportRouterRunId") : "";
  const lastReportChannel = last ? text(last, "reportChannel") : "";
  const latestMessageLocation = row.latestMessageLocation
    ? parseHandoffMessageLocation(row.latestMessageLocation)
    : null;
  return {
    handoffId: text(row, "handoffId"),
    routerConversationId: text(row, "routerConversationId"),
    sourceRunId: text(row, "sourceRunId"),
    taskThreadId: text(row, "taskThreadId"),
    taskThreadStatus: text(row, "taskThreadStatus"),
    agentComputerId: text(row, "agentComputerId"),
    ...(agentKey ? { agentKey } : {}),
    ...(model ? { model } : {}),
    ...(latestRunModel ? { latestRunModel } : {}),
    title: text(row, "title"),
    ...(initialTitle ? { initialTitle } : {}),
    ...(firstRunPromptExcerpt ? { firstRunPromptExcerpt } : {}),
    ...(latestMessageLocation ? { latestMessageLocation } : {}),
    target: {
      workspaceComputerId: text(target, "workspaceComputerId"),
      cwd: text(target, "cwd"),
      baseCwd: text(target, "baseCwd"),
    },
    phase: text(row, "phase") as HandoffPhase | "",
    lastRun: last
      ? {
          runId: text(last, "runId"),
          status: text(last, "status"),
          sourceRunId: text(last, "sourceRunId"),
          ...(lastUserPromptExcerpt ? { userPromptExcerpt: lastUserPromptExcerpt } : {}),
          ...(lastReport ? { report: lastReport } : {}),
          ...(lastReportState ? { reportState: lastReportState } : {}),
          ...(lastReportRouterRunId ? { reportRouterRunId: lastReportRouterRunId } : {}),
          ...(lastReportChannel ? { reportChannel: lastReportChannel } : {}),
        }
      : null,
    question: question(row.question),
    topic: handoffTopic(row.topic),
    updatedAt: text(row, "updatedAt"),
  };
}

export function parseHandoffMessageLocation(value: unknown): HandoffMessageLocation | null {
  const row = record(value);
  const routerConversationId = text(row, "routerConversationId");
  const messageId = text(row, "messageId");
  if (!routerConversationId || !messageId) return null;
  const replyId = text(row, "replyId");
  const routerRunId = text(row, "routerRunId");
  return {
    routerConversationId,
    messageId,
    ...(replyId ? { replyId } : {}),
    ...(routerRunId ? { routerRunId } : {}),
  };
}

export function parseWorkSnapshot(value: unknown): AssistantWorkSnapshot {
  const payload = record(value);
  const matters = parseMatterRefs(payload);
  const taskMatterByThreadId = parseStringMap(payload.taskMatterByThreadId);
  const mattersResolved = payload.mattersResolved === true;
  return {
    handoffs: rows(payload, "handoffs").map(parseAgentHandoff),
    runLinks: rows(payload, "runLinks").map(parseRouterRunTaskLink),
    ...(matters.length ? { matters } : {}),
    ...(Object.keys(taskMatterByThreadId).length ? { taskMatterByThreadId } : {}),
    ...(mattersResolved ? { mattersResolved: true } : {}),
  };
}

export function parseMatterAttribution(value: unknown): MatterAttribution {
  const payload = record(value);
  return {
    matters: parseMatterRefs(payload),
    inputMattersByInputId: parseMatterIdListMap(payload.inputMattersByInputId),
    runMattersByRunId: parseMatterIdListMap(payload.runMattersByRunId),
    taskMatterByThreadId: parseStringMap(payload.taskMatterByThreadId),
  };
}

export function parseMissingReferences(value: unknown): ConversationReference[] {
  const out: ConversationReference[] = [];
  for (const item of rows(record(value), "missingReferences")) {
    const refKind = text(item, "refKind");
    const refId = text(item, "refId");
    if (refKind && refId) {
      out.push({ refKind, refId });
    }
  }
  return out;
}

export function parseFocusedMatterByInputId(value: unknown): Record<string, string> {
  return parseStringMap(record(value).focusedMatterByInputId);
}

function parseStringMap(field: unknown): Record<string, string> {
  if (field === undefined || field === null) return {};
  const raw = record(field);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k && typeof v === "string" && v) {
      out[k] = v;
    }
  }
  return out;
}

function parseMatterRefs(value: unknown): MatterRef[] {
  const out: MatterRef[] = [];
  for (const item of rows(record(value), "matters")) {
    const id = text(item, "id");
    if (!id) continue;
    out.push({ id, title: text(item, "title") });
  }
  return out;
}

function parseMatterIdListMap(field: unknown): Record<string, string[]> {
  if (field === undefined || field === null) return {};
  const raw = record(field);
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k) continue;
    const list = record(v).matterIds;
    if (!Array.isArray(list)) continue;
    const ids = list.filter((id): id is string => typeof id === "string" && id.length > 0);
    if (ids.length > 0) {
      out[k] = ids;
    }
  }
  return out;
}

export function parseRouterConversationContext(value: unknown): RouterConversationContext {
  const payload = record(value);
  const guestConversations = (
    Array.isArray(payload.guestConversations) ? payload.guestConversations : []
  ) as GuestConversation[];
  return {
    replies: parseReplies(payload),
    guestConversations,
    handoffs: rows(payload, "handoffs").map(parseAgentHandoff),
    runLinks: rows(payload, "runLinks").map(parseRouterRunTaskLink),
    toolSettledRunIds: parseToolSettledRunIds(payload),
    suppressedNativeReplyRunIds: parseSuppressedNativeReplyRunIds(payload),
    dispatchReceiptRunIds: parseDispatchReceiptRunIds(payload),
    missingReferences: parseMissingReferences(payload),
    handoffsUnavailable: payload.handoffsUnavailable === true,
    focusedMatterByInputId: parseFocusedMatterByInputId(payload),
    matters: parseMatterRefs(payload),
    inputMattersByInputId: parseMatterIdListMap(payload.inputMattersByInputId),
    runMattersByRunId: parseMatterIdListMap(payload.runMattersByRunId),
    taskMatterByThreadId: parseStringMap(payload.taskMatterByThreadId),
  };
}

export function parseRouterConversationPage(value: unknown): RouterConversationPage {
  const payload = record(value);
  const conversation = parseConversationSnapshot(payload.conversation);
  if (!conversation) {
    throw new DokodClientError("Missing Router conversation snapshot", 200, "INVALID_RESPONSE");
  }
  return {
    conversation,
    context: parseRouterConversationContext(payload.context ?? {}),
  };
}

export function readAssistantHome(value: unknown): AssistantHome {
  const payload = record(value);
  const agent = assistant(record(payload.assistant));
  const conversation = parseConversationSnapshot(payload.conversation);
  const handoffs = rows(payload, "handoffs").map(parseAgentHandoff);
  const runLinks = rows(payload, "runLinks").map(parseRouterRunTaskLink);
  const replies = parseReplies(payload);
  const toolSettledRunIds = parseToolSettledRunIds(payload);
  const suppressedNativeReplyRunIds = parseSuppressedNativeReplyRunIds(payload);
  const dispatchReceiptRunIds = parseDispatchReceiptRunIds(payload);
  const guestConversations = (
    Array.isArray(payload.guestConversations) ? payload.guestConversations : []
  ) as GuestConversation[];
  const missingReferences = parseMissingReferences(payload);
  return {
    assistant: agent,
    routerConversation: parseRouterConversation(payload.routerConversation),
    conversation,
    handoffs,
    runLinks,
    handoffsUnavailable: payload.handoffsUnavailable === true,
    replies,
    toolSettledRunIds,
    suppressedNativeReplyRunIds,
    dispatchReceiptRunIds,
    guestConversations,
    missingReferences,
    focusedMatterByInputId: parseFocusedMatterByInputId(payload),
    matters: parseMatterRefs(payload),
    inputMattersByInputId: parseMatterIdListMap(payload.inputMattersByInputId),
    runMattersByRunId: parseMatterIdListMap(payload.runMattersByRunId),
    taskMatterByThreadId: parseStringMap(payload.taskMatterByThreadId),
  };
}

const unreadRecapKinds: readonly string[] = ["needs_you", "done", "failed"];

/** Drops items of a kind this client does not know; a recap left without items is none. */
export function parseUnreadRecap(value: unknown): UnreadRecap | null {
  const raw = record(value).unreadRecap;
  if (raw === undefined || raw === null) return null;
  const row = record(raw);
  const throughOrdinal = Number(row.throughOrdinal ?? 0);
  const items = rows(row, "items")
    .map((item) => ({ kind: text(item, "kind") as UnreadRecapKind, text: text(item, "text"), messageId: text(item, "messageId") }))
    .filter((item) => unreadRecapKinds.includes(item.kind) && item.text && item.messageId);
  if (!items.length || !Number.isSafeInteger(throughOrdinal) || throughOrdinal <= 0) return null;
  return {
    routerConversationId: text(row, "routerConversationId"),
    items,
    fromOrdinal: Number(row.fromOrdinal ?? 0),
    throughOrdinal,
    createdAt: text(row, "createdAt"),
    dismissed: row.dismissed === true,
  };
}
