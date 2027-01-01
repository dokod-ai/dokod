import { assistantHomeQueryDefaults } from "./home-query.js";
import { createPromptDebugClient } from "./prompt-debug.js";
import { assistant, parseAgentHandoff, parseAssistantPendingItems, parseDispatchReceiptRunIds, parseHandoffMessageLocation, parseMatterAttribution, parseReplies, parseReply, parseRouter, parseRouterConversationContext, parseRouterConversationPage, parseRouters, parseSuppressedNativeReplyRunIds, parseToolSettledRunIds, parseUnreadRecap, parseWorkSnapshot, type AssistantPendingItems, type AssistantReply, type AssistantWorkScope, type AssistantWorkSnapshot, type ConversationReference, type CreateRouterInput, type HandoffMessageLocation, type MatterAttribution, type MatterAttributionScope, readAssistantHome, type RouterConversationContext, type RouterConversationPage, type RouterExecutionTarget, type GuestParticipant, type GuestConversationSettings, type TaskOriginalPrompt } from "./overview.js";
import type { ConversationReadOptions, MessageContextOptions } from "../agent/threads-contract.js";
import { createAssistantTimeZoneClient, normalizeAssistantTimeZone, type AssistantTimeZoneSettings } from "./time-zone.js";
import { createAssistantLocaleClient } from "./locale.js";
import { createAssistantAgentPreferenceClient, normalizeAssistantAgentPreference, type AssistantAgentPreference } from "./agent-preference.js";
import { createAssistantPersonasClient, normalizeAssistantPersonasState, type AssistantPersonasState } from "./personas.js";
import { createAssistantRouterProfileClient, normalizeAssistantRouterProfileState, type AssistantRouterProfileState } from "./router-profile.js";
import type { DokodTransport, FromUser } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";
import { mentionPayload, readQueuedInput } from "../agent/execute.js";
import type { ClientInputOrigin, InputBlock, InputMentions, QueuedInput, ReplyTarget, Interaction, InteractionAnswer } from "../agent/models.js";

export interface AssistantQuestionAnswer {
  readonly replyId: string;
  readonly optionId?: string;
}

/** The Router's reply to a Web message: its conversation identity and full QueuedInput receipt. */
export interface AssistantInputReply {
  routerConversationId: string;
  queuedInput: QueuedInput;
}

export interface AssistantSteerReply {
  commandId: string;
  runId: string;
  inputId: string;
  /** pending, completed (the Run took it) or requeued (it opens the next Run). */
  state: string;
}

export interface StopRouterConversationResult {
  readonly routerRunStopped: boolean;
  readonly routerRunId: string;
  readonly stoppedWorkerThreadIds: readonly string[];
}

export interface RecoveryInputTarget {
  readonly routerConversationId: string;
  readonly failedRunId: string;
}

export interface AssistantComputerPreference {
  note: string;
}

export type ProactiveFrequencyPreset = "daily" | "every_12h" | "weekdays" | "weekly";

export interface ProactiveDeliveryChannel {
  readonly connectionId: string;
  readonly channel: string;
  readonly brand: string;
  readonly displayName: string;
  readonly teamName?: string;
  readonly available: boolean;
}

export interface ProactiveSuggestionsSettings {
  readonly enabled: boolean;
  readonly frequencyPreset: ProactiveFrequencyPreset;
  readonly hour: number;
  readonly minute: number;
  readonly weekday: number;
  readonly timezone: string;
  readonly deliverWeb: boolean;
  readonly imConnectionIds: readonly string[];
  readonly availableImChannels: readonly ProactiveDeliveryChannel[];
  readonly nextRunAt: string;
  readonly lastRunAt: string;
  readonly lastSuggestionAt: string;
  /** The feature is on and no review will come until the settings are saved again. */
  readonly scheduleStalled: boolean;
  /** Why the latest review could not run; empty once a review completes. */
  readonly lastFailure: string;
}

export interface SaveProactiveSuggestionsInput {
  readonly enabled: boolean;
  readonly frequencyPreset: ProactiveFrequencyPreset;
  readonly hour: number;
  readonly minute: number;
  readonly weekday: number;
  readonly deliverWeb: boolean;
  readonly imConnectionIds: readonly string[];
}

export interface AssistantSettings {
  readonly routerProfile: AssistantRouterProfileState;
  readonly computerPreference: AssistantComputerPreference;
  readonly agentPreference: AssistantAgentPreference;
  readonly timeZone: AssistantTimeZoneSettings;
  readonly personas?: AssistantPersonasState;
}

function parseComputerPreference(
  data: { note?: string | null } | null | undefined,
  uncertain: boolean,
): AssistantComputerPreference {
  if (data?.note != null && typeof data.note !== "string") {
    throw new DokodClientError("Invalid computer preference", 200, "INVALID_RESPONSE", uncertain);
  }
  return { note: data?.note ?? "" };
}

export function createAssistantClient(transport: DokodTransport<"assistant">, fromUser: FromUser) {
  const { api } = transport;
  async function computerPreference(signal: AbortSignal, input?: AssistantComputerPreference): Promise<AssistantComputerPreference> {
    const data = input
      ? await api.saveAssistantComputerPreference<Partial<AssistantComputerPreference>>(signal, { body: input })
      : await api.getAssistantComputerPreference<Partial<AssistantComputerPreference>>(signal);
    return parseComputerPreference(data, !!input);
  }
  function parseProactiveSettings(
    raw: Record<string, unknown> | undefined | null,
    uncertain: boolean,
  ): ProactiveSuggestionsSettings {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new DokodClientError("Invalid proactive suggestions settings", 200, "INVALID_RESPONSE", uncertain);
    }
    const presetRaw = typeof raw.frequencyPreset === "string" ? raw.frequencyPreset : "daily";
    const frequencyPreset: ProactiveFrequencyPreset =
      presetRaw === "every_12h" || presetRaw === "weekdays" || presetRaw === "weekly" ? presetRaw : "daily";
    const imConnectionIds = Array.isArray(raw.imConnectionIds)
      ? raw.imConnectionIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
    const availableImChannels: ProactiveDeliveryChannel[] = Array.isArray(raw.availableImChannels)
      ? raw.availableImChannels
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
          .map((item) => ({
            connectionId: typeof item.connectionId === "string" ? item.connectionId : "",
            channel: typeof item.channel === "string" ? item.channel : "",
            brand: typeof item.brand === "string" ? item.brand : "",
            displayName: typeof item.displayName === "string" ? item.displayName : "",
            teamName: typeof item.teamName === "string" ? item.teamName : "",
            available: item.available === true,
          }))
          .filter((item) => item.connectionId.length > 0)
      : [];
    return {
      enabled: raw.enabled === true,
      frequencyPreset,
      hour: typeof raw.hour === "number" ? raw.hour : 9,
      minute: typeof raw.minute === "number" ? raw.minute : 0,
      weekday: typeof raw.weekday === "number" && raw.weekday >= 1 && raw.weekday <= 7 ? raw.weekday : 1,
      timezone: typeof raw.timezone === "string" && raw.timezone ? raw.timezone : "UTC",
      deliverWeb: raw.deliverWeb !== false,
      imConnectionIds,
      availableImChannels,
      nextRunAt: typeof raw.nextRunAt === "string" ? raw.nextRunAt : "",
      lastRunAt: typeof raw.lastRunAt === "string" ? raw.lastRunAt : "",
      lastSuggestionAt: typeof raw.lastSuggestionAt === "string" ? raw.lastSuggestionAt : "",
      scheduleStalled: raw.scheduleStalled === true,
      lastFailure: typeof raw.lastFailure === "string" ? raw.lastFailure : "",
    };
  }
  async function proactiveSuggestions(signal: AbortSignal, input?: SaveProactiveSuggestionsInput): Promise<ProactiveSuggestionsSettings> {
    const data = input
      ? await api.saveProactiveSuggestionsSettings<{ settings?: Record<string, unknown> }>(signal, {
          body: {
            enabled: input.enabled,
            frequencyPreset: input.frequencyPreset,
            hour: input.hour,
            minute: input.minute,
            weekday: input.weekday,
            deliverWeb: input.deliverWeb,
            imConnectionIds: [...input.imConnectionIds],
          },
        })
      : await api.getProactiveSuggestionsSettings<{ settings?: Record<string, unknown> }>(signal);
    return parseProactiveSettings(data?.settings, !!input);
  }
  async function guestSettings(id: string, signal: AbortSignal, input?: GuestConversationSettings): Promise<GuestConversationSettings> {
    const options = { path: { connectionId: id }, timeoutMs: 10_000 };
    const value = input
      ? await api.saveGuestConversationSettings<Partial<GuestConversationSettings>>(signal, { ...options, body: input })
      : await api.getGuestConversationSettings<Partial<GuestConversationSettings>>(signal, options);
    return {
      enabled: value.enabled === true,
      permission: value.permission === "router" ? "router" : "none",
      requireGroupMention: value.requireGroupMention !== false,
    };
  }
  return {
    /** Explicitly answer a pending native approval on the active Router Thread during a voice call. */
    answerVoiceInteraction: (threadId: string, runId: string, interactionId: string, answer: InteractionAnswer, signal: AbortSignal): Promise<Interaction> =>
      api.answerVoiceInteraction<Interaction>(signal, { path: { threadId, runId, interactionId }, body: { answer } }),
    promptDebug: createPromptDebugClient(transport),
    agentPreference: createAssistantAgentPreferenceClient(transport),
    personas: createAssistantPersonasClient(transport),
    routerProfile: createAssistantRouterProfileClient(transport),
    /** Matters are behind a switch: their client comes from `@dokod/sdk/assistant-matters` when it is on. */
    matters: <T>(create: (from: DokodTransport<"assistant">) => T): T => create(transport),
    timeZone: createAssistantTimeZoneClient(transport),
    locale: createAssistantLocaleClient(transport),
    async settings(signal: AbortSignal): Promise<AssistantSettings> {
      const reply = await api.getAssistantSettings(signal, { timeoutMs: 10_000 });
      return {
        routerProfile: normalizeAssistantRouterProfileState(reply.routerProfile),
        computerPreference: parseComputerPreference(reply.computerPreference, false),
        agentPreference: normalizeAssistantAgentPreference(reply.agentPreference),
        timeZone: normalizeAssistantTimeZone(reply.timeZone),
        ...(reply.personas ? { personas: normalizeAssistantPersonasState(reply.personas) } : {}),
      };
    },
    computerPreference: (signal: AbortSignal) => computerPreference(signal),
    saveComputerPreference: (input: AssistantComputerPreference, signal: AbortSignal) => computerPreference(signal, input),
    proactiveSuggestions: (signal: AbortSignal) => proactiveSuggestions(signal),
    saveProactiveSuggestions: (input: SaveProactiveSuggestionsInput, signal: AbortSignal) => proactiveSuggestions(signal, input),
    async runProactiveSuggestionsNow(signal: AbortSignal): Promise<void> {
      await api.runProactiveSuggestionsNow(signal, { body: {} });
    },
    /** Enqueues a message on an existing Router conversation or creates its Router on first send. */
    async sendInput(target: string | RecoveryInputTarget | CreateRouterInput, inputId: string, content: InputBlock[], signal: AbortSignal, replyTo?: ReplyTarget, deliveryMode?: "auto", mentions?: InputMentions, answer?: AssistantQuestionAnswer, inputOrigin?: ClientInputOrigin, matterId?: string): Promise<AssistantInputReply> {
      const destination = typeof target === "string" ? { routerConversationId: target }
        : "routerConversationId" in target ? target : { createRouter: target };
      const reply = await api.sendAssistantInput<AssistantInputReply>(signal, {
        body: await fromUser({
          ...destination,
          inputId,
          content,
          replyTo,
          deliveryMode,
          ...mentionPayload(mentions),
          ...(answer?.replyId ? { answerReplyId: answer.replyId } : {}),
          ...(answer?.optionId ? { answerOption: answer.optionId } : {}),
          ...(inputOrigin ? { inputOrigin } : {}),
          ...(matterId ? { matterId } : {}),
        }),
      });
      const queuedInput = reply.queuedInput;
      if (!reply.routerConversationId || !queuedInput ||
          queuedInput.threadId !== reply.routerConversationId || queuedInput.inputId !== inputId ||
          ("routerConversationId" in destination && reply.routerConversationId !== destination.routerConversationId) ||
          !["queued", "admitted", "steered", "canceled"].includes(queuedInput.state)) {
        throw new DokodClientError("Invalid Router input receipt", 200, "INVALID_RESPONSE", true);
      }
      return { routerConversationId: reply.routerConversationId, queuedInput: readQueuedInput(queuedInput) };
    },
    /** Steers the running Router Run with a new Web message. */
    async steer(runId: string, inputId: string, content: InputBlock[], signal: AbortSignal, replyTo?: ReplyTarget, mentions?: InputMentions, answer?: AssistantQuestionAnswer, matterId?: string): Promise<AssistantSteerReply> {
      return api.steerAssistantRun<AssistantSteerReply>(signal, {
        path: { runId },
        body: await fromUser({
          inputId,
          content,
          replyTo,
          ...mentionPayload(mentions),
          ...(answer?.replyId ? { answerReplyId: answer.replyId } : {}),
          ...(answer?.optionId ? { answerOption: answer.optionId } : {}),
          ...(matterId ? { matterId } : {}),
        }),
      });
    },
    /** Steers the running Router Run with a queued Web message. */
    steerQueuedInput(queuedInputId: string, expectedVersion: string, runId: string, signal: AbortSignal): Promise<AssistantSteerReply> {
      return api.steerAssistantRun<AssistantSteerReply>(signal, {
        path: { runId },
        body: {
          queuedInputId,
          expectedVersion,
        },
      });
    },
    home: async (
      signal: AbortSignal,
      pageSize: number = assistantHomeQueryDefaults.pageSize,
      maxBodyBytes: number = assistantHomeQueryDefaults.maxBodyBytes,
      routerConversationId?: string,
    ) =>
      readAssistantHome(await api.getAssistantHome(signal, { query: { pageSize, maxBodyBytes, routerConversationId }, timeoutMs: 10_000 })),
    /** The conversation's latest UnreadRecap, or null; never wakes a sandbox. */
    unreadRecap: async (routerConversationId: string, signal: AbortSignal) =>
      parseUnreadRecap(await api.getUnreadRecap(signal, { query: { routerConversationId } })),
    /** Closes that recap on every device; one written since stays. */
    async dismissUnreadRecap(routerConversationId: string, throughOrdinal: number, signal: AbortSignal) {
      await api.dismissUnreadRecap(signal, { body: { routerConversationId, throughOrdinal: String(throughOrdinal) } });
    },
    async initialize(profile: Partial<RouterExecutionTarget> | null | undefined, signal: AbortSignal) {
      const hasExplicitProfile = Boolean(
        profile?.computerId || profile?.agentKey || profile?.modelSourceId || profile?.model,
      );
      const body = hasExplicitProfile && profile ? profile : {};
      const saved = assistant(await api.initializeAssistant(signal, { body, timeoutMs: 15_000 }));
      if (!saved.mainRouterConversationId) throw new DokodClientError("Missing assistant Router", 200, "INVALID_RESPONSE", true);
      return saved;
    },
    /** Reads one active Router conversation, including one beyond the home snapshot's first page. */
    async activeRouter(routerConversationId: string, signal: AbortSignal) {
      return parseRouter(await api.getActiveRouterConversation(signal, { path: { routerConversationId } }));
    },
    async listRouters(status: "active" | "archived", signal: AbortSignal, after?: string, limit?: number) {
      const result = await api.listRouterConversations(signal, { query: { status, after, limit } });
      return { routers: parseRouters(result), nextAfter: result.nextAfter ?? "" };
    },
    /** Closes a side conversation. The main conversation refuses with `FAILED_PRECONDITION`; reset it with `resetMainRouter`. */
    async archiveRouter(routerConversationId: string, signal: AbortSignal) {
      await api.archiveRouterConversation(signal, { path: { routerConversationId }, body: {}, timeoutMs: 15_000 });
    },
    /** Resets the main conversation: the explicit counterpart of IM `/clear`. A side conversation refuses with `FAILED_PRECONDITION`. Returns the resulting Assistant snapshot. */
    async resetMainRouter(routerConversationId: string, signal: AbortSignal) {
      return assistant(await api.resetMainRouter(signal, { path: { routerConversationId }, body: {}, timeoutMs: 15_000 }));
    },
    /** Stops the Router conversation's active Run (if any) and every active unbound-topic Worker Run under it, matching IM `/stop`. */
    async stopRouter(routerConversationId: string, signal: AbortSignal): Promise<StopRouterConversationResult> {
      const data = await api.stopRouterConversation(signal, { path: { routerConversationId }, body: {}, timeoutMs: 15_000 });
      return {
        routerRunStopped: Boolean(data.routerRunStopped),
        routerRunId: data.routerRunId ?? "",
        stoppedWorkerThreadIds: Array.isArray(data.stoppedWorkerThreadIds)
          ? data.stoppedWorkerThreadIds.filter((id): id is string => typeof id === "string" && id.length > 0)
          : [],
      };
    },
    async originalPrompts(id: string, taskInputIds: readonly string[], signal: AbortSignal): Promise<Record<string, TaskOriginalPrompt>> {
      const data = await api.getTaskOriginalPrompts<{ prompts?: Record<string, TaskOriginalPrompt> }>(signal, {
        path: { threadId: id },
        body: { taskInputIds },
        timeoutMs: 10_000,
        readOnly: true,
      });
      return data.prompts ?? {};
    },
    guestSettings: (id: string, signal: AbortSignal) => guestSettings(id, signal),
    saveGuestSettings: (id: string, settings: GuestConversationSettings, signal: AbortSignal) =>
      guestSettings(id, signal, settings),
    guestParticipants: (id: string, signal: AbortSignal) =>
      api.listGuestParticipants<{ participants?: GuestParticipant[] }>(signal, {
        path: { threadId: id },
        timeoutMs: 10_000,
      }),
    state: async (signal: AbortSignal) => assistant(await api.getAssistant(signal)),
    /** Reads all unresolved formal questions and setup requests across the owner's strictly active Router conversations. */
    pendingItems: async (signal: AbortSignal): Promise<AssistantPendingItems> =>
      parseAssistantPendingItems(await api.listAssistantPendingItems(signal, { timeoutMs: 10_000 })),
    async replies(routerConversationId: string, signal: AbortSignal, after?: string, runIds?: readonly string[]) {
      const result = await api.listRouterReplies(signal, {
        query: { routerConversationId, ...(runIds?.length ? { runIds } : { limit: 50, after: after || undefined }) },
      });
      const replies = parseReplies(result);
      const toolSettledRunIds = parseToolSettledRunIds(result);
      const suppressedNativeReplyRunIds = parseSuppressedNativeReplyRunIds(result);
      const dispatchReceiptRunIds = parseDispatchReceiptRunIds(result);
      return { replies, toolSettledRunIds, suppressedNativeReplyRunIds, dispatchReceiptRunIds, nextCursor: result.nextCursor || replies.at(-1)?.cursor || after };
    },
    /** Explicitly dismisses a pending owner_decision question without sending an input or waking sandboxes. */
    async dismissQuestion(routerConversationId: string, replyId: string, signal: AbortSignal): Promise<AssistantReply> {
      const result = await api.dismissRouterQuestion(signal, {
        path: { routerConversationId, replyId },
        body: {},
        timeoutMs: 10_000,
      });
      return parseReply(result);
    },
    /** Reads one page of a Router conversation with its hydrated timeline references and Run work. */
    async routerConversation(
      routerConversationId: string,
      historyCursor: string | undefined,
      signal: AbortSignal,
      options?: boolean | ConversationReadOptions,
    ): Promise<RouterConversationPage> {
      const { summarizeTools, viewMode, pageSize, maxBodyBytes, newerCursor } =
        typeof options === "boolean" ? { summarizeTools: options } : options ?? {};
      return parseRouterConversationPage(
        await api.getRouterConversation(signal, {
          query: {
            routerConversationId,
            historyCursor: historyCursor || undefined,
            newerCursor: newerCursor || undefined,
            pageSize: pageSize ?? 50,
            viewMode: viewMode || undefined,
            summarizeTools: summarizeTools || undefined,
            maxBodyBytes: maxBodyBytes && maxBodyBytes > 0 ? maxBodyBytes : undefined,
          },
          timeoutMs: 10_000,
        }),
      );
    },
    /** Reads a context window around a target message in a Router conversation with hydrated references and Run work. */
    async routerMessageContext(
      routerConversationId: string,
      messageId: string,
      signal: AbortSignal,
      options?: boolean | MessageContextOptions,
    ): Promise<RouterConversationPage> {
      const { summarizeTools, viewMode, pageSize, maxBodyBytes, around, referenceKind, requestCardKind } =
        typeof options === "boolean" ? { summarizeTools: options } : options ?? {};
      return parseRouterConversationPage(
        await api.getRouterMessageContext(signal, {
          path: { messageId },
          query: {
            routerConversationId,
            pageSize,
            viewMode: viewMode || undefined,
            summarizeTools: summarizeTools || undefined,
            maxBodyBytes: maxBodyBytes && maxBodyBytes > 0 ? maxBodyBytes : undefined,
            around: around || undefined,
            referenceKind: referenceKind || undefined,
            requestCardKind: requestCardKind || undefined,
          },
          timeoutMs: 10_000,
        }),
      );
    },
    /** Batch-hydrates explicit Router timeline reference IDs and Run-scoped work. */
    async routerConversationContext(
      routerConversationId: string,
      scope: {
        readonly references?: readonly ConversationReference[];
        readonly runIds?: readonly string[];
        readonly inputIds?: readonly string[];
      },
      signal: AbortSignal,
    ): Promise<RouterConversationContext> {
      const references = scope.references ?? [];
      const runIds = scope.runIds ?? [];
      const inputIds = scope.inputIds ?? [];
      if (!references.length && !runIds.length && !inputIds.length) {
        return {
          replies: [],
          guestConversations: [],
          handoffs: [],
          runLinks: [],
          toolSettledRunIds: [],
          suppressedNativeReplyRunIds: [],
          dispatchReceiptRunIds: [],
          missingReferences: [],
          handoffsUnavailable: false,
          focusedMatterByInputId: {},
          matters: [],
          inputMattersByInputId: {},
          runMattersByRunId: {},
          taskMatterByThreadId: {},
        };
      }
      return parseRouterConversationContext(
        await api.batchRouterConversationContext(signal, {
          body: {
            routerConversationId,
            references: references.map((ref) => ({ refKind: ref.refKind, refId: ref.refId })),
            runIds: [...runIds],
            ...(inputIds.length ? { inputIds: [...inputIds] } : {}),
          },
          timeoutMs: 10_000,
          readOnly: true,
        }),
      );
    },
    /** Resolves Matter attribution for loaded Router inputs, Runs, and Tasks without waking sandboxes. */
    async matterAttribution(scope: MatterAttributionScope, signal: AbortSignal): Promise<MatterAttribution> {
      const inputIds = scope.inputIds ?? [];
      const runIds = scope.runIds ?? [];
      const taskThreadIds = scope.taskThreadIds ?? [];
      if (!inputIds.length && !runIds.length && !taskThreadIds.length) {
        return {
          matters: [],
          inputMattersByInputId: {},
          runMattersByRunId: {},
          taskMatterByThreadId: {},
        };
      }
      return parseMatterAttribution(
        await api.resolveMatterAttribution(signal, {
          body: {
            ...(inputIds.length ? { inputIds: [...inputIds] } : {}),
            ...(runIds.length ? { runIds: [...runIds] } : {}),
            ...(taskThreadIds.length ? { taskThreadIds: [...taskThreadIds] } : {}),
          },
          timeoutMs: 10_000,
          readOnly: true,
        }),
      );
    },
    /** Reads the handoffs of the named Router Runs and Tasks; a Router's whole history has no read. */
    async workSnapshot(routerConversationId: string, scope: AssistantWorkScope, signal: AbortSignal): Promise<AssistantWorkSnapshot> {
      const { runIds = [], taskThreadIds = [] } = scope;
      if (!runIds.length && !taskThreadIds.length) return { handoffs: [], runLinks: [] };
      return parseWorkSnapshot(await api.listHandoffs(signal, {
        path: { routerConversationId },
        query: {
          ...(runIds.length ? { runIds } : {}),
          ...(taskThreadIds.length ? { taskThreadIds } : {}),
        },
        timeoutMs: 10_000,
      }));
    },
    async workDetail(taskThreadId: string, signal: AbortSignal) {
      const result = await api.getThreadHandoff(signal, { path: { threadId: taskThreadId } });
      return result.handoff ? parseAgentHandoff(result.handoff) : undefined;
    },
    /** Locates the Task's latest Router message, or the one that sent `taskInputId`. */
    async locateWorkMessage(taskThreadId: string, signal: AbortSignal, taskInputId?: string): Promise<HandoffMessageLocation | null> {
      const result = await api.locateHandoffMessage(signal, {
        query: {
          taskThreadId,
          ...(taskInputId ? { taskInputId } : {}),
        },
        timeoutMs: 10_000,
      });
      return parseHandoffMessageLocation(result);
    },
  };
}
