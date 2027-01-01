import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { DokodTranscriptMessage } from "../../../shared/chat/conversation.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(){return '';}", shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { captureOpenedReadPosition, resolveAnchorChoicePosition, resolveUnseenChoices } = await import(
  "./unseenChoices.ts"
);

const resolveUnseenChoiceIds = (input: Parameters<typeof resolveUnseenChoices>[0]): readonly string[] =>
  resolveUnseenChoices(input).map((entry) => entry.id);

const reply = (
  ordinal: number,
  options?: { readonly runId?: string; readonly status?: string; readonly atMs?: number },
) =>
  ({
    id: `r${ordinal}`,
    threadId: "thread",
    runId: options?.runId ?? `run-${ordinal}`,
    ordinal: String(ordinal),
    role: "assistant",
    kind: "text",
    status: options?.status ?? "completed",
    createdAtUnixMs: String(options?.atMs ?? ordinal * 1_000),
  }) as unknown as DokodTranscriptMessage;

const routerReplyRef = (ordinal: number, refId: string) =>
  ({
    id: `ref-${ordinal}`,
    threadId: "thread",
    runId: `run-${ordinal}`,
    ordinal: String(ordinal),
    role: "assistant",
    kind: "reference",
    status: "completed",
    createdAtUnixMs: String(ordinal * 1_000),
    reference: { refKind: "router_reply", refId },
  }) as unknown as DokodTranscriptMessage;

describe("choices the reader has not seen", () => {
  it("tracks open choices unread on opening or arriving later, until seen", () => {
    const read = { lastReadOrdinal: 2, readOrdinalsAbove: [4] };
    const loaded = [reply(1), reply(2), reply(3), reply(4)];
    const messages = [...loaded, reply(5)];
    const openChoiceIds = [...messages.map((m) => m.id), "r3"];
    const opened = captureOpenedReadPosition(loaded, [], read);

    assert.deepEqual(
      resolveUnseenChoiceIds({ openChoiceIds, opened, messages, channelReplies: [], seenIds: new Set() }),
      ["r3", "r5"],
    );
    assert.deepEqual(
      resolveUnseenChoiceIds({ openChoiceIds, opened, messages, channelReplies: [], seenIds: new Set(["r3"]) }),
      ["r5"],
    );
  });

  it("excludes settled replies and channel replies already loaded on a first visit, even with later timestamps", () => {
    const loaded = [reply(1, { atMs: 1_000 })];
    const loadedChannels = [{ id: "channel-reply:c1", rawId: "c1", createdAtMs: 1_001 }];
    const opened = captureOpenedReadPosition(loaded, loadedChannels, null);

    const messages = [...loaded, reply(2, { atMs: 2_000 })];
    const channelReplies = [
      ...loadedChannels,
      { id: "channel-reply:c2", rawId: "c2", createdAtMs: 2_001 },
    ];
    assert.deepEqual(
      resolveUnseenChoiceIds({
        openChoiceIds: ["r1", "channel-reply:c1", "r2", "channel-reply:c2"],
        opened,
        messages,
        channelReplies,
        seenIds: new Set(),
      }),
      ["r2", "channel-reply:c2"],
    );
  });

  it("tracks choices arriving in a thread that was empty when opened", () => {
    const opened = captureOpenedReadPosition([], [], null);
    assert.deepEqual(
      resolveUnseenChoiceIds({
        openChoiceIds: ["r1", "channel-reply:c1"],
        opened,
        messages: [reply(1)],
        channelReplies: [{ id: "channel-reply:c1", rawId: "c1", runId: "run-1", createdAtMs: 1_001 }],
        seenIds: new Set(),
      }),
      ["r1", "channel-reply:c1"],
    );
  });

  it("tracks choices on a reply that was still streaming when opened on a first visit", () => {
    const streaming = reply(2, { status: "running" });
    const opened = captureOpenedReadPosition([reply(1), streaming], [], null);
    const settled = [reply(1), reply(2, { status: "completed" })];
    assert.deepEqual(
      resolveUnseenChoiceIds({
        openChoiceIds: ["r1", "r2"],
        opened,
        messages: settled,
        channelReplies: [],
        seenIds: new Set(),
      }),
      ["r2"],
    );
  });

  it("resolves channel replies on returning visits via router_reply ref, runId, or readThroughMs without oldestMs masking", () => {
    const pageAboveRead = [reply(10, { atMs: 10_000 })];
    const openedAbove = captureOpenedReadPosition(pageAboveRead, [], { lastReadOrdinal: 5, readOrdinalsAbove: [] });
    assert.deepEqual(
      resolveUnseenChoiceIds({
        openChoiceIds: ["channel-reply:between"],
        opened: openedAbove,
        messages: pageAboveRead,
        channelReplies: [{ id: "channel-reply:between", rawId: "between", createdAtMs: 7_000 }],
        seenIds: new Set(),
      }),
      ["channel-reply:between"],
    );

    const msgs = [reply(1), routerReplyRef(2, "old-ref"), routerReplyRef(3, "new-ref"), reply(4, { runId: "run-4" })];
    const opened = captureOpenedReadPosition(msgs, [], { lastReadOrdinal: 2, readOrdinalsAbove: [] });
    assert.deepEqual(
      resolveUnseenChoiceIds({
        openChoiceIds: [
          "channel-reply:old-ref",
          "channel-reply:new-ref",
          "channel-reply:run4",
          "channel-reply:old-time",
          "channel-reply:new-time",
        ],
        opened,
        messages: msgs,
        channelReplies: [
          { id: "channel-reply:old-ref", rawId: "old-ref", createdAtMs: 9_999 },
          { id: "channel-reply:new-ref", rawId: "new-ref", createdAtMs: 500 },
          { id: "channel-reply:run4", rawId: "run4", runId: "run-4", createdAtMs: 500 },
          { id: "channel-reply:old-time", rawId: "old-time", createdAtMs: 1_500 },
          { id: "channel-reply:new-time", rawId: "new-time", createdAtMs: 2_500 },
        ],
        seenIds: new Set(),
      }),
      ["channel-reply:new-time", "channel-reply:new-ref", "channel-reply:run4"],
    );
  });

  it("orders unseen choices by conversation display order rather than run-start order", () => {
    const opened = captureOpenedReadPosition([reply(10)], [], { lastReadOrdinal: 10, readOrdinalsAbove: [] });
    const messages = [
      reply(10),
      reply(21, { runId: "run-b", atMs: 21_000 }),
      reply(22, { runId: "run-a", atMs: 22_000 }),
    ];
    const channelReplies = [
      { id: "channel-reply:b-attach", rawId: "b-attach", runId: "run-b", createdAtMs: 21_500 },
    ];
    assert.deepEqual(
      resolveUnseenChoiceIds({
        openChoiceIds: ["r22", "r21", "channel-reply:b-attach"],
        opened,
        messages,
        channelReplies,
        seenIds: new Set(),
      }),
      ["r21", "channel-reply:b-attach", "r22"],
    );
  });

  it("reads router_reply references from rawMessages even when stripped from rendered messages", () => {
    const rawMessages = [reply(1), routerReplyRef(2, "old-ref"), routerReplyRef(3, "new-ref")];
    const renderedMessages = [reply(1)];
    const opened = captureOpenedReadPosition(renderedMessages, [], { lastReadOrdinal: 2, readOrdinalsAbove: [] }, rawMessages);
    assert.deepEqual(
      resolveUnseenChoiceIds({
        openChoiceIds: ["channel-reply:old-ref", "channel-reply:new-ref"],
        opened,
        messages: renderedMessages,
        rawMessages,
        channelReplies: [
          { id: "channel-reply:old-ref", rawId: "old-ref", createdAtMs: 9_999 },
          { id: "channel-reply:new-ref", rawId: "new-ref", createdAtMs: 500 },
        ],
        seenIds: new Set(),
      }),
      ["channel-reply:new-ref"],
    );
  });

  it("does not let a completed higher-ordinal tool message advance first-visit baseline past an earlier streaming reply", () => {
    const toolCall = {
      ...reply(6, { status: "completed" }),
      id: "tool-6",
      kind: "tool_call",
    } as unknown as DokodTranscriptMessage;
    const initial = [reply(1), reply(5, { status: "running" }), toolCall];
    const opened = captureOpenedReadPosition(initial, [], null, initial);
    assert.equal(opened.lastReadOrdinal, 1);
    const settled = [reply(1), reply(5, { status: "completed" }), toolCall];
    assert.deepEqual(
      resolveUnseenChoiceIds({
        openChoiceIds: ["r1", "r5"],
        opened,
        messages: settled,
        rawMessages: settled,
        channelReplies: [],
        seenIds: new Set(),
      }),
      ["r5"],
    );
  });

  it("resolves anchor positions for both regular messages and channel replies", () => {
    const messages = [reply(1, { runId: "run-1", atMs: 1_000 }), reply(2, { runId: "run-2", atMs: 3_000 })];
    const channelReplies = [
      { id: "channel-reply:on-run-1", rawId: "on-run-1", runId: "run-1", createdAtMs: 1_500 },
      { id: "channel-reply:between", rawId: "between", createdAtMs: 2_000 },
      { id: "channel-reply:tail", rawId: "tail", createdAtMs: 4_000 },
    ];
    assert.deepEqual(resolveAnchorChoicePosition("r2", messages, channelReplies), { index: 1, slot: 0 });
    assert.deepEqual(resolveAnchorChoicePosition("channel-reply:on-run-1", messages, channelReplies), { index: 0, slot: 1 });
    assert.deepEqual(resolveAnchorChoicePosition("channel-reply:between", messages, channelReplies), { index: 1, slot: -1 });
    assert.deepEqual(resolveAnchorChoicePosition("channel-reply:tail", messages, channelReplies), { index: 2, slot: 1 });
    assert.equal(resolveAnchorChoicePosition("missing", messages, channelReplies), null);
  });

  it("uses reference ordinal on first visit so lazily hydrated or paged-in historical channel choices stay read while newer live ones are unread", () => {
    const initial = [routerReplyRef(20, "hist-lazy"), reply(21)];
    // Simulate first visit where `hist-lazy` payload had not hydrated yet during captureOpenedReadPosition.
    const opened = captureOpenedReadPosition(initial, [], null, initial);
    assert.equal(opened.firstVisit, true);
    assert.equal(opened.lastReadOrdinal, 21);

    const afterScrollAndLive = [
      routerReplyRef(10, "older-paged"),
      routerReplyRef(20, "hist-lazy"),
      reply(21),
      routerReplyRef(25, "live-new"),
    ];
    assert.deepEqual(
      resolveUnseenChoiceIds({
        openChoiceIds: [
          "channel-reply:older-paged",
          "channel-reply:hist-lazy",
          "channel-reply:live-new",
        ],
        opened,
        messages: afterScrollAndLive,
        rawMessages: afterScrollAndLive,
        channelReplies: [
          { id: "channel-reply:older-paged", rawId: "older-paged", runId: "run-1", createdAtMs: 1_000 },
          { id: "channel-reply:hist-lazy", rawId: "hist-lazy", runId: "run-2", createdAtMs: 2_000 },
          { id: "channel-reply:live-new", rawId: "live-new", runId: "run-3", createdAtMs: 3_000 },
        ],
        seenIds: new Set(),
      }),
      ["channel-reply:live-new"],
    );
  });
});
