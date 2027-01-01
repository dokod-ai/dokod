import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ConversationMessage } from "./models.ts";
import type { PublishedReply } from "./publishedReplies.ts";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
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

const { formatPublishedReplyMarkdown, projectPublishedReplies } = await import("./publishedReplies.ts");
const { extractInlineChoices } = await import("../../../shared/chat/inlineChoices.ts");

function makeMessage(
  id: string,
  role: "user" | "assistant",
  text: string,
  overrides: Partial<ConversationMessage> = {},
): ConversationMessage {
  return {
    id,
    threadId: "router-1",
    runId: "run-1",
    commandId: "",
    ordinal: "1",
    version: "1",
    role,
    kind: "text",
    status: "completed",
    semantics: {
      userVisibleAssistantResponse: role === "assistant",
      memorySync: false,
    },
    occurredAtUnixMs: "1700000001000",
    createdAtUnixMs: "1700000001000",
    updatedAtUnixMs: "1700000001000",
    textBody: { text },
    ...overrides,
  };
}

function makeReply(overrides: Partial<PublishedReply> = {}): PublishedReply {
  return {
    id: "reply-1",
    routerConversationId: "router-1",
    runId: "run-1",
    kind: "reply",
    origin: "explicit_reply",
    channel: "feishu",
    runInputChannels: ["feishu"],
    text: "你好！我是你的 AI 助手。",
    createdAt: "2026-12-14T04:00:00Z",
    ...overrides,
  };
}

function makeReference(
  refId: string,
  overrides: Partial<ConversationMessage> = {},
): ConversationMessage {
  return {
    id: `ref-${refId}`,
    threadId: "router-1",
    runId: "run-1",
    ordinal: "2",
    role: "system",
    kind: "reference",
    status: "completed",
    reference: { refKind: "router_reply", refId },
    ...overrides,
  };
}

describe("projectPublishedReplies", () => {
  it("hides native closing assistant text (completed or streaming) for explicit-only IM runs while keeping user input, reference, and tool calls", () => {
    const userMsg = makeMessage("u-1", "user", "做个自我介绍", { ordinal: "1" });
    const toolMsg = makeMessage("tool-1", "assistant", "", { kind: "tool_call", ordinal: "2" });
    const refMsg = makeReference("reply-1", { ordinal: "3" });
    const streamingClosing = makeMessage("a-stream", "assistant", "Done.", { status: "running", ordinal: "4" });
    const completedClosing = makeMessage("a-done", "assistant", "已通过飞书回复自我介绍并结束本轮输入。", { ordinal: "5" });
    const reply = makeReply();

    const projected = projectPublishedReplies(
      [userMsg, toolMsg, refMsg, streamingClosing, completedClosing],
      [{ run: { id: "run-1" } }],
      [reply],
      ["run-1"],
    );

    assert.deepEqual(
      projected.messages.map((m) => m.id),
      ["u-1", "tool-1", "ref-reply-1"],
    );
    assert.deepEqual(
      projected.channelReplies.map((r) => r.id),
      ["reply-1"],
    );
    assert.deepEqual(
      projected.runReplies.map((r) => r.id),
      ["reply-1"],
    );
  });

  it("keeps native assistant reply for single-destination IM native_mirror runs", () => {
    const nativeReply = makeMessage("a-1", "assistant", "你好！我是你的 AI 助手。");
    const mirror = makeReply({ origin: "native_mirror" });

    const projected = projectPublishedReplies(
      [nativeReply],
      [{ run: { id: "run-1" } }],
      [mirror],
    );

    assert.deepEqual(
      projected.messages.map((m) => m.id),
      ["a-1"],
    );
    assert.deepEqual(projected.channelReplies, []);
    assert.deepEqual(projected.runReplies, []);
  });

  it("keeps both explicit IM reply (anchored by reference) and native Web answer when the run contains a Web input", () => {
    const webAnswer = makeMessage("a-web", "assistant", "已帮你在飞书补发更正说明。", { ordinal: "1" });
    const refHist = makeReference("reply-hist", { runId: "run-1", ordinal: "2" });
    const historicalFeishu = makeReply({
      id: "reply-hist",
      runInputChannels: ["web"],
      text: "更正一下刚才的时间是下午三点。",
    });
    const refMixed = makeReference("reply-mixed", { runId: "run-2", ordinal: "3" });
    const mixedRun = makeReply({
      id: "reply-mixed",
      runId: "run-2",
      runInputChannels: ["feishu", "web"],
      text: "飞书侧回复内容。",
    });
    const mixedWebAnswer = makeMessage("a-mixed-web", "assistant", "网页侧回复内容。", {
      runId: "run-2",
      ordinal: "4",
    });

    const projected = projectPublishedReplies(
      [webAnswer, refHist, refMixed, mixedWebAnswer],
      [{ run: { id: "run-1" } }, { run: { id: "run-2" } }],
      [historicalFeishu, mixedRun],
    );

    assert.deepEqual(
      projected.messages.map((m) => m.id),
      ["a-web", "ref-reply-hist", "ref-reply-mixed", "a-mixed-web"],
    );
    assert.deepEqual(
      projected.channelReplies.map((r) => r.id),
      ["reply-hist", "reply-mixed"],
    );
  });

  it("fails safe and preserves non-blank native assistant text when runInputChannels is absent or empty", () => {
    const refMsg = makeReference("reply-1", { ordinal: "1" });
    const nativeText = makeMessage("a-1", "assistant", "补充说明。", { ordinal: "2" });
    const blankText = makeMessage("a-blank", "assistant", "   ", { ordinal: "3" });
    const reply = makeReply({ runInputChannels: undefined });

    const projected = projectPublishedReplies(
      [refMsg, nativeText, blankText],
      [{ run: { id: "run-1" } }],
      [reply],
    );

    assert.deepEqual(
      projected.messages.map((m) => m.id),
      ["ref-reply-1", "a-1"],
    );
    assert.deepEqual(
      projected.channelReplies.map((r) => r.id),
      ["reply-1"],
    );
  });

  it("hides native closing text when a Web run is silently settled by assistant_reply_skip without any published reply", () => {
    const visibleBefore = makeMessage("a-before", "assistant", "前一条正常汇报。", { runId: "run-1" });
    const silentDone = makeMessage("a-done", "assistant", "Done.", { runId: "run-2" });
    const visibleAfter = makeMessage("a-after", "assistant", "后一条正常汇报。", { runId: "run-3" });

    const projected = projectPublishedReplies(
      [visibleBefore, silentDone, visibleAfter],
      [{ run: { id: "run-1" } }, { run: { id: "run-2" } }, { run: { id: "run-3" } }],
      [],
      ["run-2"],
    );

    assert.deepEqual(
      projected.messages.map((m) => m.id),
      ["a-before", "a-after"],
    );
    assert.deepEqual(projected.channelReplies, []);
  });

  it("hides native closing text on a mixed Web+IM run when all inputs were explicitly settled by assistant_reply_skip", () => {
    const refMixed = makeReference("reply-mixed", { runId: "run-mixed", ordinal: "1" });
    const closingText = makeMessage("a-done", "assistant", "Done.", { runId: "run-mixed", ordinal: "2" });
    const feishuReply = makeReply({
      id: "reply-mixed",
      runId: "run-mixed",
      runInputChannels: ["feishu", "web"],
      text: "飞书侧回复。",
    });

    const projected = projectPublishedReplies(
      [refMixed, closingText],
      [{ run: { id: "run-mixed" } }],
      [feishuReply],
      ["run-mixed"],
    );

    assert.deepEqual(
      projected.messages.map((m) => m.id),
      ["ref-reply-mixed"],
    );
    assert.deepEqual(
      projected.channelReplies.map((r) => r.id),
      ["reply-mixed"],
    );
  });

  it("keeps an explicit channel reply once when the completed Run is anchored only by a reference item", () => {
    const referenceItem = makeReference("reply-ref-only", {
      id: "ref-1",
      runId: "run-ref-only",
      ordinal: "1",
    });
    const feishuReply = makeReply({
      id: "reply-ref-only",
      runId: "run-ref-only",
      text: "任务已完成，结果已发到飞书。",
    });

    const projected = projectPublishedReplies(
      [referenceItem],
      [{ run: { id: "run-ref-only" } }],
      [feishuReply],
    );

    assert.deepEqual(
      projected.channelReplies.map((r) => r.id),
      ["reply-ref-only"],
    );
  });

  it("keeps explicit router_reply references even when the same Run contains a matching native text message", () => {
    const refDup = makeReference("reply-dup", { runId: "run-dup", ordinal: "1" });
    const nativeBubble = makeMessage("msg-native-dup", "assistant", "任务已完成，结果已发到飞书。", {
      runId: "run-dup",
      ordinal: "2",
    });
    const explicitReply = makeReply({
      id: "reply-dup",
      runId: "run-dup",
      origin: "explicit_reply",
      runInputChannels: ["web", "feishu"],
      text: "任务已完成，结果已发到飞书。",
    });

    const projected = projectPublishedReplies(
      [refDup, nativeBubble],
      [{ run: { id: "run-dup" } }],
      [explicitReply],
    );

    assert.deepEqual(
      projected.channelReplies.map((r) => r.id),
      ["reply-dup"],
    );
  });

  it("never renders off-page replies when pagination cuts inside a Run (1161-1171 regression matrix)", () => {
    const runId = "run-304";
    const fullRunMessages: ConversationMessage[] = [
      makeMessage("u-1161", "user", "只有v4 吗", { runId, ordinal: "1161" }),
      makeReference("reply-A", { id: "ref-1163", runId, ordinal: "1163" }),
      makeMessage("u-1165", "user", "访问 https://iplark.com/ 给我看看", { runId, ordinal: "1165" }),
      makeMessage("a-1166", "assistant", "Done.", { runId, ordinal: "1166" }),
      makeReference("reply-B", { id: "ref-1170", runId, ordinal: "1170" }),
      makeMessage("a-1171", "assistant", "Done.", { runId, ordinal: "1171" }),
    ];
    const replyA = makeReply({
      id: "reply-A",
      runId,
      createdAt: "2026-12-24T04:48:19.076Z",
      text: "对，公网出口只有 IPv4。",
    });
    const replyB = makeReply({
      id: "reply-B",
      runId,
      createdAt: "2026-12-24T04:48:34.323Z",
      text: "好，已用浏览器去打开 iplark.com。",
    });
    const runs = [{ run: { id: runId } }];

    // Cut at 1171: only suppressed native tail message is on this page.
    const cutAt1171 = projectPublishedReplies(fullRunMessages.slice(5), runs, [replyA, replyB], [runId]);
    assert.deepEqual(cutAt1171.messages, []);
    assert.deepEqual(cutAt1171.channelReplies, []);
    assert.deepEqual(
      cutAt1171.runReplies.map((r) => r.id),
      ["reply-A", "reply-B"],
    );

    // Cut at 1165: steer + ref-1170 + suppressed tails are on this page; ref-1163 is off-page.
    const cutAt1165 = projectPublishedReplies(fullRunMessages.slice(2), runs, [replyA, replyB], [runId]);
    assert.deepEqual(
      cutAt1165.messages.map((m) => m.id),
      ["u-1165", "ref-1170"],
    );
    assert.deepEqual(
      cutAt1165.channelReplies.map((r) => r.id),
      ["reply-B"],
    );
    assert.deepEqual(
      cutAt1165.runReplies.map((r) => r.id),
      ["reply-A", "reply-B"],
    );

    // Full Run from 1161: both references are in window and rendered in ordinal order.
    const cutAt1161 = projectPublishedReplies(fullRunMessages, runs, [replyA, replyB], [runId]);
    assert.deepEqual(
      cutAt1161.messages.map((m) => m.id),
      ["u-1161", "ref-1163", "u-1165", "ref-1170"],
    );
    assert.deepEqual(
      cutAt1161.channelReplies.map((r) => r.id),
      ["reply-A", "reply-B"],
    );
  });

  it("excludes formal question replies from channelReplies and suppresses only tool-settled Web closing text", () => {
    const closingOnly = makeMessage("msg-done", "assistant", "Done.", { runId: "run-ask-only" });
    const nativeOtherWeb = makeMessage("msg-other", "assistant", "另一条 Web 消息的完整回复。", {
      runId: "run-ask-plus-web",
    });
    const askReplyFeishu = makeReply({
      id: "reply-ask-feishu",
      runId: "run-ask-only",
      kind: "question",
      origin: "question",
      channel: "feishu",
      runInputChannels: ["feishu"],
      text: "是否允许执行删除？",
      question: {
        kind: "owner_decision",
        decisionState: "pending",
        pending: true,
      },
    });
    const askReplyMulti = makeReply({
      id: "reply-ask-multi",
      runId: "run-ask-plus-web",
      kind: "question",
      origin: "question",
      channel: "feishu",
      runInputChannels: ["feishu", "web"],
      text: "是否发布？",
      question: {
        kind: "owner_decision",
        decisionState: "pending",
        pending: true,
      },
    });

    const projected = projectPublishedReplies(
      [closingOnly, nativeOtherWeb],
      [{ run: { id: "run-ask-only" } }, { run: { id: "run-ask-plus-web" } }],
      [askReplyFeishu, askReplyMulti],
      ["run-ask-only"],
    );

    assert.deepEqual(
      projected.messages.map((m) => m.id),
      ["msg-other"],
    );
    assert.deepEqual(projected.channelReplies, []);
  });
});

describe("formatPublishedReplyMarkdown", () => {
  it("emits document links instead of image embeds for .md, .avif, and application/octet-stream file parts", () => {
    const reply = makeReply({
      text: "",
      content: [
        { type: "file", attachmentId: "att-md", name: "audit.md", mimeType: "application/octet-stream" },
        { type: "file", attachmentId: "att-avif", name: "photo.avif" },
        { type: "file", attachmentId: "att-png-octet", name: "broken.png", mimeType: "application/octet-stream" },
        { type: "file", attachmentId: "att-png", name: "shot.png", mimeType: "image/png" },
      ],
    });
    const md = formatPublishedReplyMarkdown(reply);
    assert.match(md, /(^|\n)\[audit\.md\]\(mention:\/\/artifact\/att-md\?/);
    assert.match(md, /(^|\n)\[photo\.avif\]\(mention:\/\/artifact\/att-avif\?/);
    assert.match(md, /(^|\n)\[broken\.png\]\(mention:\/\/artifact\/att-png-octet\?/);
    assert.match(md, /(^|\n)!\[shot\.png\]\(mention:\/\/artifact\/att-png\?/);
  });

  it("moves trailing choices from the last text part after trailing media so Web renders quick-reply buttons", () => {
    const markdown = formatPublishedReplyMarkdown({
      text: "",
      content: [
        {
          type: "text",
          text: "下面 2 张是效果图，看看满意不：\n\n```choices\n合并到 main\n再调一下配色\n```",
        },
        {
          type: "image",
          attachmentId: "att-1",
          name: "desktop.png",
          mimeType: "image/png",
        },
        {
          type: "image",
          attachmentId: "att-2",
          name: "mobile.png",
          mimeType: "image/png",
        },
      ],
    });

    const extracted = extractInlineChoices(markdown);
    assert.deepEqual(extracted.choices, ["合并到 main", "再调一下配色"]);
    assert.equal(extracted.body.includes("```choices"), false);
    assert.ok(
      extracted.body.indexOf("下面 2 张是效果图") < extracted.body.indexOf("desktop.png"),
      `prose should stay ahead of images, got: ${extracted.body}`,
    );
  });

  it("strips a malformed empty choices block from a leading text part before trailing media", () => {
    const markdown = formatPublishedReplyMarkdown({
      text: "",
      content: [
        {
          type: "text",
          text: "效果图如下：\n\n```choices\n   \n```",
        },
        {
          type: "image",
          attachmentId: "att-1",
          name: "shot.png",
          mimeType: "image/png",
        },
      ],
    });

    assert.equal(markdown.includes("```choices"), false);
    assert.ok(markdown.includes("效果图如下："));
    assert.ok(markdown.includes("shot.png"));
  });
});

describe("projectPublishedReplies run-less timeline references", () => {
  it("retains a run-less router_reply anchored by a timeline reference item", () => {
    const refMessage = {
      id: "ref-msg-1",
      threadId: "router-1",
      runId: "",
      ordinal: "12",
      version: "1",
      role: "assistant",
      kind: "reference",
      status: "completed",
      reference: { refKind: "router_reply", refId: "rep-runless" },
    } as any;
    const reply = {
      id: "rep-runless",
      routerConversationId: "router-1",
      runId: "",
      kind: "reply",
      origin: "explicit_reply",
      channel: "feishu",
      text: "Standalone update",
      createdAt: "2026-12-23T00:00:00Z",
    };
    const projected = projectPublishedReplies([refMessage], [], [reply], []);
    assert.deepEqual(
      projected.channelReplies.map((item) => item.id),
      ["rep-runless"],
    );
  });
});

describe("projectPublishedReplies records of ended calls", () => {
  const anchor = (id: string) => ({
    ...makeMessage(`ref-${id}`, "assistant", "", { runId: "" }),
    kind: "reference",
    reference: { refKind: "router_reply", refId: id },
  }) as ConversationMessage;
  const call = { durationSeconds: 95, summary: "", summarizing: true };

  it("keeps a call apart from the replies, even before it has any words", () => {
    const replies = [
      makeReply({ id: "call", runId: "", channel: "web", text: "", voiceCall: call }),
      makeReply({ id: "result", runId: "", channel: "web" }),
    ];
    const projected = projectPublishedReplies([anchor("call"), anchor("result")], [], replies);
    assert.deepEqual(projected.voiceCalls, [{ id: "call", createdAt: replies[0]!.createdAt, call }]);
    assert.deepEqual(projected.channelReplies.map(({ id }) => id), ["result"]);
    assert.deepEqual(projected.runReplies.map(({ id }) => id), ["result"]);
  });

  it("leaves out a call whose place in the conversation is not loaded", () => {
    const reply = makeReply({ id: "call", runId: "", channel: "web", voiceCall: call });
    assert.deepEqual(projectPublishedReplies([], [], [reply]).voiceCalls, []);
  });
});

describe("projectPublishedReplies revealed hidden messages", () => {
  it("temporarily reveals a suppressed native assistant reply tagged with revealed=true without tagging visible replies", () => {
    const visibleReply = makeMessage("a-visible", "assistant", "Visible answer.", { runId: "run-0", ordinal: "1" });
    const refMsg = makeReference("reply-1", { runId: "run-1", ordinal: "2" });
    const suppressed = makeMessage("a-suppressed", "assistant", "Suppressed closing note.", { runId: "run-1", ordinal: "3" });
    const reply = makeReply({ id: "reply-1", runId: "run-1" });

    const revealedSuppressed = projectPublishedReplies(
      [visibleReply, refMsg, suppressed],
      [{ run: { id: "run-0" } }, { run: { id: "run-1" } }],
      [reply],
      ["run-1"],
      "a-suppressed",
    );
    assert.deepEqual(
      revealedSuppressed.messages.map((m) => ({ id: m.id, revealed: Boolean(m.revealed) })),
      [
        { id: "a-visible", revealed: false },
        { id: "ref-reply-1", revealed: false },
        { id: "a-suppressed", revealed: true },
      ],
    );

    const revealedVisible = projectPublishedReplies(
      [visibleReply, refMsg, suppressed],
      [{ run: { id: "run-0" } }, { run: { id: "run-1" } }],
      [reply],
      ["run-1"],
      "a-visible",
    );
    assert.deepEqual(
      revealedVisible.messages.map((m) => ({ id: m.id, revealed: Boolean(m.revealed) })),
      [
        { id: "a-visible", revealed: false },
        { id: "ref-reply-1", revealed: false },
      ],
    );
  });
});
