import "../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ConversationMessage } from "../../modules/agent/domain/models";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(){return '';}";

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

const {
  stripLeadingMessageQuotesFromDisplayText,
  stripLeadingQuotePrefix,
  stripMarkdownForPlainText,
} = await import("./textPreview.ts");
const {
  buildQuickReplyWithQuote,
  createMessageQuoteMention,
  messageQuoteLabel,
  splitLeadingMessageQuoteMentions,
} = await import("../../modules/agent/domain/messageQuoteMentions.ts");
const { submittedInput } = await import("../../modules/agent/domain/inputMentions.ts");
const {
  messageDisplayText,
  messageRawPromptText,
} = await import("../../modules/agent/domain/replies.ts");
const {
  buildConversationTaskTrace,
  resolveChannelReplyOrigin,
  summarizeOriginText,
} = await import("../../modules/agent/domain/taskContext.ts");
const {
  buildHomeTaskPeekData,
  cleanTaskPrompt,
  cleanTaskReply,
  resolveTaskPeekSummaryState,
} = await import("../../modules/assistant/domain/homeTaskPeek.ts");
const { readTaskOriginalPrompt } = await import(
  "../../modules/assistant/application/taskOriginalPrompt.ts"
);
const {
  taskPeekPromptWindow,
  taskPromptWindow,
} = await import("./taskPromptHistory.ts");
const { resolveStableFloatingPosition } = await import("../floatingHoverPosition.ts");

const QUOTED_ASSISTANT_BODY =
  "实现上可以直接复用现有收藏字段做分组展示，前端改动很轻。要我直接帮你改掉吗？";
const USER_REPLY_TEXT = "直接改，按「置顶 → 进行中 → 最近完成」落地";
const QUICK_CHOICE_COMPOSED = buildQuickReplyWithQuote({
  choice: USER_REPLY_TEXT,
  messageId: "channel-reply:rep-1",
  bodyText: QUOTED_ASSISTANT_BODY,
});
const QUICK_CHOICE_WIRE = submittedInput(QUICK_CHOICE_COMPOSED, () => undefined).text;

describe("stripLeadingQuotePrefix", () => {
  it("strips quick-reply quote mention in both composed and wire forms", () => {
    const bubbleSplit = splitLeadingMessageQuoteMentions(QUICK_CHOICE_WIRE);
    assert.equal(bubbleSplit.quotes.length, 1);
    assert.equal(bubbleSplit.body, USER_REPLY_TEXT);

    assert.equal(stripLeadingQuotePrefix(QUICK_CHOICE_COMPOSED), USER_REPLY_TEXT);
    assert.equal(stripLeadingQuotePrefix(QUICK_CHOICE_WIRE), USER_REPLY_TEXT);
  });

  it("strips non-canonical channel-reply quote prefix separated by newline", () => {
    const mention = createMessageQuoteMention(
      {
        messageId: "channel-reply:rep-2",
        role: "assistant",
        text: QUOTED_ASSISTANT_BODY,
        scope: "message",
      },
      "reply-in-1",
      messageQuoteLabel(QUOTED_ASSISTANT_BODY),
    );
    const wire = submittedInput(`${mention}\n${USER_REPLY_TEXT}`, () => undefined).text;
    assert.equal(stripLeadingQuotePrefix(wire), USER_REPLY_TEXT);
  });

  it("strips short quoted mention (< 32 chars) and multiple consecutive leading quotes", () => {
    const shortQuote = submittedInput(
      `${createMessageQuoteMention({ messageId: "m-1", role: "assistant", text: "要我直接改吗？", scope: "message" }, "q-short")} 直接改`,
      () => undefined,
    ).text;
    assert.equal(stripLeadingQuotePrefix(shortQuote), "直接改");

    const multiQuote = submittedInput(
      `${createMessageQuoteMention({ messageId: "m-1", role: "assistant", text: "第一段方案", scope: "message" }, "q-1")} ${createMessageQuoteMention({ messageId: "m-2", role: "assistant", text: "第二段方案", scope: "message" }, "q-2")}\n两段一起改`,
      () => undefined,
    ).text;
    assert.equal(stripLeadingQuotePrefix(multiQuote), "两段一起改");
  });

  it("keeps inline mid-sentence message quotes and leading non-quote mentions", () => {
    const leadingAndInline =
      "[@“前置引用”](mention://message-quote/q1) 把 [@“Mac mini 上的”](mention://message-quote/q2) 改掉";
    assert.equal(
      stripMarkdownForPlainText(stripLeadingQuotePrefix(leadingAndInline), {
        stripFencedCode: false,
      }),
      "把 “Mac mini 上的” 改掉",
    );

    const leadingDriveMention = "[@design.md](mention://drive-item/d-1) 帮我看下这份文档";
    assert.equal(stripLeadingQuotePrefix(leadingDriveMention), leadingDriveMention);
  });

  it("strips leading Markdown blockquote prefixes while preserving blockquote-only messages", () => {
    const quoted = `> ${QUOTED_ASSISTANT_BODY}\n\n${USER_REPLY_TEXT}`;
    assert.equal(stripLeadingQuotePrefix(quoted), USER_REPLY_TEXT);

    const multiLineQuoted = "> 第一行引用\n>\n> 第二行引用\n按这个改";
    assert.equal(stripLeadingQuotePrefix(multiLineQuoted), "按这个改");

    const quoteOnly = "> 只有引用没有回复正文";
    assert.equal(stripLeadingQuotePrefix(quoteOnly), quoteOnly);

    const mathComparison = ">100ms 才报警\n帮我看下监控";
    assert.equal(stripLeadingQuotePrefix(mathComparison), mathComparison);
  });

  it("strips pre-flattened 32-char messageQuoteLabel prefix with unicode or ASCII ellipsis", () => {
    const label = messageQuoteLabel(QUOTED_ASSISTANT_BODY);
    assert.equal(
      stripLeadingQuotePrefix(`${label} ${USER_REPLY_TEXT}`),
      USER_REPLY_TEXT,
    );
    const asciiEllipsis = `${label.replace("…", "...")} ${USER_REPLY_TEXT}`;
    assert.equal(stripLeadingQuotePrefix(asciiEllipsis), USER_REPLY_TEXT);
  });

  it("preserves quote-only structured mention so summaries never collapse to empty", () => {
    const onlyQuote = "[@“要我直接改吗？”](mention://message-quote/q-only)";
    assert.equal(stripLeadingQuotePrefix(onlyQuote), onlyQuote);
    assert.equal(cleanTaskPrompt(onlyQuote), "“要我直接改吗？”");
  });

  it("does NOT strip ordinary user prompts starting with Chinese or English quotation marks", () => {
    const cases = [
      "“直接改”这个方案我觉得可以",
      "“实现上可以直接复用现有收藏字段” 这句话能展开说说吗？",
      "“等等…” 我想先确认一下这个改动的影响面",
      "“这里有一段超过三十二个字但是没有省略号的普通中文引号开头的用户原话” 帮我润色一下",
      "\"direct fix\" please apply this now",
      "\"This is a long English quoted sentence with ellipsis...\" please explain why",
    ];
    for (const prompt of cases) {
      assert.equal(stripLeadingQuotePrefix(prompt), prompt, `unexpected strip for: ${prompt}`);
      assert.equal(cleanTaskPrompt(prompt), prompt, `cleanTaskPrompt altered: ${prompt}`);
      assert.equal(
        summarizeOriginText(prompt).excerpt,
        prompt,
        `summarizeOriginText altered: ${prompt}`,
      );
    }
  });
});

describe("TaskPeekCard prompt extraction (Figure 1)", () => {
  it("strips leading quote prefix in buildHomeTaskPeekData and readTaskOriginalPrompt", async () => {
    const thread = {
      id: "task-1",
      title: "任务置顶分组",
      status: "completed",
      preview: {
        userRunCount: 1,
        firstRunInput: { inputId: "w-in-1", runId: "w-run-1" },
        currentRun: {
          runId: "w-run-1",
          input: { inputId: "w-in-1", runId: "w-run-1" },
        },
      },
    } as never;

    const handoff = {
      handoffId: "h-1",
      routerConversationId: "router-1",
      sourceRunId: "r-run-1",
      taskThreadId: "task-1",
      title: "任务置顶分组",
      updatedAt: "2026-12-12T00:00:00Z",
      firstRunPromptExcerpt: QUICK_CHOICE_WIRE,
      lastRun: {
        runId: "w-run-1",
        sourceRunId: "r-run-1",
        status: "completed",
        userPromptExcerpt: QUICK_CHOICE_WIRE,
      },
    } as never;

    const peek = buildHomeTaskPeekData({
      thread,
      status: "done",
      handoffs: [handoff],
      inboxItems: [],
    });
    assert.equal(peek.originalPrompt, USER_REPLY_TEXT);

    const page = await readTaskOriginalPrompt(
      {
        taskHandoff: async () => handoff,
        originalPrompts: async () => ({ "w-in-1": { text: QUICK_CHOICE_WIRE } }),
        taskDialogue: async () => ({
          messages: [
            {
              id: "wm-1",
              threadId: "task-1",
              runId: "w-run-1",
              role: "user",
              kind: "text",
              input: {
                inputId: "w-in-1",
                inputOrigin: "assistant",
                text: "Router wrapped prompt",
              },
            },
            {
              id: "wm-2",
              threadId: "task-1",
              runId: "w-run-1",
              role: "assistant",
              kind: "text",
              semantics: { userVisibleAssistantResponse: true },
              textBody: { text: "> 结论：已完成分组展示\n\n细节已验证。" },
            },
          ],
          runs: [],
          hasMore: false,
          nextHistoryCursor: "",
        }) as never,
      },
      peek.promptQuery!,
      new AbortController().signal,
    );

    assert.ok(page.rounds);
    assert.equal(page.rounds.length, 1);
    assert.equal(page.rounds[0]!.text, USER_REPLY_TEXT);
    // Assistant replies starting with a Markdown blockquote must NOT lose their first line.
    assert.equal(page.rounds[0]!.reply, "结论：已完成分组展示 细节已验证。");
    assert.equal(cleanTaskReply("> 结论：已完成\n\n详细说明"), "结论：已完成 详细说明");

    const win = taskPeekPromptWindow(page.rounds, "w-run-1", peek.originalPrompt);
    assert.equal(win.text, USER_REPLY_TEXT);
  });
});

describe("Main conversation origin header (Figure 2)", () => {
  it("strips leading quote prefix from user message (even when server displayText flattened it) and matches originPromptExcerpt", () => {
    const serverFlattenedDisplayText = `${messageQuoteLabel(QUOTED_ASSISTANT_BODY)} ${USER_REPLY_TEXT}`;
    const userMsg = {
      id: "msg-user-1",
      threadId: "router-1",
      runId: "r-run-1",
      role: "user",
      kind: "text",
      status: "completed",
      displayText: serverFlattenedDisplayText,
      input: {
        text: QUICK_CHOICE_WIRE,
        inputId: "in-1",
      },
    } as never;
    const fillerAssistant = {
      id: "msg-asst-1",
      threadId: "router-1",
      runId: "r-run-1",
      role: "assistant",
      kind: "text",
      status: "completed",
      textBody: { text: "好的，已派发执行。" },
      semantics: { userVisibleAssistantResponse: true },
    } as never;
    const reportAssistant = {
      id: "msg-asst-2",
      threadId: "router-1",
      runId: "r-run-2",
      role: "assistant",
      kind: "text",
      status: "completed",
      textBody: { text: "已完成，按「置顶 → 进行中 → 最近完成」展示。" },
      semantics: { userVisibleAssistantResponse: true },
    } as never;

    assert.equal(messageRawPromptText(userMsg), USER_REPLY_TEXT);
    assert.equal(messageDisplayText(userMsg), USER_REPLY_TEXT);

    const runLinksByRunId = new Map([
      [
        "r-run-2",
        [
          {
            routerConversationId: "router-1",
            routerRunId: "r-run-2",
            taskThreadId: "task-1",
            handoffId: "h-1",
            taskRunId: "w-run-1",
            relation: "report",
            originRunId: "r-run-1",
            originMessageId: "msg-user-1",
            originPromptExcerpt: QUICK_CHOICE_WIRE,
          },
        ],
      ],
    ]);

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [userMsg, fillerAssistant, reportAssistant],
      origin: "https://dokod.local",
      runLinksByRunId,
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([["r-run-2", new Set(["task-1"])]]),
      threadTitlesById: new Map([["task-1", "任务置顶分组"]]),
      channelReplies: [
        { id: "rep-final", runId: "r-run-2", createdAt: "2026-12-12T00:05:00Z" },
      ],
    });

    const reportTrace = trace.byMessageId.get("msg-asst-2");
    assert.ok(reportTrace);
    assert.equal(reportTrace.originPrompts.length, 1);
    assert.equal(reportTrace.originPrompts[0]!.excerpt, USER_REPLY_TEXT);
    // The stored message ID stays available for jump-to-original.
    assert.equal(reportTrace.originPrompts[0]!.messageId, "msg-user-1");

    // Verify consistency with taskPromptWindow used by AssistantOriginHeader.
    const { current } = taskPromptWindow(
      [{ inputId: "w-in-1", runId: "w-run-1", text: cleanTaskPrompt(QUICK_CHOICE_WIRE) }],
      "w-run-1",
      reportTrace.originPrompts[0],
    );
    assert.equal(current?.text, USER_REPLY_TEXT);

    // Also verify channel reply origin resolution.
    const channelOrigin = resolveChannelReplyOrigin({
      replyId: "rep-final",
      runId: "r-run-2",
      links: runLinksByRunId.get("r-run-2"),
      taskThreadId: "task-1",
      originContext: trace.originContext,
    });
    assert.equal(channelOrigin.originPrompts.length, 1);
    assert.equal(channelOrigin.originPrompts[0]!.excerpt, USER_REPLY_TEXT);
    assert.equal(channelOrigin.originPrompts[0]!.messageId, "msg-user-1");
  });

  it("handles bodyTruncated user messages with leading quote mentions by stripping exact labels from displayText", () => {
    const longBody = "这是很长的用户正文内容".repeat(45);
    const shortQuoteMention = "[@“要我直接改吗？”](mention://message-quote/q-short)";
    const truncatedRaw = `${shortQuoteMention} ${longBody.slice(0, 120)}`;
    const fullDisplayText = `“要我直接改吗？” ${longBody}`;

    assert.equal(
      stripLeadingMessageQuotesFromDisplayText(truncatedRaw, fullDisplayText),
      longBody,
    );

    const truncatedUserMsg = {
      id: "msg-trunc-1",
      threadId: "router-1",
      runId: "r-run-1",
      role: "user",
      kind: "text",
      status: "completed",
      bodyTruncated: true,
      displayText: fullDisplayText,
      input: { text: truncatedRaw, inputId: "in-trunc" },
    } as never;

    assert.equal(messageRawPromptText(truncatedUserMsg), longBody);
    assert.equal(summarizeOriginText(messageRawPromptText(truncatedUserMsg)).truncated, true);
    assert.equal(
      summarizeOriginText(messageRawPromptText(truncatedUserMsg)).excerpt,
      longBody.slice(0, 400),
    );
  });

  it("preserves ordinary quoted user message in origin header without false stripping", () => {
    const normalPrompt = "“直接改”这个选项具体会改哪些文件？";
    const userMsg = {
      id: "msg-user-normal",
      threadId: "router-1",
      runId: "r-run-1",
      role: "user",
      kind: "text",
      status: "completed",
      input: { text: normalPrompt, inputId: "in-normal" },
    } as never;
    const filler = {
      id: "msg-asst-filler",
      threadId: "router-1",
      runId: "r-run-1",
      role: "assistant",
      kind: "text",
      status: "completed",
      textBody: { text: "正在查看" },
      semantics: { userVisibleAssistantResponse: true },
    } as never;
    const report = {
      id: "msg-asst-report",
      threadId: "router-1",
      runId: "r-run-2",
      role: "assistant",
      kind: "text",
      status: "completed",
      textBody: { text: "主要改 3 个文件。" },
      semantics: { userVisibleAssistantResponse: true },
    } as never;

    const trace = buildConversationTaskTrace({
      currentThreadId: "router-1",
      visibleMessages: [userMsg, filler, report],
      origin: "https://dokod.local",
      runLinksByRunId: new Map([
        [
          "r-run-2",
          [
            {
              routerConversationId: "router-1",
              routerRunId: "r-run-2",
              taskThreadId: "task-1",
              handoffId: "h-1",
              taskRunId: "w-run-1",
              relation: "report",
              originRunId: "r-run-1",
              originMessageId: "msg-user-normal",
              originPromptExcerpt: normalPrompt,
            },
          ],
        ],
      ]),
      dispatchThreadsByRun: new Map(),
      relatedThreadsByRun: new Map([["r-run-2", new Set(["task-1"])]]),
      threadTitlesById: new Map([["task-1", "排查改动范围"]]),
    });

    const reportTrace = trace.byMessageId.get("msg-asst-report");
    assert.equal(reportTrace?.originPrompts[0]?.excerpt, normalPrompt);
    assert.equal(reportTrace?.originPrompts[0]?.messageId, "msg-user-normal");
  });
});

describe("TaskPeekCard summary row state", () => {

});

describe("FloatingHoverPopover anti-jump placement", () => {

});
