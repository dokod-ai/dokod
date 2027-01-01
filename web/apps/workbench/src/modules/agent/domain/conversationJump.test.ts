import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { it } from "node:test";
import type { DrawnTranscript } from "./conversationJump.ts";
import type { ConversationMessage } from "./models.ts";

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    nextResolve(
      specifier.endsWith("/requestCardAttachmentId") || specifier.endsWith("/messageContextTarget")
        ? `${specifier}.ts`
        : specifier,
      context,
    ),
});
const { resolveJumpDestination } = await import("./conversationJump.ts");
const {
  isDrawnOnlyTarget,
  matchesMessageContextTarget,
  parseMessageContextTarget,
  resolveRouterReplyTarget,
} = await import("../../../shared/chat/messageContextTarget.ts");

const reference = {
  id: "ref",
  runId: "run-ref-1",
  kind: "reference",
  reference: { refKind: "router_reply", refId: "r1" },
} as unknown as ConversationMessage;
const guestReference = {
  id: "ref-guest",
  kind: "reference",
  reference: { refKind: "guest_conversation", refId: "guest-1" },
} as unknown as ConversationMessage;
const card = {
  id: "card",
  runId: "run-card-1",
  kind: "request_card",
  requestCard: { cardKind: "connector", requestId: "c1" },
} as unknown as ConversationMessage;

function drawn(messages: string[], attachments: string[]): DrawnTranscript {
  return {
    loadedMessages: [reference, guestReference, card],
    hasMessage: (id) => messages.includes(id),
    hasAttachment: (id) => attachments.includes(id),
  };
}

it("finds a drawn message or attachment by its own ID", () => {
  assert.deepEqual(resolveJumpDestination("m1", drawn(["m1"], [])), { kind: "message", id: "m1" });
  assert.deepEqual(resolveJumpDestination("ask", drawn([], ["ask"])), { kind: "attachment", id: "ask" });
  assert.equal(resolveJumpDestination("m2", drawn(["m1"], [])), null);
});

it("follows a message to the inline reference row, reply, question or card drawn in its place", () => {
  const attachment = (id: string) => ({ kind: "attachment", id });
  assert.deepEqual(resolveJumpDestination("ref", drawn(["ref"], [])), { kind: "message", id: "ref" });
  assert.deepEqual(resolveJumpDestination("channel-reply:r1", drawn(["ref"], [])), { kind: "message", id: "ref" });
  assert.deepEqual(resolveJumpDestination("question:r1", drawn(["ref"], [])), { kind: "message", id: "ref" });
  assert.deepEqual(resolveJumpDestination("ref-guest", drawn(["ref-guest"], [])), { kind: "message", id: "ref-guest" });
  assert.deepEqual(resolveJumpDestination("ref", drawn([], ["channel-reply:r1"])), attachment("channel-reply:r1"));
  assert.deepEqual(resolveJumpDestination("ref", drawn([], ["question:r1"])), attachment("question:r1"));
  assert.deepEqual(
    resolveJumpDestination("card", drawn([], ["request-card:connector:c1"])),
    attachment("request-card:connector:c1"),
  );
  assert.equal(resolveJumpDestination("ref", drawn([], [])), null, "not drawn yet");
});

it("parses channel replies, historical questions, and request cards as server-locatable anchors", () => {
  assert.deepEqual(parseMessageContextTarget("channel-reply:r1"), {
    kind: "reference",
    referenceKind: "router_reply",
    refId: "r1",
  });
  assert.deepEqual(parseMessageContextTarget("question:q1"), {
    kind: "reference",
    referenceKind: "router_reply",
    refId: "q1",
  });
  assert.deepEqual(parseMessageContextTarget("request-card:connector:c1"), {
    kind: "request_card",
    requestCardKind: "connector",
    requestId: "c1",
  });
  assert.deepEqual(parseMessageContextTarget("m1"), { kind: "message", messageId: "m1" });

  assert.equal(isDrawnOnlyTarget("channel-reply:r1"), false);
  assert.equal(isDrawnOnlyTarget("question:q1"), false);
  assert.equal(isDrawnOnlyTarget("request-card:connector:c1"), false);
  assert.equal(isDrawnOnlyTarget("guest-conversation:g1"), true);
  assert.equal(isDrawnOnlyTarget("proactive-suggestion:p1"), true);
  assert.equal(isDrawnOnlyTarget("deliverables:run-1"), true);
  assert.equal(isDrawnOnlyTarget("dispatch:h1"), true);
  assert.equal(isDrawnOnlyTarget("channel-reply:"), true);

  assert.equal(matchesMessageContextTarget(reference, parseMessageContextTarget("channel-reply:r1")), true);
  assert.equal(matchesMessageContextTarget(reference, parseMessageContextTarget("question:r1")), true);
  assert.equal(matchesMessageContextTarget(card, parseMessageContextTarget("request-card:connector:c1")), true);
  assert.deepEqual(resolveRouterReplyTarget([reference, card], "channel-reply:r1"), {
    runId: "run-ref-1",
    replyId: "r1",
  });
  assert.deepEqual(resolveRouterReplyTarget([reference, card], "ref"), {
    runId: "run-ref-1",
    replyId: "r1",
  });
  assert.equal(resolveRouterReplyTarget([reference, card], "card"), undefined);
});
