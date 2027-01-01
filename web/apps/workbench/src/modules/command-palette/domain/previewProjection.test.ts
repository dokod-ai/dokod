import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AssistantReply, ConversationMessage, RouterConversationPage } from "@dokod/sdk";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../i18n" || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../agent/contract" && context.parentURL?.startsWith("file:")) {
      const target = new URL("../../agent/domain/publishedReplies.ts", context.parentURL);
      return { url: pathToFileURL(fileURLToPath(target)).href, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { projectPalettePreview, resolvePreviewPayloadTitle } = await import("./previewProjection.ts");

function makeMessage(overrides: Partial<ConversationMessage> & { id: string }): ConversationMessage {
  return {
    threadId: "router-1",
    runId: "run-1",
    ordinal: "1",
    version: "1",
    role: "assistant",
    kind: "text",
    status: "completed",
    createdAtUnixMs: "1000",
    updatedAtUnixMs: "1000",
    ...overrides,
  } as ConversationMessage;
}

function makeReply(overrides: Partial<AssistantReply> & { id: string }): AssistantReply {
  return {
    routerConversationId: "router-1",
    runId: "run-1",
    kind: "reply",
    origin: "explicit_reply",
    channel: "feishu",
    runInputChannels: ["feishu"],
    text: "browser use 找 @张三",
    createdAt: "2026-12-24T04:08:00Z",
    ...overrides,
  } as AssistantReply;
}

function makeRouterPage(overrides: Partial<RouterConversationPage> = {}): RouterConversationPage {
  return {
    conversation: {
      thread: {
        id: "router-1",
        title: "Untitled thread",
        agentKey: "claude-code",
        origin: "router",
        status: "open",
      },
      runs: [
        { run: { id: "run-1", threadId: "router-1", order: "1", state: "completed" } },
      ],
      messages: [
        makeMessage({
          id: "msg-user-1",
          ordinal: "1",
          role: "user",
          kind: "text",
          textBody: { text: "考你一个，browser use 找谁" },
        }),
        makeMessage({
          id: "ref:router_reply:rep-1",
          ordinal: "2",
          role: "system",
          kind: "reference",
          reference: { refKind: "router_reply", refId: "rep-1" },
        }),
        makeMessage({
          id: "msg-done-1",
          ordinal: "3",
          role: "assistant",
          kind: "text",
          textBody: { text: "Done." },
          semantics: { userVisibleAssistantResponse: true },
        }),
      ],
      interactions: [],
      queuedInputs: [],
      changeCursor: "3",
      hasMore: false,
    },
    context: {
      replies: [makeReply({ id: "rep-1", runId: "run-1", text: "browser use 找 @张三" })],
      guestConversations: [],
      handoffs: [],
      runLinks: [],
      toolSettledRunIds: [],
      suppressedNativeReplyRunIds: ["run-1"],
      dispatchReceiptRunIds: [],
      missingReferences: [],
      handoffsUnavailable: false,
    },
    ...overrides,
  } as unknown as RouterConversationPage;
}

describe("projectPalettePreview", () => {
  it("hides suppressed Done. closing text and projects published IM channel replies at their reference ordinal", () => {
    const projected = projectPalettePreview({ kind: "router", page: makeRouterPage() });
    assert.ok(projected);
    assert.equal(projected.isRouter, true);
    assert.deepEqual(
      projected.conversation.messages.map((m) => m.id),
      ["msg-user-1", "ref:router_reply:rep-1"],
    );
    const ref = projected.references.get("ref:router_reply:rep-1");
    assert.deepEqual(ref, { kind: "reply", markdown: "browser use 找 @张三" });
  });

  it("shows an ended call as a call, not as an answer", () => {
    const base = makeRouterPage();
    const call = { durationSeconds: 95, summary: "你查了没上线的改动。", summarizing: false };
    const reply = makeReply({ id: "rep-1", runId: "", channel: "web", voiceCall: call });
    const projected = projectPalettePreview({
      kind: "router",
      page: { ...base, context: { ...base.context, replies: [reply] } },
    });
    assert.deepEqual(projected?.references.get("ref:router_reply:rep-1"), {
      kind: "voice-call",
      call,
      createdAt: reply.createdAt,
    });
  });

  it("keeps native assistant reply on Web runs not listed in suppressedNativeReplyRunIds", () => {
    const page = makeRouterPage({
      context: {
        ...makeRouterPage().context,
        replies: [],
        suppressedNativeReplyRunIds: [],
      },
    });
    const projected = projectPalettePreview({ kind: "router", page });
    assert.ok(projected);
    assert.deepEqual(
      projected.conversation.messages.map((m) => m.id),
      ["msg-user-1", "msg-done-1"],
    );
  });

  it("follows single-track ordinal timeline and never re-inserts off-page replies on cross-page Run cuts", () => {
    const base = makeRouterPage();
    const runId = "run-304";
    const fullRunMessages = [
      makeMessage({ id: "u-1161", runId, ordinal: "1161", role: "user", kind: "text", textBody: { text: "只有v4 吗" } }),
      makeMessage({ id: "ref-1163", runId, ordinal: "1163", role: "system", kind: "reference", reference: { refKind: "router_reply", refId: "reply-A" } }),
      makeMessage({ id: "u-1165", runId, ordinal: "1165", role: "user", kind: "text", textBody: { text: "访问 iplark" } }),
      makeMessage({ id: "a-1166", runId, ordinal: "1166", role: "assistant", kind: "text", textBody: { text: "Done." }, semantics: { userVisibleAssistantResponse: true } }),
      makeMessage({ id: "ref-1170", runId, ordinal: "1170", role: "system", kind: "reference", reference: { refKind: "router_reply", refId: "reply-B" } }),
      makeMessage({ id: "a-1171", runId, ordinal: "1171", role: "assistant", kind: "text", textBody: { text: "Done." }, semantics: { userVisibleAssistantResponse: true } }),
    ];
    const replies = [
      makeReply({ id: "reply-A", runId, text: "只有 IPv4" }),
      makeReply({ id: "reply-B", runId, text: "已打开 iplark" }),
    ];
    const cutAt1165 = projectPalettePreview({
      kind: "router",
      page: makeRouterPage({
        conversation: { ...base.conversation, runs: [{ run: { id: runId, threadId: "router-1", order: "1", state: "completed" } }], messages: fullRunMessages.slice(2) },
        context: { ...base.context, replies, suppressedNativeReplyRunIds: [runId] },
      }),
    });
    assert.ok(cutAt1165);
    assert.deepEqual(cutAt1165.conversation.messages.map((m) => m.id), ["u-1165", "ref-1170"]);

    const cutAt1171 = projectPalettePreview({
      kind: "router",
      page: makeRouterPage({
        conversation: { ...base.conversation, runs: [{ run: { id: runId, threadId: "router-1", order: "1", state: "completed" } }], messages: fullRunMessages.slice(5) },
        context: { ...base.context, replies, suppressedNativeReplyRunIds: [runId] },
      }),
    });
    assert.ok(cutAt1171);
    assert.deepEqual(cutAt1171.conversation.messages.map((m) => m.id), []);
  });

  it("projects read-only questions, guest conversations, and missing references without dropping them", () => {
    const base = makeRouterPage();
    const page = makeRouterPage({
      conversation: {
        ...base.conversation,
        messages: [
          makeMessage({
            id: "ref:router_reply:q-1",
            ordinal: "1",
            runId: "",
            role: "system",
            kind: "reference",
            reference: { refKind: "router_reply", refId: "q-1" },
          }),
          makeMessage({
            id: "ref:guest_conversation:g-1",
            ordinal: "2",
            runId: "",
            role: "system",
            kind: "reference",
            reference: { refKind: "guest_conversation", refId: "g-1" },
          }),
          makeMessage({
            id: "ref:router_reply:gone-1",
            ordinal: "3",
            runId: "",
            role: "system",
            kind: "reference",
            reference: { refKind: "router_reply", refId: "gone-1" },
          }),
        ],
      },
      context: {
        ...base.context,
        replies: [
          makeReply({
            id: "q-1",
            runId: "",
            kind: "question",
            origin: "question",
            text: "Approve deploy?",
            question: { prompt: "Approve deploy?", answerText: "Yes", pending: false } as AssistantReply["question"],
          }),
        ],
        guestConversations: [
          {
            threadId: "g-1",
            chatName: "Guest thread with Alice",
            displayName: "Alice",
            senderId: "u-1",
            channel: "feishu",
            createdAt: "2026-12-24T04:08:00Z",
          },
        ],
        missingReferences: [{ refKind: "router_reply", refId: "gone-1" }],
      },
    });

    const projected = projectPalettePreview({ kind: "router", page });
    assert.ok(projected);
    assert.deepEqual(
      projected.conversation.messages.map((m) => m.id),
      ["ref:router_reply:q-1", "ref:guest_conversation:g-1", "ref:router_reply:gone-1"],
    );
    assert.deepEqual(projected.references.get("ref:router_reply:q-1"), {
      kind: "question",
      prompt: "Approve deploy?",
      answer: "Yes",
    });
    assert.deepEqual(projected.references.get("ref:guest_conversation:g-1"), {
      kind: "guest",
      title: "Guest thread with Alice",
      channel: "feishu",
    });
    assert.deepEqual(projected.references.get("ref:router_reply:gone-1"), {
      kind: "missing",
    });
  });

  it("resolves empty-title Router main preview header to Main chat without affecting side chats, Tasks, or custom titles", () => {
    const labels = {
      mainConversationLabel: "Main chat",
      untitledLabel: "Untitled thread",
    };

    const untitledMain = makeRouterPage();
    untitledMain.conversation.thread.id = "rc-main";
    untitledMain.conversation.thread.title = "   ";
    assert.equal(
      resolvePreviewPayloadTitle(
        { kind: "router", page: untitledMain },
        { ...labels, mainRouterConversationId: "rc-main" },
      ),
      "Main chat",
    );

    const titledMain = makeRouterPage();
    titledMain.conversation.thread.id = "rc-main";
    titledMain.conversation.thread.title = "Custom Main Title";
    assert.equal(
      resolvePreviewPayloadTitle(
        { kind: "router", page: titledMain },
        { ...labels, mainRouterConversationId: "rc-main" },
      ),
      "Custom Main Title",
    );

    const untitledSide = makeRouterPage();
    untitledSide.conversation.thread.id = "rc-side";
    untitledSide.conversation.thread.title = "";
    assert.equal(
      resolvePreviewPayloadTitle(
        { kind: "router", page: untitledSide },
        { ...labels, mainRouterConversationId: "rc-main" },
      ),
      "Untitled thread",
    );

    assert.equal(
      resolvePreviewPayloadTitle(
        {
          kind: "thread",
          snapshot: {
            thread: { id: "task-1", title: "", agentKey: "claude-code", origin: "task", status: "open" },
            runs: [],
            messages: [],
          },
        },
        { ...labels, mainRouterConversationId: "rc-main" },
      ),
      "Untitled thread",
    );
  });

  it("projects structured question title, background, and options without flattening details", () => {
    const base = makeRouterPage();
    const page = makeRouterPage({
      conversation: {
        ...base.conversation,
        messages: [
          makeMessage({
            id: "ref:router_reply:q-struct",
            ordinal: "1",
            runId: "",
            role: "system",
            kind: "reference",
            reference: { refKind: "router_reply", refId: "q-struct" },
          }),
        ],
      },
      context: {
        ...base.context,
        replies: [
          makeReply({
            id: "q-struct",
            runId: "",
            kind: "question",
            origin: "question",
            text: "Ship v2.4?\n\nStaging is green.\n\nLong folded details.",
            question: {
              title: "Ship v2.4?",
              background: "Staging is green.",
              details: "Long folded details.",
              prompt: "Ship v2.4?\n\nStaging is green.\n\nLong folded details.",
              options: [
                { id: "ship", label: "Ship now", description: "Live in 5 min", recommended: true },
                { id: "hold", label: "Hold" },
              ],
              pending: true,
            } as AssistantReply["question"],
          }),
        ],
      },
    });

    const projected = projectPalettePreview({ kind: "router", page });
    assert.ok(projected);
    assert.deepEqual(projected.references.get("ref:router_reply:q-struct"), {
      kind: "question",
      title: "Ship v2.4?",
      prompt: "Staging is green.",
      options: [
        { id: "ship", label: "Ship now", description: "Live in 5 min", recommended: true },
        { id: "hold", label: "Hold" },
      ],
    });
  });

  it("projects delegated subtask request cards for archived and open Task previews", () => {
    const projectedArchived = projectPalettePreview({
      kind: "thread",
      snapshot: {
        thread: { id: "task-arch", title: "Archived review", agentKey: "codex", origin: "task", status: "closed" },
        runs: [{ run: { id: "run-1", threadId: "task-arch", order: "1", state: "completed" } }],
        messages: [
          makeMessage({
            id: "u-1",
            threadId: "task-arch",
            runId: "run-1",
            ordinal: "1",
            role: "user",
            kind: "text",
            textBody: { text: "Audit the API" },
          }),
          makeMessage({
            id: "rc-sub-1",
            threadId: "task-arch",
            runId: "run-1",
            ordinal: "2",
            role: "system",
            kind: "request_card",
            requestCard: { cardKind: "subtask", requestId: "child-1" },
          }),
          makeMessage({
            id: "rc-other",
            threadId: "task-arch",
            runId: "run-1",
            ordinal: "3",
            role: "system",
            kind: "request_card",
            requestCard: { cardKind: "connector", requestId: "conn-1" },
          }),
        ],
      },
    });

    assert.ok(projectedArchived);
    assert.equal(projectedArchived.isRouter, false);
    assert.equal(projectedArchived.readOnly, false);
    assert.deepEqual(
      projectedArchived.conversation.messages.map((m) => m.id),
      ["u-1"],
    );
    assert.deepEqual(
      projectedArchived.subtaskCards.map((c) => ({
        id: c.id,
        runId: c.runId,
        requestId: c.requestId,
        anchorOrdinal: c.anchorOrdinal,
      })),
      [{ id: "request-card:subtask:child-1", runId: "run-1", requestId: "child-1", anchorOrdinal: 2 }],
    );

    const projectedReadOnly = projectPalettePreview({
      kind: "thread",
      snapshot: {
        thread: {
          id: "task-guest",
          title: "Guest task",
          agentKey: "codex",
          origin: "task",
          status: "open",
          readOnlyReason: "guest_conversation",
        },
        runs: [],
        messages: [],
      },
    });
    assert.ok(projectedReadOnly);
    assert.equal(projectedReadOnly.readOnly, true);
  });
});
