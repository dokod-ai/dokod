import type { MatterMilestone } from "@dokod/sdk";
import type { PendingSetupRequest, PendingSetupRequestKind, RouterReply } from "../contract";
import type { AgentHandoff, RouterRunTaskLink } from "../../handoffs/contract";
import type { DokodTranslateFn } from "../../../i18n";
import { createMessageQuoteMention, MESSAGE_QUOTE_MAX_TEXT } from "../../agent/domain/messageQuoteMentions";
import { requestCardAttachmentId } from "../../../shared/chat/requestCardAttachmentId";
import { plainQuestionSummary, questionCardQuote, questionCardQuoteLabels } from "./questionBinding";

export const NEEDS_YOU_CAP = 5;

export interface NeedsYouQuestionItem {
  readonly kind: "question";
  readonly routerConversationId: string;
  readonly replyId: string;
  readonly runId: string;
  readonly referenceMessageId?: string;
  readonly attachmentId: string;
  /** The question itself, or the whole prompt on one line when it opens with none. */
  readonly prompt: string;
  /** Full reply fact behind `prompt`, for the hover card and quoting. */
  readonly reply?: RouterReply;
  readonly taskThreadId?: string;
  readonly dismissible: boolean;
  readonly timestamp: string;
}

export interface NeedsYouSetupRequestItem {
  readonly kind: "setup-request";
  readonly setupKind: PendingSetupRequestKind;
  readonly routerConversationId: string;
  readonly requestId: string;
  readonly runId: string;
  readonly referenceMessageId?: string;
  readonly attachmentId: string;
  readonly taskThreadId?: string;
  readonly dismissible: true;
  readonly timestamp: string;
  readonly variableNames?: readonly string[];
  readonly connectorKey?: string;
  readonly connectorQuery?: string;
  readonly serverName?: string;
  readonly serverUrl?: string;
  readonly requiredScopes?: readonly string[];
  readonly signInUrl?: string;
}

export type NeedsYouItem = NeedsYouQuestionItem | NeedsYouSetupRequestItem;

export interface NeedsYouRouterPendingGroup {
  readonly routerConversationId: string;
  readonly pendingQuestions: readonly RouterReply[];
  readonly pendingSetupRequests?: readonly PendingSetupRequest[];
  readonly locallyAnsweredReplyIds?: readonly string[];
  readonly handoffs?: readonly AgentHandoff[];
  readonly runLinks?: readonly RouterRunTaskLink[];
}

/**
 * Task a pending question belongs to, from recorded facts only: the reply's own
 * task, its handoff, or the single task whose report or question started its run.
 */
function resolveQuestionTaskThreadId(
  reply: RouterReply,
  group: NeedsYouRouterPendingGroup,
): string {
  if (reply.taskThreadId) return reply.taskThreadId;
  if (reply.handoffId) {
    const handoff = group.handoffs?.find((item) => item.handoffId === reply.handoffId);
    if (handoff?.taskThreadId) return handoff.taskThreadId;
  }
  if (!reply.runId) return "";
  const linked = new Set<string>();
  for (const link of group.runLinks ?? []) {
    if (link.routerRunId === reply.runId && link.relation !== "dispatch" && link.taskThreadId) {
      linked.add(link.taskThreadId);
    }
  }
  return linked.size === 1 ? [...linked][0]! : "";
}

/** A Router thread shares its conversation's ID, so any other source is the Task that raised the request. */
function resolveSetupTaskThreadId(req: PendingSetupRequest): string {
  const id = req.sourceThreadId;
  return id && id !== req.routerConversationId ? id : "";
}

export function questionAttachmentId(replyId: string): string {
  return `question:${replyId}`;
}

export function setupRequestKey(kind: PendingSetupRequestKind, requestId: string): string {
  return `${kind}:${requestId}`;
}

export function setupRequestAttachmentId(kind: PendingSetupRequestKind, requestId: string): string {
  return requestCardAttachmentId(kind, requestId);
}

function parseTimestampMs(value: string | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Projects the unified "Needs you" list from authoritative cross-page Router
 * domain facts (`pendingQuestions` + `pendingSetupRequests`).
 *
 * All presentation concerns (localized copy, dismissibility, DOM attachment
 * target) are derived here on the client rather than carried on the wire.
 * Items are ordered newest-first and deduplicated by canonical domain ID.
 */
export function selectNeedsYouItems(input: {
  readonly routerGroups: readonly NeedsYouRouterPendingGroup[];
  readonly directSetupRequests?: readonly PendingSetupRequest[];
  readonly locallySettledSetupKeys?: ReadonlySet<string>;
}): readonly NeedsYouItem[] {
  const seenReplyIds = new Set<string>();
  const seenSetupKeys = new Set<string>();
  const candidates: {
    readonly item: NeedsYouItem;
    readonly atMs: number;
    readonly order: number;
  }[] = [];
  let order = 0;

  for (const group of input.routerGroups) {
    const convId = group.routerConversationId;
    if (!convId) continue;

    if (group.pendingQuestions.length > 0) {
      const answered = group.locallyAnsweredReplyIds?.length
        ? new Set(group.locallyAnsweredReplyIds)
        : null;

      for (const reply of group.pendingQuestions) {
        const q = reply.question;
        if (!reply.id || !q?.pending || q.kind === "quick_reply") continue;
        if (answered?.has(reply.id) || seenReplyIds.has(reply.id)) continue;
        seenReplyIds.add(reply.id);
        const prompt = plainQuestionSummary(q.title?.trim() || q.prompt) || q.prompt.trim();
        if (!prompt) continue;
        const attachmentId = questionAttachmentId(reply.id);
        const taskThreadId = resolveQuestionTaskThreadId(reply, group);
        candidates.push({
          item: {
            kind: "question",
            routerConversationId: reply.routerConversationId || convId,
            replyId: reply.id,
            runId: reply.runId ?? "",
            ...(reply.referenceMessageId ? { referenceMessageId: reply.referenceMessageId } : {}),
            attachmentId,
            prompt,
            reply,
            ...(taskThreadId ? { taskThreadId } : {}),
            dismissible: q.kind === "owner_decision",
            timestamp: reply.createdAt ?? "",
          },
          atMs: parseTimestampMs(reply.createdAt),
          order: order++,
        });
      }
    }

    const setupRequests = group.pendingSetupRequests ?? [];
    for (const req of setupRequests) {
      if (!req.requestId) continue;
      const dedupKey = setupRequestKey(req.kind, req.requestId);
      if (seenSetupKeys.has(dedupKey) || input.locallySettledSetupKeys?.has(dedupKey)) {
        continue;
      }
      seenSetupKeys.add(dedupKey);
      const attachmentId = setupRequestAttachmentId(req.kind, req.requestId);
      const taskThreadId = resolveSetupTaskThreadId(req);
      candidates.push({
        item: {
          kind: "setup-request",
          setupKind: req.kind,
          routerConversationId: req.routerConversationId || convId,
          requestId: req.requestId,
          runId: req.runId ?? "",
          ...(req.referenceMessageId ? { referenceMessageId: req.referenceMessageId } : {}),
          attachmentId,
          ...(taskThreadId ? { taskThreadId } : {}),
          dismissible: true,
          timestamp: req.createdAt ?? "",
          ...(req.variableNames?.length ? { variableNames: req.variableNames } : {}),
          ...(req.connectorKey ? { connectorKey: req.connectorKey } : {}),
          ...(req.connectorQuery ? { connectorQuery: req.connectorQuery } : {}),
          ...(req.serverName ? { serverName: req.serverName } : {}),
          ...(req.serverUrl ? { serverUrl: req.serverUrl } : {}),
          ...(req.requiredScopes?.length ? { requiredScopes: req.requiredScopes } : {}),
          ...(req.signInUrl ? { signInUrl: req.signInUrl } : {}),
        },
        atMs: parseTimestampMs(req.createdAt),
        order: order++,
      });
    }
  }

  for (const req of input.directSetupRequests ?? []) {
    if (!req.requestId || !req.sourceThreadId) continue;
    const dedupKey = setupRequestKey(req.kind, req.requestId);
    if (seenSetupKeys.has(dedupKey) || input.locallySettledSetupKeys?.has(dedupKey)) {
      continue;
    }
    seenSetupKeys.add(dedupKey);
    const attachmentId = setupRequestAttachmentId(req.kind, req.requestId);
    candidates.push({
      item: {
        kind: "setup-request",
        setupKind: req.kind,
        routerConversationId: "",
        requestId: req.requestId,
        runId: req.runId ?? "",
        ...(req.referenceMessageId ? { referenceMessageId: req.referenceMessageId } : {}),
        attachmentId,
        taskThreadId: req.sourceThreadId,
        dismissible: true,
        timestamp: req.createdAt ?? "",
        ...(req.variableNames?.length ? { variableNames: req.variableNames } : {}),
        ...(req.connectorKey ? { connectorKey: req.connectorKey } : {}),
        ...(req.connectorQuery ? { connectorQuery: req.connectorQuery } : {}),
        ...(req.serverName ? { serverName: req.serverName } : {}),
        ...(req.serverUrl ? { serverUrl: req.serverUrl } : {}),
        ...(req.requiredScopes?.length ? { requiredScopes: req.requiredScopes } : {}),
        ...(req.signInUrl ? { signInUrl: req.signInUrl } : {}),
      },
      atMs: parseTimestampMs(req.createdAt),
      order: order++,
    });
  }

  if (candidates.length === 0) return [];
  candidates.sort((a, b) => {
    if (a.atMs !== b.atMs) return b.atMs - a.atMs;
    return b.order - a.order;
  });
  return candidates.map((c) => c.item);
}

export function needsYouRowKey(item: NeedsYouItem): string {
  return `needs-you:${item.attachmentId}`;
}

/** The items that do not belong to `matter`, going by its Tasks, its questions and the Runs behind its progress. */
export function needsYouOutsideMatter(
  items: readonly NeedsYouItem[],
  matter: {
    readonly taskThreadIds: readonly string[];
    readonly milestones: readonly Pick<MatterMilestone, "id" | "kind" | "sourceRunId">[];
  },
): readonly NeedsYouItem[] {
  const taskIds = new Set(matter.taskThreadIds);
  const questionIds = new Set<string>();
  const runIds = new Set<string>();
  for (const milestone of matter.milestones) {
    if (milestone.kind === "owner_decision") questionIds.add(milestone.id);
    if (milestone.sourceRunId) runIds.add(milestone.sourceRunId);
  }
  return items.filter((item) => {
    if (item.taskThreadId) return !taskIds.has(item.taskThreadId);
    return item.kind === "question" ? !questionIds.has(item.replyId) : !runIds.has(item.runId);
  });
}

export type NeedsYouTranslate = (key: string, params?: Record<string, string | number>) => string;

/** Derives localized display copy for a Needs you item from its objective domain facts. */
export function formatNeedsYouItemTitle(item: NeedsYouItem, t: NeedsYouTranslate): string {
  if (item.kind === "question") {
    return item.prompt;
  }
  if (item.setupKind === "environment_variable") {
    const names = item.variableNames ?? [];
    if (names.length === 1) {
      return t("assistant.needsYou.setupEnvSingle", { name: names[0]! });
    }
    if (names.length > 1) {
      return t("assistant.needsYou.setupEnvMultiple", { name: names[0]!, count: names.length });
    }
    return t("assistant.needsYou.setupEnvFallback");
  }
  if (item.setupKind === "browser_sign_in") {
    const site = URL.canParse(item.signInUrl ?? "") ? new URL(item.signInUrl!).host : "";
    return t("common.browserSignIn.title", { site });
  }
  if (item.setupKind === "connector") {
    const target = item.connectorKey || item.connectorQuery;
    const isStepUp = Boolean(item.requiredScopes?.length);
    if (target) {
      return isStepUp
        ? t("assistant.needsYou.setupConnectorStepUp", { name: target })
        : t("assistant.needsYou.setupConnector", { name: target });
    }
    return isStepUp
      ? t("assistant.needsYou.setupConnectorStepUpFallback")
      : t("assistant.needsYou.setupConnectorFallback");
  }
  const serverTarget = item.serverName || item.serverUrl;
  const isStepUp = Boolean(item.requiredScopes?.length);
  if (serverTarget) {
    return isStepUp
      ? t("assistant.needsYou.setupCustomMcpStepUp", { name: serverTarget })
      : t("assistant.needsYou.setupCustomMcp", { name: serverTarget });
  }
  return isStepUp
    ? t("assistant.needsYou.setupCustomMcpStepUpFallback")
    : t("assistant.needsYou.setupCustomMcpFallback");
}

/** Composer quote of an item, pointing back at its card in the conversation. A question brings its background and options. */
export function buildNeedsYouItemQuote(item: NeedsYouItem, t: DokodTranslateFn): string {
  if (!item.routerConversationId) return "";
  const question = item.kind === "question" ? item.reply?.question : undefined;
  const text =
    (question && questionCardQuote({ question, labels: questionCardQuoteLabels(t) })) ||
    formatNeedsYouItemTitle(item, t);
  const mentionId = `needs-you-${item.attachmentId.replace(/[^a-zA-Z0-9_-]+/gu, "-")}`;
  return createMessageQuoteMention(
    {
      messageId: (item.kind === "setup-request" && item.referenceMessageId) || item.attachmentId,
      role: "assistant",
      text: text.slice(0, MESSAGE_QUOTE_MAX_TEXT),
      scope: "message",
    },
    mentionId,
  );
}

export interface NeedsYouFoldResult {
  readonly visible: readonly NeedsYouItem[];
  readonly hiddenCount: number;
  readonly canExpand: boolean;
}

/**
 * Folds overflow rows past `cap` (default 5), avoiding a "Show 1 more" footer
 * when only a single extra item would be hidden.
 */
export function foldNeedsYouItems(
  items: readonly NeedsYouItem[],
  options: { readonly expanded: boolean; readonly cap?: number },
): NeedsYouFoldResult {
  if (items.length === 0) {
    return { visible: [], hiddenCount: 0, canExpand: false };
  }
  const cap = Math.max(1, options.cap ?? NEEDS_YOU_CAP);
  const canExpand = items.length > cap + 1;
  if (!canExpand || options.expanded) {
    return { visible: items, hiddenCount: 0, canExpand };
  }
  return {
    visible: items.slice(0, cap),
    hiddenCount: items.length - cap,
    canExpand: true,
  };
}
