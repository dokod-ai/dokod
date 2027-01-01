import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(){return '';}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.endsWith("/i18n") ||
      specifier === "../../../i18n" ||
      specifier === "../../i18n"
    ) {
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
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  buildQuickReplyWithQuote,
  createMessageQuoteMention,
} = await import("./messageQuoteMentions.ts");
const { mentionPayloads, submittedInput } = await import("./inputMentions.ts");
const {
  anchorConversationDispatches,
  buildConversationTaskTrace,
  channelReplyOwnsReport,
  resolveTaskFooterTimeline,
  isLaterTaskFooter,
  resolveChannelReplyOrigin,
} = await import("./taskContext.ts");
const { taskPromptWindow } = await import("../../../shared/chat/taskPromptHistory.ts");

function makeAssistantMessage(id: string, runId: string, text: string) {
  return {
    id,
    threadId: "router-1",
    runId,
    role: "assistant",
    kind: "text",
    status: "completed",
    textBody: { text },
    semantics: { userVisibleAssistantResponse: true },
  } as never;
}

function makeUserMessage(
  id: string,
  runId: string,
  input: Record<string, unknown>,
  extra?: Record<string, unknown>,
) {
  return {
    id,
    threadId: "router-1",
    runId,
    role: "user",
    kind: "text",
    status: "completed",
    input: {
      inputId: `in-${id}`,
      ...input,
    },
    ...extra,
  } as never;
}

describe("Assistant origin header quote priority", () => {
  it("prioritizes explicitly quoted assistant reply via canonical replyTo on non-adjacent direct replies", () => {
    const proposalText =
      "> 结论：推荐方案 1，优先展示被引用的助理回复。\n\n具体改动集中在顶栏解析逻辑。";
    const assistantProposal = makeAssistantMessage("msg-asst-0", "r-turn-0", proposalText);
    const userFollowup = makeUserMessage("msg-user-1", "r-turn-1", {
      text: "有啥风险",
      replyTo: {
        target: { messageId: "msg-asst-0", version: "1" },
        sourceThreadId: "router-1",
        runId: "r-turn-0",
        role: "assistant",
        excerpt: proposalText,
        truncated: false,
      },
    });
    const interleavedOther = makeAssistantMessage("msg-asst-other", "r-turn-other", "后台任务已完成。");
    const directReply = makeAssistantMessage("msg-asst-1", "r-turn-1", "主要风险有两个：...");

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [assistantProposal, userFollowup, interleavedOther, directReply],
      origin: "https://dokod.local",
      runLinksByRunId: new Map(),
      dispatchThreadsByRun: new Map([
        ["r-turn-0", new Set(["worker-old"])],
        ["r-turn-1", new Set(["worker-current"])],
      ]),
      relatedThreadsByRun: new Map(),
      threadTitlesById: new Map([
        ["worker-old", "旧任务"],
        ["worker-current", "当前任务"],
      ]),
    });

    const directTrace = trace.byMessageId.get("msg-asst-1");
    assert.ok(directTrace);
    assert.equal(directTrace.originPrompts.length, 1);
    assert.equal(directTrace.originPrompts[0]!.messageId, "msg-asst-0");
    assert.equal(directTrace.originPrompts[0]!.sourceRole, "assistant");
    assert.equal(
      directTrace.originPrompts[0]!.excerpt,
      "结论：推荐方案 1，优先展示被引用的助理回复。 具体改动集中在顶栏解析逻辑。",
    );
    assert.equal(directTrace.originPrompts[0]!.userPromptExcerpt, "有啥风险");
    // Must attribute taskId from the triggering user message, not the older quoted assistant reply.
    assert.equal(directTrace.originPrompts[0]!.taskId, "worker-current");
  });

  it("omits origin header when direct reply is immediately adjacent to the triggering user message", () => {
    const assistantProposal = makeAssistantMessage("msg-asst-0", "r-turn-0", "方案 1：调整引用栏优先级");
    const userFollowup = makeUserMessage("msg-user-1", "r-turn-1", {
      text: "按方案 1 做吧",
      replyTo: {
        target: { messageId: "msg-asst-0", version: "1" },
        sourceThreadId: "router-1",
        runId: "r-turn-0",
        role: "assistant",
        excerpt: "方案 1：调整引用栏优先级",
        truncated: false,
      },
    });
    const immediateReply = makeAssistantMessage("msg-asst-1", "r-turn-1", "好的，立刻处理。");

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [assistantProposal, userFollowup, immediateReply],
      origin: "https://dokod.local",
      runLinksByRunId: new Map(),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map(),
      threadTitlesById: new Map(),
    });

    assert.deepEqual(trace.byMessageId.get("msg-asst-1")?.originPrompts, []);
  });

  it("prioritizes quoted assistant proposal for handoff_report native and channel replies (quick-reply scenario)", () => {
    const proposalBody = [
      "## 助理回复顶栏引用优化方案",
      "",
      "优先展示用户显式引用的助理回复摘要，点击直接跳回对应助理消息。",
      "",
      "```choices",
      "全套按这个方案开始实现",
      "先看影响范围",
      "```",
    ].join("\n");
    const composed = buildQuickReplyWithQuote({
      choice: "全套按这个方案开始实现",
      messageId: "channel-reply:rep-plan",
      bodyText: proposalBody,
    });
    const wire = submittedInput(composed, () => undefined);

    const userMsg = makeUserMessage("msg-user-1", "r-turn-1", {
      text: wire.text,
      messageQuotes: wire.mentions.messageQuotes,
    });
    const dispatchAck = makeAssistantMessage("msg-asst-ack", "r-turn-1", "好的，已派发执行。");
    const reportReply = makeAssistantMessage("msg-asst-report", "r-turn-2", "已按方案完成改造并验证通过。");

    const runLinksByRunId = new Map([
      [
        "r-turn-2",
        [
          {
            routerConversationId: "router-1",
            routerRunId: "r-turn-2",
            taskThreadId: "worker-1",
            handoffId: "h-1",
            taskRunId: "w-turn-1",
            relation: "report" as const,
            originRunId: "r-turn-1",
            originMessageId: "msg-user-1",
            originPromptExcerpt: wire.text,
          },
        ],
      ],
    ]);

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [userMsg, dispatchAck, reportReply],
      origin: "https://dokod.local",
      runLinksByRunId,
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([["r-turn-2", new Set(["worker-1"])]]),
      threadTitlesById: new Map([["worker-1", "顶栏引用优先级改造"]]),
      channelReplies: [
        {
          id: "rep-plan",
          runId: "r-turn-0",
          createdAt: "2026-12-12T00:00:00Z",
          text: proposalBody,
        },
        {
          id: "rep-final",
          runId: "r-turn-2",
          createdAt: "2026-12-12T00:05:00Z",
          text: "已按方案完成改造并验证通过。",
        },
      ],
    });

    const expectedExcerpt =
      "助理回复顶栏引用优化方案 优先展示用户显式引用的助理回复摘要，点击直接跳回对应助理消息。";

    const reportTrace = trace.byMessageId.get("msg-asst-report");
    assert.ok(reportTrace);
    assert.equal(reportTrace.originPrompts.length, 1);
    assert.equal(reportTrace.originPrompts[0]!.messageId, "channel-reply:rep-plan");
    assert.equal(reportTrace.originPrompts[0]!.sourceRole, "assistant");
    assert.equal(reportTrace.originPrompts[0]!.excerpt, expectedExcerpt);
    assert.equal(reportTrace.originPrompts[0]!.userPromptExcerpt, "全套按这个方案开始实现");
    assert.equal(reportTrace.originPrompts[0]!.taskId, "worker-1");
    assert.equal(reportTrace.originPrompts[0]!.taskRunId, "w-turn-1");

    // Verify taskPromptWindow still matches the worker round via userPromptExcerpt.
    const win = taskPromptWindow(
      [
        { inputId: "w-in-0", runId: "w-turn-0", text: "先调研现状" },
        { inputId: "w-in-1", runId: "w-turn-1", text: "全套按这个方案开始实现" },
      ],
      "w-turn-1",
      {
        excerpt: reportTrace.originPrompts[0]!.userPromptExcerpt ?? "",
        truncated: Boolean(reportTrace.originPrompts[0]!.userPromptTruncated),
      },
    );
    assert.equal(win.current?.text, "全套按这个方案开始实现");
    assert.equal(win.earlier.length, 1);

    // Verify published channel reply resolution matches the exact same priority.
    const channelOrigin = resolveChannelReplyOrigin({
      replyId: "rep-final",
      runId: "r-turn-2",
      links: runLinksByRunId.get("r-turn-2"),
      taskThreadId: "worker-1",
      originContext: trace.originContext,
    });
    assert.equal(channelOrigin.originPrompts.length, 1);
    assert.equal(channelOrigin.originPrompts[0]!.messageId, "channel-reply:rep-plan");
    assert.equal(channelOrigin.originPrompts[0]!.sourceRole, "assistant");
    assert.equal(channelOrigin.originPrompts[0]!.excerpt, expectedExcerpt);
  });

  it("resolves inline assistant selection quote via shared mentions map", () => {
    const selectionMention = createMessageQuoteMention(
      {
        messageId: "msg-asst-0",
        role: "assistant",
        text: "方案 2 需要改动数据库表结构",
        startOffset: 10,
        endOffset: 24,
        scope: "excerpt",
      },
      "q-inline",
    );
    const wire = submittedInput(`针对 ${selectionMention} 有啥风险`, () => undefined);
    const mentions = mentionPayloads([wire.mentions]);

    const userMsg = makeUserMessage("msg-user-1", "r-turn-1", {
      text: wire.text,
    });
    const filler = makeAssistantMessage("msg-asst-filler", "r-turn-other", "另一条通知");
    const reply = makeAssistantMessage("msg-asst-1", "r-turn-1", "主要风险是迁移锁表。");

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [userMsg, filler, reply],
      origin: "https://dokod.local",
      runLinksByRunId: new Map(),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map(),
      threadTitlesById: new Map(),
      mentions,
    });

    const directTrace = trace.byMessageId.get("msg-asst-1");
    assert.equal(directTrace?.originPrompts[0]?.messageId, "msg-asst-0");
    assert.equal(directTrace?.originPrompts[0]?.sourceRole, "assistant");
    assert.equal(directTrace?.originPrompts[0]?.excerpt, "方案 2 需要改动数据库表结构");
  });

  it("keeps existing user-prompt behavior when input has no assistant quote or only quotes a user message", () => {
    const oldUserMsg = makeUserMessage("msg-user-0", "r-turn-0", {
      text: "早期用户消息",
    });
    const userQuotingUser = makeUserMessage("msg-user-1", "r-turn-1", {
      text: "补充一条要求",
      replyTo: {
        target: { messageId: "msg-user-0", version: "1" },
        sourceThreadId: "router-1",
        runId: "r-turn-0",
        role: "user",
        excerpt: "早期用户消息",
        truncated: false,
      },
    });
    const plainUser = makeUserMessage("msg-user-2", "r-turn-2", {
      text: "帮我检查一下构建状态",
    });
    const filler = makeAssistantMessage("msg-asst-filler", "r-turn-other", "中间插入一条回复");
    const reply1 = makeAssistantMessage("msg-asst-1", "r-turn-1", "收到补充。");
    const reply2 = makeAssistantMessage("msg-asst-2", "r-turn-2", "构建全绿。");

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [oldUserMsg, userQuotingUser, plainUser, filler, reply1, reply2],
      origin: "https://dokod.local",
      runLinksByRunId: new Map(),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map(),
      threadTitlesById: new Map(),
    });

    assert.equal(trace.byMessageId.get("msg-asst-1")?.originPrompts[0]?.messageId, "msg-user-1");
    assert.equal(trace.byMessageId.get("msg-asst-1")?.originPrompts[0]?.sourceRole, "user");
    assert.equal(trace.byMessageId.get("msg-asst-1")?.originPrompts[0]?.excerpt, "补充一条要求");

    assert.equal(trace.byMessageId.get("msg-asst-2")?.originPrompts[0]?.messageId, "msg-user-2");
    assert.equal(trace.byMessageId.get("msg-asst-2")?.originPrompts[0]?.sourceRole, "user");
    assert.equal(trace.byMessageId.get("msg-asst-2")?.originPrompts[0]?.excerpt, "帮我检查一下构建状态");
  });

  it("provides non-empty localized fallbacks when quoting pure image, attachment, or empty assistant replies", () => {
    const cases: {
      readonly id: string;
      readonly quotedMessageId: string;
      readonly replyToExcerpt: string;
      readonly targetMsgText?: string;
      readonly targetChannelReply?: {
        readonly id: string;
        readonly text?: string;
        readonly content?: readonly { type: string; name?: string; attachmentId?: string; mimeType?: string }[];
      };
      readonly expectedExcerpt: string;
    }[] = [
      {
        id: "md-image-alt",
        quotedMessageId: "msg-img-1",
        replyToExcerpt: "![架构图.png](mention://artifact/att-1)",
        expectedExcerpt: "[common.chat.markdown.imageFallback] 架构图.png",
      },
      {
        id: "md-image-no-alt",
        quotedMessageId: "msg-img-2",
        replyToExcerpt: "![](https://example.com/chart.png)",
        expectedExcerpt: "[common.chat.markdown.imageFallback]",
      },
      {
        id: "channel-reply-image-part",
        quotedMessageId: "channel-reply:rep-img",
        replyToExcerpt: "",
        targetChannelReply: {
          id: "rep-img",
          text: "",
          content: [{ type: "image", name: "mockup.png", attachmentId: "att-2" }],
        },
        expectedExcerpt: "[common.chat.markdown.imageFallback] mockup.png",
      },
      {
        id: "channel-reply-file-part",
        quotedMessageId: "channel-reply:rep-file",
        replyToExcerpt: "",
        targetChannelReply: {
          id: "rep-file",
          text: "",
          content: [{ type: "file", name: "spec.pdf", attachmentId: "att-3" }],
        },
        expectedExcerpt: "[agent.conversation.attachmentFallbackName] spec.pdf",
      },
      {
        id: "channel-reply-unnamed-file",
        quotedMessageId: "channel-reply:rep-anon",
        replyToExcerpt: "",
        targetChannelReply: {
          id: "rep-anon",
          text: "",
          content: [{ type: "file", attachmentId: "att-4" }],
        },
        expectedExcerpt: "agent.conversation.pins.attachmentFallback",
      },
      {
        id: "empty-assistant-message",
        quotedMessageId: "msg-empty-1",
        replyToExcerpt: "",
        targetMsgText: "   ",
        expectedExcerpt: "agent.conversation.taskTrace.quotedReplyFallback",
      },
    ];

    for (const tc of cases) {
      const visibleMessages: unknown[] = [];
      if (tc.targetMsgText !== undefined) {
        visibleMessages.push(makeAssistantMessage(tc.quotedMessageId, "r-turn-0", tc.targetMsgText));
      }
      visibleMessages.push(
        makeUserMessage("msg-user-1", "r-turn-1", {
          text: "按这个来",
          replyTo: {
            target: { messageId: tc.quotedMessageId, version: "1" },
            sourceThreadId: "router-1",
            runId: "r-turn-0",
            role: "assistant",
            excerpt: tc.replyToExcerpt,
            truncated: false,
          },
        }),
        makeAssistantMessage("msg-interleaved", "r-turn-other", "中间消息"),
        makeAssistantMessage("msg-asst-reply", "r-turn-1", "已收到。"),
      );

      const trace = buildConversationTaskTrace({
        currentThreadId: "router-1",
        visibleMessages: visibleMessages as never,
        origin: "https://dokod.local",
        runLinksByRunId: new Map(),
        dispatchThreadsByRun: new Map(),
        relatedThreadsByRun: new Map(),
        threadTitlesById: new Map(),
        channelReplies: tc.targetChannelReply
          ? [
              {
                id: tc.targetChannelReply.id,
                runId: "r-turn-0",
                createdAt: "2026-12-12T00:00:00Z",
                text: tc.targetChannelReply.text,
                content: tc.targetChannelReply.content,
              },
            ]
          : undefined,
      });

      const prompt = trace.byMessageId.get("msg-asst-reply")?.originPrompts[0];
      assert.ok(prompt, `expected origin prompt for case ${tc.id}`);
      assert.equal(prompt.messageId, tc.quotedMessageId, `wrong messageId for case ${tc.id}`);
      assert.equal(prompt.sourceRole, "assistant", `wrong sourceRole for case ${tc.id}`);
      assert.equal(prompt.excerpt, tc.expectedExcerpt, `wrong fallback excerpt for case ${tc.id}`);
    }
  });

  it("prefers each message's own messageQuotes over colliding quote IDs in shared mentions", () => {
    const firstMention = createMessageQuoteMention(
      {
        messageId: "msg-asst-first",
        role: "assistant",
        text: "早期方案 A：仅修改顶栏解析逻辑",
        scope: "message",
      },
      "q1",
    );
    const secondMention = createMessageQuoteMention(
      {
        messageId: "msg-asst-second",
        role: "assistant",
        text: "较晚方案 B：重构右侧任务抽屉",
        scope: "message",
      },
      "q1",
    );
    const firstWire = submittedInput(`${firstMention} 按方案 A 实现`, () => undefined);
    const secondWire = submittedInput(`${secondMention} 按方案 B 实现`, () => undefined);
    // Session-level mentionPayloads overwrites colliding ID "q1" with the later input.
    const sharedMentions = mentionPayloads([firstWire.mentions, secondWire.mentions]);

    const userFirst = makeUserMessage("msg-user-1", "r-turn-1", {
      text: firstWire.text,
      messageQuotes: firstWire.mentions.messageQuotes,
    });
    const userSecond = makeUserMessage("msg-user-2", "r-turn-2", {
      text: secondWire.text,
      messageQuotes: secondWire.mentions.messageQuotes,
    });
    const filler = makeAssistantMessage("msg-asst-filler", "r-turn-other", "中间通知");
    const replyFirst = makeAssistantMessage("msg-asst-1", "r-turn-1", "收到方案 A。");
    const replySecond = makeAssistantMessage("msg-asst-2", "r-turn-2", "收到方案 B。");

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [userFirst, userSecond, filler, replyFirst, replySecond],
      origin: "https://dokod.local",
      runLinksByRunId: new Map(),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map(),
      threadTitlesById: new Map(),
      mentions: sharedMentions,
    });

    assert.equal(trace.byMessageId.get("msg-asst-1")?.originPrompts[0]?.messageId, "msg-asst-first");
    assert.equal(
      trace.byMessageId.get("msg-asst-1")?.originPrompts[0]?.excerpt,
      "早期方案 A：仅修改顶栏解析逻辑",
    );
    assert.equal(trace.byMessageId.get("msg-asst-2")?.originPrompts[0]?.messageId, "msg-asst-second");
    assert.equal(
      trace.byMessageId.get("msg-asst-2")?.originPrompts[0]?.excerpt,
      "较晚方案 B：重构右侧任务抽屉",
    );
  });

  it("still resolves quoted assistant origin when link.originPromptExcerpt carries an inline payload for a paged-out input", () => {
    const composed = buildQuickReplyWithQuote({
      choice: "全套按这个方案开始实现",
      messageId: "msg-asst-paged",
      bodyText: "方案 A：将顶栏引用切换为优先展示被引用的助理回复。",
    });
    const reportReply = makeAssistantMessage("msg-asst-report", "r-turn-2", "已完成。");

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [reportReply],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([
        [
          "r-turn-2",
          [
            {
              routerConversationId: "router-1",
              routerRunId: "r-turn-2",
              taskThreadId: "worker-1",
              handoffId: "h-1",
              taskRunId: "w-turn-1",
              relation: "report" as const,
              originRunId: "r-turn-1",
              originPromptExcerpt: composed,
            },
          ],
        ],
      ]),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([["r-turn-2", new Set(["worker-1"])]]),
      threadTitlesById: new Map([["worker-1", "任务"]]),
    });

    const prompt = trace.byMessageId.get("msg-asst-report")?.originPrompts[0];
    assert.ok(prompt);
    assert.equal(prompt.messageId, "msg-asst-paged");
    assert.equal(prompt.sourceRole, "assistant");
    assert.equal(prompt.excerpt, "方案 A：将顶栏引用切换为优先展示被引用的助理回复。");
    assert.equal(prompt.userPromptExcerpt, "全套按这个方案开始实现");
  });

  it("lists a reporting task once, under dispatched, when its own run continues it and dispatches another", () => {
    const relayReply = makeAssistantMessage("msg-asst-relay", "r-turn-2", "已继续任务 A 并派发任务 B。");

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [relayReply],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([
        [
          "r-turn-2",
          [
            {
              routerConversationId: "router-1",
              routerRunId: "r-turn-2",
              taskThreadId: "task-a",
              handoffId: "h-a",
              taskRunId: "wa-1",
              relation: "report" as const,
              originRunId: "r-turn-1",
            },
            {
              routerConversationId: "router-1",
              routerRunId: "r-turn-2",
              taskThreadId: "task-a",
              handoffId: "h-a",
              relation: "dispatch" as const,
              dispatchKind: "continue" as const,
            },
            {
              routerConversationId: "router-1",
              routerRunId: "r-turn-2",
              taskThreadId: "task-b",
              handoffId: "h-b",
              relation: "dispatch" as const,
              dispatchKind: "start" as const,
            },
          ],
        ],
      ]),
      dispatchThreadsByRun: new Map([["r-turn-2", new Set(["task-a", "task-b"])]]),
      relatedThreadsByRun: new Map([["r-turn-2", new Set(["task-a"])]]),
      threadTitlesById: new Map([
        ["task-a", "Codex 实现"],
        ["task-b", "Neon Review"],
      ]),
    });

    assert.deepEqual(
      trace.byMessageId.get("msg-asst-relay")?.taskLinks.map((link) => [link.threadId, link.dispatchKind]),
      [["task-a", "continued"], ["task-b", "dispatched"]],
    );
  });

  it("populates reportTaskRunId strictly on completion report links and dispatchTaskRunId on dispatch links", () => {
    const reportReply = makeAssistantMessage("msg-report", "r-report", "任务 A 已完成。");
    const questionReply = makeAssistantMessage("msg-question", "r-question", "任务 B 需要确认。");
    const dispatchReply = makeAssistantMessage("msg-dispatch", "r-dispatch", "已派发任务 C。");

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [reportReply, questionReply, dispatchReply],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([
        [
          "r-report",
          [
            {
              routerConversationId: "router-1",
              routerRunId: "r-report",
              taskThreadId: "task-a",
              handoffId: "h-a",
              taskRunId: "run-a-done",
              relation: "report" as const,
            },
          ],
        ],
        [
          "r-question",
          [
            {
              routerConversationId: "router-1",
              routerRunId: "r-question",
              taskThreadId: "task-b",
              handoffId: "h-b",
              taskRunId: "run-b-ask",
              relation: "question" as const,
            },
          ],
        ],
        [
          "r-dispatch",
          [
            {
              routerConversationId: "router-1",
              routerRunId: "r-dispatch",
              taskThreadId: "task-c",
              handoffId: "h-c",
              taskRunId: "run-c-start",
              relation: "dispatch" as const,
            },
          ],
        ],
      ]),
      dispatchThreadsByRun: new Map([["r-dispatch", new Set(["task-c"])]]),
      relatedThreadsByRun: new Map([
        ["r-report", new Set(["task-a"])],
        ["r-question", new Set(["task-b"])],
      ]),
      threadTitlesById: new Map([
        ["task-a", "任务 A"],
        ["task-b", "任务 B"],
        ["task-c", "任务 C"],
      ]),
    });

    assert.equal(trace.byMessageId.get("msg-report")?.taskLinks[0]?.reportTaskRunId, "run-a-done");
    assert.equal(trace.byMessageId.get("msg-question")?.taskLinks[0]?.reportTaskRunId, undefined);
    assert.equal(trace.byMessageId.get("msg-dispatch")?.taskLinks[0]?.reportTaskRunId, undefined);
    assert.equal(trace.byMessageId.get("msg-dispatch")?.taskLinks[0]?.dispatchTaskRunId, "run-c-start");
  });

  it("keeps every reporting task beside the task the same reply dispatches", () => {
    const questionReply = makeAssistantMessage("msg-asst-q", "r-q", "任务 A 提问并顺带派发任务 B。");
    const batchedReply = makeAssistantMessage("msg-asst-batch", "r-batch", "A 和 B 都完成了，派发任务 C。");

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [questionReply, batchedReply],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([
        [
          "r-q",
          [
            {
              routerConversationId: "router-1",
              routerRunId: "r-q",
              taskThreadId: "task-a",
              handoffId: "h-a",
              relation: "question" as const,
            },
            {
              routerConversationId: "router-1",
              routerRunId: "r-q",
              taskThreadId: "task-b",
              handoffId: "h-b",
              relation: "dispatch" as const,
              dispatchKind: "start" as const,
            },
          ],
        ],
        [
          "r-batch",
          [
            {
              routerConversationId: "router-1",
              routerRunId: "r-batch",
              taskThreadId: "task-a",
              handoffId: "h-a",
              relation: "report" as const,
            },
            {
              routerConversationId: "router-1",
              routerRunId: "r-batch",
              taskThreadId: "task-b",
              handoffId: "h-b",
              relation: "report" as const,
            },
            {
              routerConversationId: "router-1",
              routerRunId: "r-batch",
              taskThreadId: "task-c",
              handoffId: "h-c",
              relation: "dispatch" as const,
              dispatchKind: "start" as const,
            },
          ],
        ],
      ]),
      dispatchThreadsByRun: new Map([
        ["r-q", new Set(["task-b"])],
        ["r-batch", new Set(["task-c"])],
      ]),
      relatedThreadsByRun: new Map([
        ["r-q", new Set(["task-a"])],
        ["r-batch", new Set(["task-a", "task-b"])],
      ]),
      threadTitlesById: new Map(),
    });

    const links = (messageId: string) =>
      trace.byMessageId.get(messageId)?.taskLinks.map((link) => [link.threadId, Boolean(link.dispatched)]);
    assert.deepEqual(links("msg-asst-q"), [["task-b", true], ["task-a", false]]);
    assert.deepEqual(links("msg-asst-batch"), [["task-c", true], ["task-a", false], ["task-b", false]]);
  });
});

describe("Task report origin identity", () => {
  const reportLink = {
    routerConversationId: "router-1",
    routerRunId: "report",
    taskThreadId: "worker",
    handoffId: "handoff",
    taskRunId: "worker-run",
    relation: "report",
    originRunId: "dispatch",
  } as const;

  it("keeps a delivered handoff report off the next dispatch after a user steer in the same run", () => {
    const report = makeAssistantMessage("done", "report", "任务关联消息弹层底栏已经去掉");
    const steer = makeUserMessage("next", "report", { text: "顺手把这 3 个纯前端问题一起修掉" }, {
      guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_DELIVERED" },
    });
    const dispatch = makeAssistantMessage("ack", "report", "好，已经开工");
    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [report, steer, dispatch],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([["report", [
        { ...reportLink, inputId: "handoff-report" },
        { ...reportLink, taskThreadId: "new", relation: "dispatch", dispatchKind: "continue" },
      ]]]),
      dispatchThreadsByRun: new Map([["report", new Set(["new"])]]),
      relatedThreadsByRun: new Map([["report", new Set(["worker"])]]),
      reportOnlyThreadsByRun: new Map([["report", new Set(["worker"])]]),
      threadTitlesById: new Map(),
    });
    assert.equal(trace.byMessageId.get("done")?.taskLinks[0]?.reportTaskRunId, "worker-run");
    assert.deepEqual(trace.taskIdsByMessageId.get("ack"), ["new"]);
    assert.deepEqual(trace.messageIdsByTaskId.get("worker"), ["done"]);
    assert.equal(trace.byMessageId.get("ack")?.taskLinks[0]?.dispatchKind, "continued");
  });

  it("keeps a report off a progress reply when the next reply continues that task and dispatches another", () => {
    const progress = makeAssistantMessage("progress", "report", "收到，处理中");
    const handoff = makeAssistantMessage("handoff", "report", "继续 A 并派发 B");
    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [progress, handoff],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([["report", [
        reportLink,
        { ...reportLink, relation: "dispatch", dispatchKind: "continue", taskRunId: "continued" },
        { ...reportLink, relation: "dispatch", dispatchKind: "start", taskThreadId: "new" },
      ]]]),
      dispatchThreadsByRun: new Map([["report", new Set(["worker", "new"])]]),
      relatedThreadsByRun: new Map([["report", new Set(["worker"])]]),
      threadTitlesById: new Map(),
    });
    assert.deepEqual(trace.byMessageId.get("progress")?.taskLinks, []);
    assert.deepEqual(trace.taskIdsByMessageId.get("handoff"), ["worker", "new"]);
  });

  it("does not reuse an earlier channel report for a new input, while keeping explicit bindings", () => {
    const links = [{ ...reportLink, inputId: "report-input" }];
    assert.equal(channelReplyOwnsReport({}, "worker", undefined, links, true), true);
    assert.equal(channelReplyOwnsReport({}, "worker", undefined, links, false), false);
    assert.equal(channelReplyOwnsReport({ inputId: "new" }, "worker", undefined, links, true), false);
    assert.equal(channelReplyOwnsReport({ inputId: "report-input" }, "worker", undefined, links, false), true);
    assert.equal(channelReplyOwnsReport({}, "worker", "new", links, true), false);
    assert.equal(channelReplyOwnsReport({}, "worker", "worker", links, false), true);
  });

  it("orders latest report jumps by visible position across channel and native replies, never upwards", () => {
    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [
        makeAssistantMessage("old", "first", "已完成"),
        makeAssistantMessage("new", "second", "继续更新"),
      ],
      channelReplies: [{ id: "middle", runId: "first", createdAt: "2099-01-01T00:00:00Z" }],
      origin: "https://dokod.local",
      runLinksByRunId: new Map(),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([["first", new Set(["worker"])], ["second", new Set(["worker"])]]),
      threadTitlesById: new Map(),
    });
    const footerTimeline = resolveTaskFooterTimeline(trace, new Map([["middle", [
      { threadId: "worker", title: "任务" }, { threadId: "other", title: "新任务", dispatched: true },
    ]]]));
    assert.equal(footerTimeline.get("worker")?.at(-1), "msg:new");
    assert.equal(footerTimeline.has("other"), false);
    const timeline = trace.originContext.timeline;
    assert.equal(isLaterTaskFooter(timeline, "reply:middle", "msg:old"), false);
    assert.equal(isLaterTaskFooter(timeline, "msg:old", "reply:middle"), true);
    assert.equal(isLaterTaskFooter(timeline, "msg:new", "msg:new"), false);
    assert.equal(isLaterTaskFooter(timeline, "msg:gone", "msg:new"), false);
    assert.equal(isLaterTaskFooter(timeline, "msg:new", "reply:gone"), false);
  });

  function reportPrompt(
    messages: Parameters<typeof buildConversationTaskTrace>[0]["visibleMessages"],
    links: Parameters<typeof buildConversationTaskTrace>[0]["runLinksByRunId"],
  ) {
    return buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [...messages, makeAssistantMessage("report-message", "report", "做好了")],
      origin: "https://dokod.local",
      runLinksByRunId: links,
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([["report", new Set(["worker"])]]),
      threadTitlesById: new Map(),
    }).byMessageId.get("report-message")?.originPrompts[0];
  }

  it("uses the selected image-only input even alongside a previous task report and another prompt in the same Run", () => {
    const oldPrompt = makeUserMessage("old", "older", { text: "修改首页标语" });
    const image = makeUserMessage("image", "dispatch", {
      content: [{ type: "attachment", name: "dialog.png", mimeType: "image/png" }],
    });
    const other = makeUserMessage("other", "dispatch", { text: "另一条需求" });
    const prompt = reportPrompt(
      [oldPrompt, image, other, makeAssistantMessage("dispatch-reply", "dispatch", "已派发")],
      new Map([
        ["dispatch", [{ ...reportLink, routerRunId: "dispatch", originRunId: "older", originMessageId: "old" }]],
        ["report", [{ ...reportLink, originMessageId: "image" }]],
      ]),
    );
    assert.equal(prompt?.messageId, "image");
    assert.equal(prompt?.excerpt, "[common.chat.markdown.imageFallback] dialog.png");
  });

  it("uses the selected caption rather than a different prompt delivered in the same Run", () => {
    const other = makeUserMessage("other", "dispatch", { text: "修改首页标语" });
    const imageWithCaption = makeUserMessage("dialog", "dispatch", {
      text: "这个弹窗 codex来好好设计下",
      content: [
        { type: "text", text: "这个弹窗 codex来好好设计下" },
        { type: "attachment", name: "dialog.png", mimeType: "image/png" },
      ],
    });
    const prompt = reportPrompt(
      [other, imageWithCaption, makeAssistantMessage("dispatch-reply", "dispatch", "已派发")],
      new Map([["report", [{ ...reportLink, originMessageId: "dialog" }]]]),
    );
    assert.equal(prompt?.messageId, "dialog");
    assert.equal(prompt?.excerpt, "这个弹窗 codex来好好设计下");
  });

  it("keeps the exact historical target and clipped excerpt even when a loaded input shares the same text prefix", () => {
    const prefix = "长".repeat(400);
    const other = makeUserMessage("other", "dispatch", { text: prefix + "想改首页" });
    const prompt = reportPrompt([other], new Map([
      ["report", [{ ...reportLink, originMessageId: "paged-out", originPromptExcerpt: prefix + "想改弹窗" }]],
    ]));
    assert.equal(prompt?.messageId, "paged-out");
    assert.equal(prompt?.excerpt, prefix);
    assert.equal(prompt?.truncated, true);
  });

  it("keeps a report's own summary static when only an upstream Run has a message ID", () => {
    const oldPrompt = makeUserMessage("old", "older", { text: "修改首页标语" });
    const prompt = reportPrompt([oldPrompt], new Map([
      ["dispatch", [{ ...reportLink, routerRunId: "dispatch", originRunId: "older", originMessageId: "old" }]],
      ["report", [{ ...reportLink, originPromptExcerpt: "这个弹窗重新设计一下" }]],
    ]));
    assert.equal(prompt?.messageId, undefined);
    assert.equal(prompt?.excerpt, "这个弹窗重新设计一下");
  });

  it("omits a single-source header when a combined report covers separate inputs", () => {
    const prompt = reportPrompt([], new Map([
      ["report", [
        { ...reportLink, originMessageId: "first", originInputId: "in-first", originPromptExcerpt: "改首页" },
        { ...reportLink, taskThreadId: "other-worker", originMessageId: "second", originInputId: "in-second", originPromptExcerpt: "改弹窗" },
      ]],
    ]));
    assert.equal(prompt?.messageId, undefined);
    assert.equal(prompt?.excerpt ?? "", "");
  });

  it("distinguishes batched inputs sharing originMessageId via originInputId", () => {
    const batchedMsg = makeUserMessage("shared-batch-msg", "dispatch", { text: "改首页\n改弹窗" });
    // Two distinct batched inputs share the same thread_input_id (originMessageId)
    // but have different originInputIds -> must NOT merge into a single-source header.
    const distinctBatched = reportPrompt(
      [batchedMsg, makeAssistantMessage("dispatch-ack", "dispatch", "好的")],
      new Map([
        ["report", [
          { ...reportLink, originMessageId: "shared-batch-msg", originInputId: "batch-in-1", originPromptExcerpt: "" },
          { ...reportLink, taskThreadId: "other-worker", originMessageId: "shared-batch-msg", originInputId: "batch-in-2", originPromptExcerpt: "" },
        ]],
      ]),
    );
    assert.equal(distinctBatched, undefined);

    // Same originInputId (true 1-to-many fanout from one input) -> keeps single-source header.
    const sameInputFanout = reportPrompt(
      [batchedMsg, makeAssistantMessage("dispatch-ack", "dispatch", "好的")],
      new Map([
        ["report", [
          { ...reportLink, originMessageId: "shared-batch-msg", originInputId: "batch-in-1", originPromptExcerpt: "改首页" },
          { ...reportLink, taskThreadId: "other-worker", originMessageId: "shared-batch-msg", originInputId: "batch-in-1", originPromptExcerpt: "改首页" },
        ]],
      ]),
    );
    assert.equal(sameInputFanout?.messageId, "shared-batch-msg");
    assert.equal(sameInputFanout?.excerpt, "改首页");
  });

  it("hides single-source origin header on mixed runs containing both a task report and a new user question", () => {
    const oldPrompt = makeUserMessage("msg-old", "r-old", { text: "修一下侧边栏" });
    const oldAck = makeAssistantMessage("msg-old-ack", "r-old", "已派发后台任务");
    const newQuestion = makeUserMessage("msg-new-q", "r-mixed", { text: "另外今天天气怎么样？" });
    const mixedNativeReply = makeAssistantMessage("msg-mixed-reply", "r-mixed", "侧边栏修好了，另外今天晴。");

    const mixedLinks = new Map([
      ["r-mixed", [{
        ...reportLink,
        routerRunId: "r-mixed",
        originRunId: "r-old",
        originMessageId: "msg-old",
        originInputId: "in-old",
        originPromptExcerpt: "修一下侧边栏",
      }]],
    ]);

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [oldPrompt, oldAck, newQuestion, mixedNativeReply],
      origin: "https://dokod.local",
      runLinksByRunId: mixedLinks,
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([["r-mixed", new Set(["worker"])]]),
      threadTitlesById: new Map([["worker", "侧边栏修复"]]),
      channelReplies: [
        { id: "rep-unbound", runId: "r-mixed", createdAt: "2026-12-12T10:00:00Z", text: "今天晴" },
        { id: "rep-bound", runId: "r-mixed", createdAt: "2026-12-12T10:00:01Z", text: "侧边栏修好了" },
      ],
    });

    // Native reply in a mixed report + user-question run must NOT hang old report origin.
    assert.deepEqual(trace.byMessageId.get("msg-mixed-reply")?.originPrompts, []);
    assert.equal(trace.byMessageId.get("msg-mixed-reply")?.originAutomation, undefined);

    // Unbound channel reply (no taskThreadId) in the mixed run is also conservatively hidden,
    // even when replyId is not yet indexed in channelReplies / timeline (fail closed).
    const unboundChannel = resolveChannelReplyOrigin({
      replyId: "rep-unbound",
      runId: "r-mixed",
      links: mixedLinks.get("r-mixed"),
      originContext: trace.originContext,
    });
    assert.deepEqual(unboundChannel.originPrompts, []);
    const unindexedUnboundChannel = resolveChannelReplyOrigin({
      replyId: "rep-streaming-unindexed",
      runId: "r-mixed",
      links: mixedLinks.get("r-mixed"),
      originContext: trace.originContext,
    });
    assert.deepEqual(unindexedUnboundChannel.originPrompts, []);

    // A mixed report/steered run without runLinks must also suppress automation fallback
    // on unbound channel replies to match buildConversationTaskTrace.
    const autoUserMsg = makeUserMessage("msg-auto-run", "r-auto-mixed", {
      text: "定时巡检",
      inputOrigin: "automation",
    });
    const steeredIntoAuto = makeUserMessage("msg-steer-auto", "r-auto-mixed", { text: "顺便问一句" }, {
      guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_DELIVERED" },
    });
    const autoMixedTrace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [autoUserMsg, steeredIntoAuto],
      origin: "https://dokod.local",
      runLinksByRunId: new Map(),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map(),
      threadTitlesById: new Map(),
      channelReplies: [
        { id: "rep-auto-mixed", runId: "r-auto-mixed", createdAt: "2026-12-12T10:02:00Z", text: "巡检并答复" },
      ],
    });
    const autoMixedChannel = resolveChannelReplyOrigin({
      replyId: "rep-auto-mixed",
      runId: "r-auto-mixed",
      isReportRun: true,
      originContext: autoMixedTrace.originContext,
    });
    assert.deepEqual(autoMixedChannel.originPrompts, []);
    assert.equal(autoMixedChannel.originAutomation, undefined);

    // Explicitly task-bound channel reply still attributes to its own task report origin.
    const boundChannel = resolveChannelReplyOrigin({
      replyId: "rep-bound",
      runId: "r-mixed",
      links: mixedLinks.get("r-mixed"),
      taskThreadId: "worker",
      originContext: trace.originContext,
    });
    assert.equal(boundChannel.originPrompts.length, 1);
    assert.equal(boundChannel.originPrompts[0]?.messageId, "msg-old");
    assert.equal(boundChannel.originPrompts[0]?.excerpt, "修一下侧边栏");

    // Mid-run steered user message: reply BEFORE the steer keeps the report origin,
    // reply AFTER a delivered steer conservatively hides it; pending Web steer local echoes
    // (optimisticPrompt / unread guidance) and requeued steers never suppress it.
    const preSteerReply = makeAssistantMessage("msg-pre-steer", "r-steered", "后台任务汇报如下");
    const steeredUser = makeUserMessage("msg-steer-q", "r-steered", { text: "顺便看看构建" }, {
      guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_DELIVERED" },
    });
    const postSteerReply = makeAssistantMessage("msg-post-steer", "r-steered", "构建正常");
    const pendingUnreadSteer = makeUserMessage("client-submit:user:steer-unread", "r-pending-steer", { text: "等会儿顺便看看日志" }, {
      status: "accepted",
      optimisticPrompt: true,
      guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_UNSPECIFIED" },
    });
    const pendingLocalSteerEcho = makeUserMessage("client-submit:user:steer-sending", "r-pending-steer", { text: "正在发送的本地指导" }, {
      status: "sending",
      optimisticPrompt: true,
    });
    const pendingSteerReportReply = makeAssistantMessage("msg-pending-steer-reply", "r-pending-steer", "侧边栏修好了");
    const requeuedSteer = makeUserMessage("msg-requeued", "r-requeued", { text: "下一轮再问" }, {
      status: "pending",
      guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED" },
    });
    const requeuedReportReply = makeAssistantMessage("msg-requeued-reply", "r-requeued", "任务完成");

    const steerTrace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [
        oldPrompt,
        oldAck,
        preSteerReply,
        steeredUser,
        postSteerReply,
        pendingUnreadSteer,
        pendingLocalSteerEcho,
        pendingSteerReportReply,
        requeuedSteer,
        requeuedReportReply,
      ],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([
        ["r-steered", [{ ...reportLink, routerRunId: "r-steered", originRunId: "r-old", originMessageId: "msg-old", originPromptExcerpt: "修一下侧边栏" }]],
        ["r-pending-steer", [{ ...reportLink, routerRunId: "r-pending-steer", originRunId: "r-old", originMessageId: "msg-old", originPromptExcerpt: "修一下侧边栏" }]],
        ["r-requeued", [{ ...reportLink, routerRunId: "r-requeued", originRunId: "r-old", originMessageId: "msg-old", originPromptExcerpt: "修一下侧边栏" }]],
      ]),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([
        ["r-steered", new Set(["worker"])],
        ["r-pending-steer", new Set(["worker"])],
        ["r-requeued", new Set(["worker"])],
      ]),
      threadTitlesById: new Map(),
      channelReplies: [
        { id: "rep-pending-steer", runId: "r-pending-steer", createdAt: "2026-12-12T10:03:00Z", text: "侧边栏修好了" },
      ],
    });
    assert.equal(steerTrace.byMessageId.get("msg-pre-steer")?.originPrompts[0]?.messageId, "msg-old");
    assert.deepEqual(steerTrace.byMessageId.get("msg-post-steer")?.originPrompts, []);
    assert.equal(steerTrace.byMessageId.get("msg-pending-steer-reply")?.originPrompts[0]?.messageId, "msg-old");
    assert.equal(steerTrace.byMessageId.get("msg-requeued-reply")?.originPrompts[0]?.messageId, "msg-old");
    const pendingSteerChannel = resolveChannelReplyOrigin({
      replyId: "rep-pending-steer",
      runId: "r-pending-steer",
      links: [{ ...reportLink, routerRunId: "r-pending-steer", originRunId: "r-old", originMessageId: "msg-old", originPromptExcerpt: "修一下侧边栏" }],
      originContext: steerTrace.originContext,
    });
    assert.equal(pendingSteerChannel.originPrompts[0]?.messageId, "msg-old");
  });

  it("matches channel reply by exact report inputId when the same Task reports twice in one Router Run", () => {
    const prompt1 = makeUserMessage("msg-1", "r-1", { text: "先修登录页" });
    const ack1 = makeAssistantMessage("ack-1", "r-1", "好的");
    const prompt2 = makeUserMessage("msg-2", "r-2", { text: "再补单元测试" });
    const ack2 = makeAssistantMessage("ack-2", "r-2", "好的");
    const sameTaskTwoReports: readonly RouterRunTaskLink[] = [
      {
        ...reportLink,
        routerRunId: "r-combined",
        taskThreadId: "worker",
        taskRunId: "task-run-1",
        inputId: "rep-in-1",
        originRunId: "r-1",
        originMessageId: "msg-1",
        originInputId: "u-in-1",
        originPromptExcerpt: "先修登录页",
      },
      {
        ...reportLink,
        routerRunId: "r-combined",
        taskThreadId: "worker",
        taskRunId: "task-run-2",
        inputId: "rep-in-2",
        originRunId: "r-2",
        originMessageId: "msg-2",
        originInputId: "u-in-2",
        originPromptExcerpt: "再补单元测试",
      },
    ];
    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [prompt1, ack1, prompt2, ack2],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([["r-combined", sameTaskTwoReports]]),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([["r-combined", new Set(["worker"])]]),
      threadTitlesById: new Map([["worker", "登录修复"]]),
      channelReplies: [
        { id: "rep-1", runId: "r-combined", createdAt: "2026-12-12T10:10:00Z", text: "登录页修好了" },
        { id: "rep-2", runId: "r-combined", createdAt: "2026-12-12T10:10:01Z", text: "单元测试补齐了" },
        { id: "rep-user-q", runId: "r-combined", createdAt: "2026-12-12T10:10:02Z", text: "顺便回答你的新问题" },
      ],
    });

    const resolved1 = resolveChannelReplyOrigin({
      replyId: "rep-1",
      runId: "r-combined",
      inputId: "rep-in-1",
      links: sameTaskTwoReports,
      taskThreadId: "worker",
      originContext: trace.originContext,
    });
    assert.equal(resolved1.originPrompts[0]?.messageId, "msg-1");
    assert.equal(resolved1.originPrompts[0]?.excerpt, "先修登录页");
    assert.equal(resolved1.originPrompts[0]?.taskRunId, "task-run-1");

    const resolved2 = resolveChannelReplyOrigin({
      replyId: "rep-2",
      runId: "r-combined",
      inputId: "rep-in-2",
      links: sameTaskTwoReports,
      taskThreadId: "worker",
      originContext: trace.originContext,
    });
    assert.equal(resolved2.originPrompts[0]?.messageId, "msg-2");
    assert.equal(resolved2.originPrompts[0]?.excerpt, "再补单元测试");
    assert.equal(resolved2.originPrompts[0]?.taskRunId, "task-run-2");

    // Without inputId, two different-origin reports for the same task stay conservatively hidden.
    const ambiguousSameTask = resolveChannelReplyOrigin({
      replyId: "rep-1",
      runId: "r-combined",
      links: sameTaskTwoReports,
      taskThreadId: "worker",
      originContext: trace.originContext,
    });
    assert.deepEqual(ambiguousSameTask.originPrompts, []);

    // An unbound channel reply answering a non-report inputId must not inherit a report's origin.
    const nonReportReply = resolveChannelReplyOrigin({
      replyId: "rep-user-q",
      runId: "r-combined",
      inputId: "user-question-input-id",
      links: sameTaskTwoReports,
      originContext: trace.originContext,
    });
    assert.deepEqual(nonReportReply.originPrompts, []);
  });

  it("resolves cross-run historical report inputId and refuses to fall back by taskThreadId on known inputId mismatch", () => {
    const prompt1 = makeUserMessage("msg-hist-1", "r-1", { text: "先排查历史告警" });
    const ack1 = makeAssistantMessage("ack-hist-1", "r-1", "好的");
    const prompt2 = makeUserMessage("msg-curr-2", "r-2", { text: "再修复当前列表" });
    const ack2 = makeAssistantMessage("ack-curr-2", "r-2", "好的");
    const historicalQuestionLink: RouterRunTaskLink = {
      ...reportLink,
      routerRunId: "r-prev-question",
      taskThreadId: "worker",
      taskRunId: "task-run-hist",
      relation: "question",
      inputId: "hist-q-in-1",
      originRunId: "r-1",
      originMessageId: "msg-hist-1",
      originInputId: "u-hist-1",
      originPromptExcerpt: "先排查历史告警",
    };
    const currentRunReportLink: RouterRunTaskLink = {
      ...reportLink,
      routerRunId: "r-current",
      taskThreadId: "worker",
      taskRunId: "task-run-curr",
      relation: "report",
      inputId: "curr-rep-in-2",
      originRunId: "r-2",
      originMessageId: "msg-curr-2",
      originInputId: "u-curr-2",
      originPromptExcerpt: "再修复当前列表",
    };
    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [prompt1, ack1, prompt2, ack2],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([
        ["r-prev-question", [historicalQuestionLink]],
        ["r-current", [currentRunReportLink]],
      ]),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([
        ["r-prev-question", new Set(["worker"])],
        ["r-current", new Set(["worker"])],
      ]),
      threadTitlesById: new Map([["worker", "告警排查"]]),
      channelReplies: [
        { id: "rep-hist-answer", runId: "r-current", createdAt: "2026-12-12T10:20:00Z", text: "补充历史提问答复" },
        { id: "rep-missing-hist", runId: "r-current", createdAt: "2026-12-12T10:20:01Z", text: "答复另一条已裁剪的历史提问" },
      ],
    });

    // Cross-run reply in r-current targeting historical inputId finds r-prev-question's edge
    // instead of falling back to r-current's same-task report edge.
    const crossRunResolved = resolveChannelReplyOrigin({
      replyId: "rep-hist-answer",
      runId: "r-current",
      inputId: "hist-q-in-1",
      isReportRun: true,
      links: [currentRunReportLink],
      taskThreadId: "worker",
      originContext: trace.originContext,
    });
    assert.equal(crossRunResolved.originPrompts.length, 1);
    assert.equal(crossRunResolved.originPrompts[0]?.messageId, "msg-hist-1");
    assert.equal(crossRunResolved.originPrompts[0]?.excerpt, "先排查历史告警");
    assert.equal(crossRunResolved.originPrompts[0]?.taskRunId, "task-run-hist");

    // When backend edges carry inputId and reply.inputId matches none of them,
    // conservatively return empty instead of misattributing to r-current's same-task report.
    const unmatchedKnownInput = resolveChannelReplyOrigin({
      replyId: "rep-missing-hist",
      runId: "r-current",
      inputId: "hist-q-missing-999",
      isReportRun: true,
      links: [currentRunReportLink],
      taskThreadId: "worker",
      originContext: trace.originContext,
    });
    assert.deepEqual(unmatchedKnownInput.originPrompts, []);
    assert.equal(unmatchedKnownInput.originAutomation, undefined);
  });
});

it("keeps direct reply traces stable but rechecks adjacency, dispatch identity and titles", () => {
  const user = makeUserMessage("u", "r", { text: "prompt" });
  const reply = makeAssistantMessage("a", "r", "answer");
  const other = makeAssistantMessage("other", "other", "report");
  const cache = { directReplies: new WeakMap() };
  const project = (messages: readonly typeof user[], title = "Title", id = "task-1") => {
    const input = {
      visibleMessages: messages, currentThreadId: "router-1", origin: "https://dokod.local",
      dispatchThreadsByRun: new Map([["r", new Set([id])]]),
      runLinksByRunId: new Map(), relatedThreadsByRun: new Map(),
      threadTitlesById: new Map([[id, title]]),
    };
    const result = buildConversationTaskTrace({ ...input, cache });
    assert.deepEqual(result, buildConversationTaskTrace(input));
    return result.byMessageId.get("a")!;
  };
  const initial = project([user, reply]);
  assert.equal(project([user, reply, other]), initial);
  assert.equal(project([user, reply], "Renamed").taskLinks[0]?.title, "Renamed");
  assert.equal(project([user, reply], "Renamed", "task-2").primaryTaskId, "task-2");
  assert.equal(project([user, other, reply]).originPrompts[0]?.excerpt, "prompt");
});

it("orders each task's report cards, leaving out the replies that dispatched it", () => {
  const m1 = makeAssistantMessage("m1", "r1", "card 1");
  const m2 = makeAssistantMessage("m2", "r2", "card 2");
  const m3 = makeAssistantMessage("m3", "r3", "card 3");
  const m4 = makeAssistantMessage("m4", "r4", "card 4");
  const trace = buildConversationTaskTrace({
    visibleMessages: [m1, m2, m3, m4],
    currentThreadId: "router-1",
    origin: "https://dokod.local",
    dispatchThreadsByRun: new Map([
      ["r1", new Set(["task-b"])],
      ["r2", new Set(["task-c"])],
    ]),
    runLinksByRunId: new Map([
      ["r1", [{ relation: "report", taskThreadId: "task-a" }, { relation: "dispatch", taskThreadId: "task-b", dispatchKind: "continue" }] as never],
      ["r2", [{ relation: "report", taskThreadId: "task-b" }, { relation: "dispatch", taskThreadId: "task-c", dispatchKind: "start" }] as never],
      ["r3", [{ relation: "report", taskThreadId: "task-b" }] as never],
      ["r4", [{ relation: "report", taskThreadId: "task-c" }] as never],
    ]),
    relatedThreadsByRun: new Map([
      ["r1", new Set(["task-a"])],
      ["r2", new Set(["task-b"])],
      ["r3", new Set(["task-b"])],
      ["r4", new Set(["task-c"])],
    ]),
    threadTitlesById: new Map([
      ["task-a", "任务 A"],
      ["task-b", "任务 B"],
      ["task-c", "任务 C"],
    ]),
  });

  const footerTimeline = resolveTaskFooterTimeline(trace, new Map());
  assert.deepEqual(footerTimeline.get("task-b"), ["msg:m2", "msg:m3"]);
  assert.deepEqual(footerTimeline.get("task-c"), ["msg:m4"]);
});

it("uses structured automation inputTitle and never attributes ordinary replies from mention://automation/ prose", () => {
  const autoInput = makeUserMessage("u-auto", "r-auto", {
    text: "Check cluster health",
    inputOrigin: "automation",
    inputTitle: "每日巡检",
  });
  const unrelatedUser = makeUserMessage("u-normal", "r-normal", { text: "列出我的自动化" });
  const normalReplyWithMention = makeAssistantMessage(
    "m-normal-reply",
    "r-normal",
    "你当前启用了 [每日巡检](mention://automation/auto-1)。",
  );
  const autoAsyncReply = makeAssistantMessage("m-auto-reply", "r-auto-report", "巡检一切正常。");

  const trace = buildConversationTaskTrace({
    currentThreadId: "router-1",
    visibleMessages: [autoInput, unrelatedUser, normalReplyWithMention, autoAsyncReply],
    origin: "https://dokod.local",
    runLinksByRunId: new Map([
      [
        "r-auto-report",
        [
          {
            routerConversationId: "router-1",
            routerRunId: "r-auto-report",
            taskThreadId: "worker-auto",
            relation: "report",
            originRunId: "r-auto",
          } as never,
        ],
      ],
    ]),
    dispatchThreadsByRun: new Map(),
    relatedThreadsByRun: new Map([["r-auto-report", new Set(["worker-auto"])]]),
    threadTitlesById: new Map([["worker-auto", "巡检任务"]]),
    channelReplies: [
      {
        id: "rep-normal-mention",
        runId: "r-normal-async",
        createdAt: "2026-12-12T10:05:00Z",
        text: "已查看 [每日巡检](mention://automation/auto-1)",
      },
    ],
  });

  // Ordinary reply mentioning an automation link must not be misattributed as an automation push.
  assert.equal(trace.byMessageId.get("m-normal-reply")?.originAutomation, undefined);
  const channelNormal = resolveChannelReplyOrigin({
    replyId: "rep-normal-mention",
    runId: "r-normal-async",
    originContext: trace.originContext,
  });
  assert.equal(channelNormal.originAutomation, undefined);

  // Genuine automation-triggered report uses structured inputTitle from the origin input.
  assert.deepEqual(trace.byMessageId.get("m-auto-reply")?.originAutomation, {
    title: "每日巡检",
  });
});

it("anchors each dispatch to at most one reply in a mixed Web + IM Run (never duplicating across native and channel replies)", () => {
  const user = makeUserMessage("u1", "run-mixed", { text: "帮忙查一下" }, { occurredAtUnixMs: "1000" });
  const nativeReply = {
    ...makeAssistantMessage("m-native", "run-mixed", "已开始处理"),
    occurredAtUnixMs: "3000",
  } as never;
  const channelRef = {
    id: "ref-router_reply-rep-im",
    threadId: "router-1",
    runId: "run-mixed",
    ordinal: "10",
    role: "system",
    kind: "reference",
    status: "completed",
    reference: { refKind: "router_reply", refId: "rep-im" },
  } as never;
  const channelReplies = [
    {
      id: "rep-im",
      runId: "run-mixed",
      createdAt: new Date(2000).toISOString(),
      text: "已开始处理",
    },
  ];
  const runLinksByRunId = new Map([
    [
      "run-mixed",
      [
        {
          routerConversationId: "router-1",
          routerRunId: "run-mixed",
          taskThreadId: "task-worker-1",
          relation: "dispatch",
          createdAt: new Date(1500).toISOString(),
        } as never,
      ],
    ],
  ]);
  const dispatchThreadsByRun = new Map([["run-mixed", new Set(["task-worker-1"])]]);

  const anchored = anchorConversationDispatches({
    visibleMessages: [user, channelRef, nativeReply],
    channelReplies,
    currentThreadId: "router-1",
    runLinksByRunId,
    dispatchThreadsByRun,
  });

  const onChannel = anchored.byChannelReplyId.get("rep-im")?.has("task-worker-1") ?? false;
  const onNative = anchored.byMessageId.get("m-native")?.has("task-worker-1") ?? false;
  assert.equal(onChannel, true, "earlier IM reply after dispatch claims the dispatch chip");
  assert.equal(onNative, false, "later native Web reply in the same Run does not duplicate the dispatch chip");

  const trace = buildConversationTaskTrace({
    visibleMessages: [user, channelRef, nativeReply],
    currentThreadId: "router-1",
    origin: "https://dokod.local",
    runLinksByRunId,
    dispatchThreadsByRun,
    relatedThreadsByRun: new Map([["run-mixed", new Set(["task-worker-1"])]]),
    threadTitlesById: new Map([["task-worker-1", "排查任务"]]),
    channelReplies,
  });
  assert.deepEqual(trace.byMessageId.get("m-native")?.taskLinks ?? [], []);
});

it("anchors steered dispatch and steered report bubbles strictly via server messageId", () => {
  const userAsk = makeUserMessage("u-1", "run-steered-disp", { text: "并行 SubTask 核实 3 个 P1" });
  const dispatchAck = makeAssistantMessage("m-4f27", "run-steered-disp", "好，已经派 3 个子任务去核实。");
  const userSteer = makeUserMessage("u-steer", "run-steered-disp", { text: "话说为啥你这个 pr 会渲染成这样" });
  const steeredReply = makeAssistantMessage("m-8a4a", "run-steered-disp", "哈哈，那是 PR 胶囊渲染器重复了。");

  const reportAck = makeAssistantMessage("m-rep-1", "run-steered-rep", "三个 P1 核实完毕。");
  const reportSteerUser = makeUserMessage("u-rep-steer", "run-steered-rep", { text: "顺便问一下另一个问题" });
  const reportSteerReply = makeAssistantMessage("m-rep-steer", "run-steered-rep", "另一个问题的回答。");

  const runLinksByRunId = new Map([
    [
      "run-steered-disp",
      [
        {
          routerConversationId: "router-1",
          routerRunId: "run-steered-disp",
          taskThreadId: "task-p1",
          relation: "dispatch",
          dispatchKind: "continue",
          messageId: "m-4f27",
        } as never,
      ],
    ],
    [
      "run-steered-rep",
      [
        {
          routerConversationId: "router-1",
          routerRunId: "run-steered-rep",
          taskThreadId: "task-p1",
          taskRunId: "task-run-b",
          relation: "report",
          messageId: "m-rep-1",
          originRunId: "run-steered-disp",
          originMessageId: "u-1",
          originPromptExcerpt: "并行 SubTask 核实 3 个 P1",
        } as never,
      ],
    ],
  ]);

  const trace = buildConversationTaskTrace({
    visibleMessages: [userAsk, dispatchAck, userSteer, steeredReply, reportAck, reportSteerUser, reportSteerReply],
    currentThreadId: "router-1",
    origin: "https://dokod.local",
    runLinksByRunId,
    dispatchThreadsByRun: new Map([["run-steered-disp", new Set(["task-p1"])]]),
    relatedThreadsByRun: new Map([
      ["run-steered-disp", new Set(["task-p1"])],
      ["run-steered-rep", new Set(["task-p1"])],
    ]),
    threadTitlesById: new Map([["task-p1", "并行 SubTask 核实 3 个 P1"]]),
  });

  // Dispatch chip anchors strictly to m-4f27, never leaking to steered m-8a4a.
  assert.deepEqual(trace.byMessageId.get("m-4f27")?.taskLinks.map((item) => item.threadId), ["task-p1"]);
  assert.deepEqual(trace.byMessageId.get("m-8a4a")?.taskLinks ?? [], []);

  // Report footer/origin anchors strictly to m-rep-1, never leaking to steered m-rep-steer.
  assert.deepEqual(trace.byMessageId.get("m-rep-1")?.taskLinks.map((item) => item.threadId), ["task-p1"]);
  assert.equal(trace.byMessageId.get("m-rep-1")?.originPrompts[0]?.excerpt, "并行 SubTask 核实 3 个 P1");
  assert.deepEqual(trace.byMessageId.get("m-rep-steer")?.taskLinks ?? [], []);
});

it("handles partial skip, settled unanchored runs, same-run report+continue, and per-message dispatchKind", () => {
  // 1. Partial skip (A anchored to m-rep, B skipped without messageId) must NOT leak B onto m-rep or m-steer.
  const mRep = makeAssistantMessage("m-rep", "run-partial-skip", "A 汇报完成");
  const uSteer = makeUserMessage("u-skip-steer", "run-partial-skip", { text: "顺便问一下" });
  const mSteer = makeAssistantMessage("m-skip-steer", "run-partial-skip", "无关回答");

  // 2. Same Run reports A in m-r1 and continues A in m-r2 -> m-r1 keeps report A, m-r2 shows continue A.
  const mR1 = makeAssistantMessage("m-r1", "run-report-continue", "A 第一阶段汇报");
  const mR2 = makeAssistantMessage("m-r2", "run-report-continue", "已继续派给 A 做第二阶段");

  // 3. Same Task started in m-s1 and continued in m-s2 -> distinct dispatchKind per message.
  const mS1 = makeAssistantMessage("m-s1", "run-double-disp", "已新建任务 C");
  const mS2 = makeAssistantMessage("m-s2", "run-double-disp", "已继续跟进任务 C");

  // 4. Settled Run with missing messageId must NOT guess lastReply; active Run DOES anchor transiently.
  const mSettled1 = makeAssistantMessage("m-set-1", "run-settled-unanchored", "第一条回复");
  const mSettled2 = makeAssistantMessage("m-set-2", "run-settled-unanchored", "被 steer 的无关回复");
  const mActive = makeAssistantMessage("m-act-1", "run-active", "正在派发中...");

  const trace = buildConversationTaskTrace({
    visibleMessages: [mRep, uSteer, mSteer, mR1, mR2, mS1, mS2, mSettled1, mSettled2, mActive],
    currentThreadId: "router-1",
    origin: "https://dokod.local",
    runningRunIds: new Set(["run-active"]),
    runLinksByRunId: new Map([
      [
        "run-partial-skip",
        [
          { routerConversationId: "router-1", routerRunId: "run-partial-skip", taskThreadId: "task-a", relation: "report", messageId: "m-rep" } as never,
          { routerConversationId: "router-1", routerRunId: "run-partial-skip", taskThreadId: "task-b", relation: "report" } as never,
        ],
      ],
      [
        "run-report-continue",
        [
          { routerConversationId: "router-1", routerRunId: "run-report-continue", taskThreadId: "task-a", taskRunId: "tr-a1", relation: "report", messageId: "m-r1" } as never,
          { routerConversationId: "router-1", routerRunId: "run-report-continue", taskThreadId: "task-a", relation: "dispatch", dispatchKind: "continue", messageId: "m-r2" } as never,
        ],
      ],
      [
        "run-double-disp",
        [
          { routerConversationId: "router-1", routerRunId: "run-double-disp", taskThreadId: "task-c", relation: "dispatch", dispatchKind: "start", messageId: "m-s1" } as never,
          { routerConversationId: "router-1", routerRunId: "run-double-disp", taskThreadId: "task-c", relation: "dispatch", dispatchKind: "continue", messageId: "m-s2" } as never,
        ],
      ],
      [
        "run-settled-unanchored",
        [
          { routerConversationId: "router-1", routerRunId: "run-settled-unanchored", taskThreadId: "task-d", relation: "dispatch", dispatchKind: "start" } as never,
        ],
      ],
      [
        "run-active",
        [
          { routerConversationId: "router-1", routerRunId: "run-active", taskThreadId: "task-e", relation: "dispatch", dispatchKind: "start" } as never,
        ],
      ],
    ]),
    dispatchThreadsByRun: new Map([
      ["run-report-continue", new Set(["task-a"])],
      ["run-double-disp", new Set(["task-c"])],
      ["run-settled-unanchored", new Set(["task-d"])],
      ["run-active", new Set(["task-e"])],
    ]),
    relatedThreadsByRun: new Map([
      ["run-partial-skip", new Set(["task-a", "task-b"])],
      ["run-report-continue", new Set(["task-a"])],
      ["run-double-disp", new Set(["task-c"])],
      ["run-settled-unanchored", new Set(["task-d"])],
      ["run-active", new Set(["task-e"])],
    ]),
    threadTitlesById: new Map([
      ["task-a", "任务 A"],
      ["task-b", "任务 B"],
      ["task-c", "任务 C"],
      ["task-d", "任务 D"],
      ["task-e", "任务 E"],
    ]),
  });

  // 1. Partial skip: m-rep has only task-a; m-steer has nothing.
  assert.deepEqual(trace.byMessageId.get("m-rep")?.taskLinks.map((item) => item.threadId), ["task-a"]);
  assert.deepEqual(trace.byMessageId.get("m-skip-steer")?.taskLinks ?? [], []);

  // 2. Same-run report + continue A: m-r1 keeps report A, m-r2 shows continue A.
  const r1Links = trace.byMessageId.get("m-r1")?.taskLinks ?? [];
  const r2Links = trace.byMessageId.get("m-r2")?.taskLinks ?? [];
  assert.equal(r1Links.length, 1);
  assert.equal(r1Links[0]?.threadId, "task-a");
  assert.equal(r1Links[0]?.dispatched, undefined);
  assert.equal(r2Links.length, 1);
  assert.equal(r2Links[0]?.threadId, "task-a");
  assert.equal(r2Links[0]?.dispatched, true);
  assert.equal(r2Links[0]?.dispatchKind, "continued");

  // 3. Per-message dispatchKind: m-s1 is dispatched (start), m-s2 is continued.
  assert.equal(trace.byMessageId.get("m-s1")?.taskLinks[0]?.dispatchKind, "dispatched");
  assert.equal(trace.byMessageId.get("m-s2")?.taskLinks[0]?.dispatchKind, "continued");

  // 4. Settled unanchored Run does NOT guess lastReply; active Run DOES anchor transiently.
  assert.deepEqual(trace.byMessageId.get("m-set-1")?.taskLinks ?? [], []);
  assert.deepEqual(trace.byMessageId.get("m-set-2")?.taskLinks ?? [], []);
  assert.deepEqual(trace.byMessageId.get("m-act-1")?.taskLinks.map((item) => item.threadId), ["task-e"]);
});
