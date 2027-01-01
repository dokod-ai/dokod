import assert from "node:assert/strict";
import { it } from "node:test";
import "../../../../scripts/resolveTestModules.mjs";
import "../../../../scripts/transformTestTypes.mjs";
import type { ConversationMessage } from "./models.ts";
import type { PublishedReply } from "./publishedReplies.ts";

const {
  findRunsWithVisibleReplyOrActivity,
  indexRunDeliverableBodies,
  isLiveChannelReply,
  isRunDeliverableReply,
  prepareChannelReplies,
  projectBlockingConfirmations,
  projectInlineChoices,
  projectRequestCardAnchors,
  resolveChannelReplyArrivals,
  resolvePendingGuidanceReceipts,
  resolvePendingRequestRunIds,
} = await import("./threadRunAttachmentsProjection.ts");

const choiceBody = "Choose the next step.\n\n```choices\nContinue\nPause\n```";
const origin = "https://dokod.example";
const createdAt = "2026-12-24T12:00:00Z";

function reply(id: string, overrides: Partial<PublishedReply> = {}): PublishedReply {
  return { id, routerConversationId: "router-1", runId: `run-${id}`, kind: "text", origin: "connector", text: choiceBody, createdAt, ...overrides };
}

function prepare(
  channelReplies: readonly PublishedReply[],
  overrides: Partial<Parameters<typeof prepareChannelReplies>[0]> = {},
) {
  return prepareChannelReplies({
    channelReplies,
    channelReplyTaskLinks: new Map(),
    dialogueOnly: true,
    extractChoices: true,
    fallbackImageLabel: "Image",
    filterVisibleTaskLinks: (links) => links,
    origin,
    replyTaskTitles: {},
    resolveBubbleTaskStatuses: () => undefined,
    resolveSupersededTaskIds: () => undefined,
    resolvedRunTaskTitles: new Map(),
    runLinksByRunId: new Map(),
    runReportThreads: new Map(),
    threadId: "thread-1",
    threadIdByHandoffId: new Map(),
    ...overrides,
  });
}

it("dismisses choices with accepted input or an owner decision while keeping failed answers open", () => {
  const preparedChannelReplies = prepare(["answered", "failed", "owner", "queued"].map((id) => reply(id)));
  const answer = (id: string) => ({
    text: "Continue",
    replyTo: { target: { messageId: `channel-reply:${id}` } },
  });
  const result = projectInlineChoices({
    messages: [],
    preparedChannelReplies,
    isRouterConversation: true,
    ownerDecisionRunIds: new Set(["run-owner"]),
    pendingInputs: [
      { ...answer("answered"), status: "pending" },
      { ...answer("failed"), status: "failed" },
    ],
    queuedInputs: [{ ...answer("queued"), failureDetail: { code: "failed" } }],
  });
  assert.deepEqual(result.dismissed, new Set(["channel-reply:answered", "channel-reply:owner"]));
  assert.deepEqual(result.open, ["channel-reply:failed", "channel-reply:queued"]);
});

it("anchors each request card once using its first run, effective timestamp and positive ordinal", () => {
  const card = {
    kind: "request_card",
    runId: "run-1",
    requestCard: { cardKind: "connector", requestId: "req-1" },
    occurredAtUnixMs: "500",
    createdAtUnixMs: "200",
    ordinal: "8",
  } as const;
  const { entries } = projectRequestCardAnchors([
    card,
    { ...card, runId: "run-2" },
    { ...card, runId: "" },
    { ...card, runId: "run-3", requestCard: { cardKind: "connector", requestId: "req-2" }, occurredAtUnixMs: "", ordinal: "-1" },
  ], "thread-1", false);
  assert.deepEqual(entries, [
    { id: "request-card:connector:req-1", runId: "run-1", cardKind: "connector", requestId: "req-1", occurredAt: 500, anchorOrdinal: 8 },
    { id: "request-card:connector:req-2", runId: "run-3", cardKind: "connector", requestId: "req-2", occurredAt: 200, anchorOrdinal: 0 },
  ]);
});

