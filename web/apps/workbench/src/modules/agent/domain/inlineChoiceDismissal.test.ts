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
  extractDurableChoiceAnswerEntries,
  MAX_ACTIVE_INLINE_CHOICE_GROUPS,
  MAX_UNQUOTED_USER_MESSAGES_AFTER_CHOICES,
  choiceTaskStatuses,
  resolveChoiceGroups,
  resolveDismissedChoiceMessageIds,
} = await import("./inlineChoiceDismissal.ts");
const {
  buildQuickReplyWithQuote,
  createMessageQuoteMention,
  extractQuickReplySelectionFromInput,
  hasMessageQuoteMention,
  splitLeadingMessageQuoteMentions,
} = await import("./messageQuoteMentions.ts");
const { mentionPayloads, submittedInput } = await import("./inputMentions.ts");
const { canCanonicalReplyTo, draftReply } = await import("./replies.ts");

const CHOICES_MARKDOWN = "下一步想怎么继续？\n\n```choices\n提交 PR\n再补几个单测\n```";

function makeMessage(overrides: {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly runId: string;
  readonly text: string;
  readonly createdAtMs: number;
  readonly status?: string;
  readonly inputId?: string;
  readonly replyToMessageId?: string;
  readonly messageQuotes?: readonly { readonly id: string; readonly messageId: string; readonly role: "user" | "assistant"; readonly text: string }[];
}) {
  return {
    id: overrides.id,
    threadId: "router-1",
    runId: overrides.runId,
    commandId: "",
    ordinal: "0",
    version: "1",
    role: overrides.role,
    kind: "text",
    status: overrides.status ?? "completed",
    occurredAtUnixMs: String(overrides.createdAtMs),
    createdAtUnixMs: String(overrides.createdAtMs),
    ...(overrides.role === "assistant"
      ? {
          agentItem: {
            text: overrides.text,
            item: { assistantText: { text: overrides.text } },
          },
        }
      : {
          input: {
            text: overrides.text,
            ...(overrides.inputId ? { inputId: overrides.inputId } : {}),
            ...(overrides.replyToMessageId
              ? {
                  replyTo: {
                    target: { messageId: overrides.replyToMessageId, version: "1" },
                    role: "assistant" as const,
                    excerpt: "quote",
                    truncated: false,
                    runId: "",
                    sourceThreadId: "router-1",
                  },
                }
              : {}),
            ...(overrides.messageQuotes ? { messageQuotes: [...overrides.messageQuotes] } : {}),
          },
        }),
  } as any;
}

function makeRun(id: string, state = "completed", createdAt?: string) {
  return { run: { id, state, ...(createdAt ? { createdAt } : {}) } };
}

describe("resolveDismissedChoiceMessageIds", () => {
  describe("signal 1: user quote-reply dismissal (live and after reload)", () => {
    it("dismisses a normal assistant message immediately on pending/queued replyTo and keeps it dismissed after reload", () => {
      const assistant = makeMessage({
        id: "msg-a1",
        role: "assistant",
        runId: "run-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 1_000,
      });

      // Before quoting -> still visible
      assert.deepEqual(
        [...resolveDismissedChoiceMessageIds({ messages: [assistant], runs: [makeRun("run-1")] })],
        [],
      );

      // Immediately when pendingInput carries replyTo
      const livePending = resolveDismissedChoiceMessageIds({
        messages: [assistant],
        runs: [makeRun("run-1")],
        pendingInputs: [
          {
            id: "sub-1",
            text: "先补单测吧",
            replyTo: { target: { messageId: "msg-a1" } },
          },
        ],
      });
      assert.equal(livePending.has("msg-a1"), true);

      // Immediately when queuedInputs carries replyTo
      const liveQueued = resolveDismissedChoiceMessageIds({
        messages: [assistant],
        runs: [makeRun("run-1")],
        queuedInputs: [
          {
            id: "sub-q1",
            text: "排队回复一下",
            replyTo: { target: { messageId: "msg-a1" } },
          },
        ],
      });
      assert.equal(liveQueued.has("msg-a1"), true);

      // After reload: persisted canonical user message carries input.replyTo (no pending/queued state)
      const persistedUser = makeMessage({
        id: "msg-u2",
        role: "user",
        runId: "run-2",
        text: "先补单测吧",
        createdAtMs: 2_000,
        replyToMessageId: "msg-a1",
      });
      const reloaded = resolveDismissedChoiceMessageIds({
        messages: [assistant, persistedUser],
        runs: [makeRun("run-1"), makeRun("run-2")],
      });
      assert.equal(reloaded.has("msg-a1"), true);
    });

    it("dismisses a channelReply immediately on replyTo and after reload via persisted messageQuotes / mentions (supporting both attachment ID and raw reply ID)", () => {
      const reply = {
        id: "channel-reply:rep-1",
        rawId: "rep-1",
        runId: "run-2",
        text: CHOICES_MARKDOWN,
        createdAtMs: 2_000,
      };

      // Live: pendingInput quotes attachment ID
      const liveByAttachmentId = resolveDismissedChoiceMessageIds({
        messages: [],
        runs: [makeRun("run-2")],
        channelReplies: [reply],
        pendingInputs: [
          {
            id: "sub-1",
            text: "继续这个方案",
            replyTo: { target: { messageId: "channel-reply:rep-1" } },
          },
        ],
      });
      assert.equal(liveByAttachmentId.has("channel-reply:rep-1"), true);

      // Live: pendingInput quotes raw reply ID even when rawId is omitted (derived from channel-reply: prefix)
      const liveByRawId = resolveDismissedChoiceMessageIds({
        messages: [],
        runs: [makeRun("run-2")],
        channelReplies: [{ id: reply.id, runId: reply.runId, text: reply.text, createdAtMs: reply.createdAtMs }],
        pendingInputs: [
          {
            id: "sub-2",
            text: "继续这个方案",
            replyTo: { target: { messageId: "rep-1" } },
          },
        ],
      });
      assert.equal(liveByRawId.has("channel-reply:rep-1"), true);

      const mention = createMessageQuoteMention(
        {
          messageId: "channel-reply:rep-1",
          role: "assistant",
          text: "下一步想怎么继续？",
          scope: "message",
        },
        "reply-sub-1",
      );
      const wire = submittedInput(`${mention}\n继续这个方案`);
      const persistedUser = makeMessage({
        id: "msg-u3",
        role: "user",
        runId: "run-3",
        text: wire.text,
        createdAtMs: 3_000,
        messageQuotes: wire.mentions.messageQuotes,
      });
      const reloaded = resolveDismissedChoiceMessageIds({
        messages: [persistedUser],
        runs: [makeRun("run-2"), makeRun("run-3")],
        channelReplies: [reply],
        mentions: mentionPayloads([wire.mentions]),
      });
      assert.equal(reloaded.has("channel-reply:rep-1"), true);
    });

    it("does not dismiss when a user quote-reply failed to send, and preserves replyTo on represented in-flight messages", () => {
      const assistant = makeMessage({
        id: "msg-a1",
        role: "assistant",
        runId: "run-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 1_000,
      });
      const failedReply = makeMessage({
        id: "msg-u-failed",
        role: "user",
        runId: "run-2",
        text: "先补单测",
        createdAtMs: 2_000,
        status: "failed",
        replyToMessageId: "msg-a1",
      });
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [assistant, failedReply],
          runs: [makeRun("run-1")],
        }).has("msg-a1"),
        false,
      );

      // In-flight represented message (e.g. unreadGuidanceMessage missing messageQuotes) + pendingInput with replyTo
      const representedGuidance = makeMessage({
        id: "client-submit:user:sub-1",
        role: "user",
        runId: "run-1",
        text: "继续",
        createdAtMs: 2_000,
        status: "accepted",
        inputId: "sub-1",
      });
      const dismissed = resolveDismissedChoiceMessageIds({
        messages: [assistant, representedGuidance],
        runs: [makeRun("run-1")],
        pendingInputs: [
          {
            id: "sub-1",
            text: "继续",
            replyTo: { target: { messageId: "msg-a1" } },
          },
        ],
      });
      assert.equal(dismissed.has("msg-a1"), true);
    });
  });

  describe("signal 2: linked task restarted or superseded by subsequent dispatch / new report", () => {
    it("dismisses a report channelReply when its linked task re-enters running", () => {
      const report = {
        id: "channel-reply:rep-1",
        rawId: "rep-1",
        runId: "run-2",
        text: CHOICES_MARKDOWN,
        createdAtMs: 2_000,
        taskLinks: [{ threadId: "task-1" }],
      };

      // Completed -> stays visible
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [],
          runs: [makeRun("run-2")],
          channelReplies: [report],
          taskStatuses: new Map([["task-1", "completed"]]),
        }).has("channel-reply:rep-1"),
        false,
      );

      // Re-entered running via taskStatuses -> dismissed
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [],
          runs: [makeRun("run-2")],
          channelReplies: [report],
          taskStatuses: new Map([["task-1", "running"]]),
        }).has("channel-reply:rep-1"),
        true,
      );

      // Re-entered running via replyRunningThreadIds on settled run -> dismissed
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [],
          runs: [makeRun("run-2")],
          channelReplies: [{ ...report, runningTaskIds: new Set(["task-1"]) }],
        }).has("channel-reply:rep-1"),
        true,
      );

      // Re-entered running via workDispatches when taskStatuses has no entry -> dismissed
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [],
          runs: [makeRun("run-2")],
          channelReplies: [report],
          workDispatches: [
            {
              taskThreadId: "task-1",
              sourceRunId: "run-1",
              phase: "running",
              lastRun: { sourceRunId: "run-3", status: "running" },
            },
          ],
        }).has("channel-reply:rep-1"),
        true,
      );
    });

    it("dismisses an old report when superseded by a subsequent dispatch or newer report, while keeping the newer report active", () => {
      const user1 = makeMessage({
        id: "u1",
        role: "user",
        runId: "run-1",
        text: "帮我实现功能",
        createdAtMs: 1_000,
      });
      const user2 = makeMessage({
        id: "u2",
        role: "user",
        runId: "run-3",
        text: "再把边界单测补齐",
        createdAtMs: 3_000,
      });

      const oldReport = {
        id: "channel-reply:rep-1",
        rawId: "rep-1",
        runId: "run-2",
        text: CHOICES_MARKDOWN,
        createdAtMs: 2_000,
        taskLinks: [{ threadId: "task-1" }],
      };

      // Case A: Subsequent dispatch run-3 occurred after run-2 (even if task-1 already settled without a new report)
      const afterSubsequentDispatch = resolveDismissedChoiceMessageIds({
        messages: [user1, user2],
        runs: [makeRun("run-1"), makeRun("run-2"), makeRun("run-3")],
        channelReplies: [oldReport],
        taskStatuses: new Map([["task-1", "completed"]]),
        dispatchThreadsByRun: new Map([
          ["run-1", new Set(["task-1"])],
          ["run-3", new Set(["task-1"])],
        ]),
      });
      assert.equal(afterSubsequentDispatch.has("channel-reply:rep-1"), true);

      // Case B: Only earlier dispatch run-1 exists (BEFORE run-2) -> must NOT dismiss oldReport
      const onlyEarlierDispatch = resolveDismissedChoiceMessageIds({
        messages: [user1],
        runs: [makeRun("run-1"), makeRun("run-2")],
        channelReplies: [oldReport],
        taskStatuses: new Map([["task-1", "completed"]]),
        dispatchThreadsByRun: new Map([["run-1", new Set(["task-1"])]]),
      });
      assert.equal(onlyEarlierDispatch.has("channel-reply:rep-1"), false);

      // Case C: Newer report channel-reply:rep-2 arrives in run-4 (even without choices, or with its own choices)
      const newReportWithoutChoices = {
        id: "channel-reply:rep-2",
        rawId: "rep-2",
        runId: "run-4",
        text: "第二轮已完成。",
        createdAtMs: 4_000,
        taskLinks: [{ threadId: "task-1" }],
      };
      const supersededByPlainReport = resolveDismissedChoiceMessageIds({
        messages: [user1, user2],
        runs: [makeRun("run-1"), makeRun("run-2"), makeRun("run-3"), makeRun("run-4")],
        channelReplies: [oldReport, newReportWithoutChoices],
        taskStatuses: new Map([["task-1", "completed"]]),
      });
      assert.equal(supersededByPlainReport.has("channel-reply:rep-1"), true);

      const newReportWithChoices = {
        ...newReportWithoutChoices,
        text: CHOICES_MARKDOWN,
      };
      const multiRound = resolveDismissedChoiceMessageIds({
        messages: [user1, user2],
        runs: [makeRun("run-1"), makeRun("run-2"), makeRun("run-3"), makeRun("run-4")],
        channelReplies: [
          { ...oldReport, supersededTaskIds: new Set(["task-1"]) },
          newReportWithChoices,
        ],
        taskStatuses: new Map([["task-1", "completed"]]),
        dispatchThreadsByRun: new Map([
          ["run-1", new Set(["task-1"])],
          ["run-3", new Set(["task-1"])],
        ]),
      });
      assert.equal(multiRound.has("channel-reply:rep-1"), true);
      assert.equal(multiRound.has("channel-reply:rep-2"), false);
    });

    it("also auto-dismisses normal assistant report messages when their linked task restarts or is superseded", () => {
      const reportMsg = makeMessage({
        id: "msg-report-1",
        role: "assistant",
        runId: "run-2",
        text: CHOICES_MARKDOWN,
        createdAtMs: 2_000,
      });
      const dispatchMsg = makeMessage({
        id: "msg-dispatch-2",
        role: "assistant",
        runId: "run-3",
        text: "已继续派发任务。",
        createdAtMs: 3_000,
      });

      const taskLinksByMsg = new Map([
        ["msg-report-1", { taskLinks: [{ threadId: "task-1" }] }],
        ["msg-dispatch-2", { taskLinks: [{ threadId: "task-1", dispatched: true }] }],
      ]);

      // Before continuation -> stays visible
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [reportMsg],
          runs: [makeRun("run-2")],
          messageTaskLinksByMessageId: taskLinksByMsg,
          taskStatuses: new Map([["task-1", "completed"]]),
        }).has("msg-report-1"),
        false,
      );

      // After continuation dispatch message -> old report dismissed
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [reportMsg, dispatchMsg],
          runs: [makeRun("run-2"), makeRun("run-3")],
          messageTaskLinksByMessageId: taskLinksByMsg,
          taskStatuses: new Map([["task-1", "completed"]]),
        }).has("msg-report-1"),
        true,
      );

      // Running task -> old report dismissed
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [reportMsg],
          runs: [makeRun("run-2")],
          messageTaskLinksByMessageId: taskLinksByMsg,
          taskStatuses: new Map([["task-1", "running"]]),
        }).has("msg-report-1"),
        true,
      );
    });

    it("handles unanchored channelReplies by timestamp against earlier vs subsequent dispatches", () => {
      const user1 = makeMessage({
        id: "u1",
        role: "user",
        runId: "run-1",
        text: "启动任务",
        createdAtMs: 1_000,
      });
      const unanchoredReport = {
        id: "channel-reply:unanchored-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 2_000,
        taskLinks: [{ threadId: "task-1" }],
      };

      // Only earlier dispatch run-1 (at 1_000 < 2_000) -> stays visible
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [user1],
          runs: [makeRun("run-1", "completed", "2026-12-12T00:00:01.000Z")],
          channelReplies: [unanchoredReport],
          taskStatuses: new Map([["task-1", "completed"]]),
          dispatchThreadsByRun: new Map([["run-1", new Set(["task-1"])]]),
        }).has("channel-reply:unanchored-1"),
        false,
      );

      // Subsequent dispatch run-3 (at 3_000 > 2_000) -> dismissed
      const user2 = makeMessage({
        id: "u2",
        role: "user",
        runId: "run-3",
        text: "按方案 A 继续",
        createdAtMs: 3_000,
      });
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [user1, user2],
          runs: [makeRun("run-1"), makeRun("run-3")],
          channelReplies: [unanchoredReport],
          taskStatuses: new Map([["task-1", "completed"]]),
          dispatchThreadsByRun: new Map([
            ["run-1", new Set(["task-1"])],
            ["run-3", new Set(["task-1"])],
          ]),
        }).has("channel-reply:unanchored-1"),
        true,
      );
    });
  });

  describe("critical boundaries (prevent false positives)", () => {
    it("does NOT dismiss a dispatch/continue acknowledgment message when its dispatched task is running or later reports", () => {
      const dispatchMsg = makeMessage({
        id: "msg-dispatch-1",
        role: "assistant",
        runId: "run-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 1_000,
      });
      const dispatchReply = {
        id: "channel-reply:dispatch-1",
        rawId: "dispatch-1",
        runId: "run-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 1_100,
        taskLinks: [{ threadId: "task-1", dispatched: true }],
      };
      const laterReport = {
        id: "channel-reply:rep-2",
        rawId: "rep-2",
        runId: "run-2",
        text: "任务已完成",
        createdAtMs: 2_000,
        taskLinks: [{ threadId: "task-1" }],
      };

      const dismissed = resolveDismissedChoiceMessageIds({
        messages: [dispatchMsg],
        runs: [makeRun("run-1"), makeRun("run-2")],
        channelReplies: [dispatchReply, laterReport],
        messageTaskLinksByMessageId: new Map([
          ["msg-dispatch-1", { taskLinks: [{ threadId: "task-1", dispatched: true }] }],
        ]),
        taskStatuses: new Map([["task-1", "running"]]),
        dispatchThreadsByRun: new Map([["run-1", new Set(["task-1"])]]),
      });

      assert.equal(dismissed.has("msg-dispatch-1"), false);
      assert.equal(dismissed.has("channel-reply:dispatch-1"), false);
    });

    it("does NOT dismiss a report/question message while its linked task is waiting for user input, and does NOT flicker during its own active run", () => {
      const questionReport = {
        id: "channel-reply:q-1",
        rawId: "q-1",
        runId: "run-2",
        text: CHOICES_MARKDOWN,
        createdAtMs: 2_000,
        taskLinks: [{ threadId: "task-1" }],
        runningTaskIds: new Set(["task-1"]),
      };

      // Task status is waiting -> must stay visible even if caller passed runningTaskIds
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [],
          runs: [makeRun("run-2")],
          channelReplies: [questionReport],
          taskStatuses: new Map([["task-1", "waiting"]]),
          workDispatches: [
            {
              taskThreadId: "task-1",
              sourceRunId: "run-1",
              phase: "running",
              question: { pending: true },
            },
          ],
        }).has("channel-reply:q-1"),
        false,
      );

      // Own router run is still active and taskStatuses has not populated task-1 -> ignore synthetic runningTaskIds fallback
      assert.equal(
        resolveDismissedChoiceMessageIds({
          messages: [],
          runs: [makeRun("run-2", "running")],
          channelReplies: [questionReport],
          taskStatuses: new Map(),
        }).has("channel-reply:q-1"),
        false,
      );
    });

    it("does NOT dismiss a plain assistant message without tasks or a report for an unrelated task when user sends plain messages", () => {
      const plainAssistant = makeMessage({
        id: "msg-plain",
        role: "assistant",
        runId: "run-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 1_000,
      });
      const reportTask1 = {
        id: "channel-reply:rep-t1",
        rawId: "rep-t1",
        runId: "run-2",
        text: CHOICES_MARKDOWN,
        createdAtMs: 2_000,
        taskLinks: [
          { threadId: "task-1" },
          { threadId: "task-2", dispatched: true },
        ],
      };
      const unrelatedUser = makeMessage({
        id: "msg-u3",
        role: "user",
        runId: "run-3",
        text: "顺便帮我看下另一个问题",
        createdAtMs: 3_000,
      });

      const dismissed = resolveDismissedChoiceMessageIds({
        messages: [plainAssistant, unrelatedUser],
        runs: [makeRun("run-1"), makeRun("run-2"), makeRun("run-3")],
        channelReplies: [reportTask1],
        taskStatuses: new Map([
          ["task-1", "completed"],
          ["task-2", "running"],
        ]),
        dispatchThreadsByRun: new Map([["run-3", new Set(["task-2"])]]),
      });

      assert.equal(dismissed.has("msg-plain"), false);
      assert.equal(dismissed.has("channel-reply:rep-t1"), false);
    });
  });

  describe("original choice-click flow remains intact", () => {
    it("clicking a choice button quotes and dismisses only that message while preserving quick-reply selection extraction", () => {
      const msg1 = makeMessage({
        id: "msg-1",
        role: "assistant",
        runId: "run-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 1_000,
      });
      const msg2 = makeMessage({
        id: "msg-2",
        role: "assistant",
        runId: "run-2",
        text: CHOICES_MARKDOWN,
        createdAtMs: 2_000,
      });

      const clickedText = buildQuickReplyWithQuote({
        choice: "提交 PR",
        messageId: "msg-1",
        bodyText: "下一步想怎么继续？",
      });

      // Live extraction & dismissal
      const liveSelection = extractQuickReplySelectionFromInput(clickedText);
      assert.deepEqual(liveSelection, { messageId: "msg-1", choice: "提交 PR" });
      const liveDismissed = resolveDismissedChoiceMessageIds({
        messages: [msg1, msg2],
        runs: [makeRun("run-1"), makeRun("run-2")],
        pendingInputs: [{ id: "click-1", text: clickedText }],
      });
      assert.equal(liveDismissed.has("msg-1"), true);
      assert.equal(liveDismissed.has("msg-2"), false);

      // Persisted reload extraction & dismissal
      const wire = submittedInput(clickedText);
      const mentions = mentionPayloads([wire.mentions]);
      const reloadedSelection = extractQuickReplySelectionFromInput(wire.text, mentions);
      assert.deepEqual(reloadedSelection, { messageId: "msg-1", choice: "提交 PR" });
      const userClickMsg = makeMessage({
        id: "msg-u3",
        role: "user",
        runId: "run-3",
        text: wire.text,
        createdAtMs: 3_000,
        messageQuotes: wire.mentions.messageQuotes,
      });
      const reloadedDismissed = resolveDismissedChoiceMessageIds({
        messages: [msg1, msg2, userClickMsg],
        runs: [makeRun("run-1"), makeRun("run-2"), makeRun("run-3")],
        mentions,
      });
      assert.equal(reloadedDismissed.has("msg-1"), true);
      assert.equal(reloadedDismissed.has("msg-2"), false);
    });
  });

  describe("router vs task count eviction policy", () => {
    it("disables 8/10 count-based auto-eviction in main/Router conversations while keeping exact answer & stale-task dismissal", () => {
      const messages = [];
      const runs = [];
      // 14 concurrent assistant messages with choices (> MAX_ACTIVE_INLINE_CHOICE_GROUPS = 10)
      for (let i = 1; i <= MAX_ACTIVE_INLINE_CHOICE_GROUPS + 4; i += 1) {
        messages.push(
          makeMessage({
            id: `msg-a${i}`,
            role: "assistant",
            runId: `run-a${i}`,
            text: CHOICES_MARKDOWN,
            createdAtMs: i * 1_000,
          }),
        );
        runs.push(makeRun(`run-a${i}`));
      }
      // 12 unquoted user messages afterwards (> MAX_UNQUOTED_USER_MESSAGES_AFTER_CHOICES = 8)
      for (let j = 1; j <= MAX_UNQUOTED_USER_MESSAGES_AFTER_CHOICES + 4; j += 1) {
        messages.push(
          makeMessage({
            id: `msg-u${j}`,
            role: "user",
            runId: `run-u${j}`,
            text: `并发话题 ${j}`,
            createdAtMs: (100 + j) * 1_000,
          }),
        );
        runs.push(makeRun(`run-u${j}`));
      }
      // Explicitly answer msg-a2 via canonical replyTo
      messages.push(
        makeMessage({
          id: "msg-answer-2",
          role: "user",
          runId: "run-answer-2",
          text: "提交 PR",
          createdAtMs: 200_000,
          replyToMessageId: "msg-a2",
        }),
      );
      runs.push(makeRun("run-answer-2"));

      const taskLinksByMsg = new Map([
        ["msg-a3", { taskLinks: [{ threadId: "task-stale" }] }],
      ]);

      // Main/Router conversation: NO count eviction — ONLY answered (msg-a2) and stale-task (msg-a3) dismiss
      const routerDismissed = resolveDismissedChoiceMessageIds({
        messages,
        runs,
        isRouterConversation: true,
        messageTaskLinksByMessageId: taskLinksByMsg,
        taskStatuses: new Map([["task-stale", "running"]]),
      });
      assert.equal(routerDismissed.has("msg-a1"), false);
      assert.equal(routerDismissed.has("msg-a2"), true);
      assert.equal(routerDismissed.has("msg-a3"), true);
      assert.equal(routerDismissed.has("msg-a4"), false);
      assert.equal(routerDismissed.size, 2);

      // Ordinary task conversation: continues enforcing 8/10 count eviction
      const taskGroups = resolveChoiceGroups({
        messages,
        runs,
        isRouterConversation: false,
        messageTaskLinksByMessageId: taskLinksByMsg,
        taskStatuses: new Map([["task-stale", "running"]]),
      });
      assert.equal(taskGroups.dismissed.has("msg-a1"), true);
      assert.equal(taskGroups.dismissed.has("msg-a4"), true);
      assert.equal(taskGroups.dismissed.size, MAX_ACTIVE_INLINE_CHOICE_GROUPS + 4);
      assert.equal(taskGroups.open.length, 0);

      const routerGroups = resolveChoiceGroups({
        messages,
        runs,
        isRouterConversation: true,
        messageTaskLinksByMessageId: taskLinksByMsg,
        taskStatuses: new Map([["task-stale", "running"]]),
      });
      assert.equal(routerGroups.open.length, MAX_ACTIVE_INLINE_CHOICE_GROUPS + 2);
      assert.equal(routerGroups.open.includes("msg-a2"), false);
      assert.equal(routerGroups.open.includes("msg-a3"), false);
    });

    it("preserves answered choices via durable answeredEvidence across history-focus slice switches", () => {
      const oldAssistant = makeMessage({
        id: "msg-old-1",
        role: "assistant",
        runId: "run-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 1_000,
      });
      const answeringUser = makeMessage({
        id: "msg-live-answer",
        role: "user",
        runId: "run-99",
        text: "提交 PR",
        createdAtMs: 99_000,
        replyToMessageId: "msg-old-1",
      });
      const entries = extractDurableChoiceAnswerEntries([answeringUser]);
      const answeredEvidence: Record<string, string[]> = {};
      for (const [targetId, replyText] of entries) {
        (answeredEvidence[targetId] ??= []).push(replyText);
      }

      // Slice only contains oldAssistant (answeringUser is outside the located slice)
      const dismissedInSlice = resolveDismissedChoiceMessageIds({
        messages: [oldAssistant],
        runs: [makeRun("run-1")],
        isRouterConversation: true,
        answeredEvidence,
      });
      assert.equal(dismissedInSlice.has("msg-old-1"), true);
    });

    it("never miscounts a bare mention://message-quote placeholder in a guidance receipt as an unquoted user message", () => {
      const assistant = makeMessage({
        id: "msg-task-1",
        role: "assistant",
        runId: "run-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 1_000,
      });
      // 8 unquoted user messages (at the exact threshold) + 1 pending guidance receipt carrying bare quote placeholder
      const unquotedUsers = Array.from({ length: MAX_UNQUOTED_USER_MESSAGES_AFTER_CHOICES }, (_, i) =>
        makeMessage({
          id: `u-${i}`,
          role: "user",
          runId: `run-u-${i}`,
          text: `普通消息 ${i}`,
          createdAtMs: (i + 2) * 1_000,
        }),
      );
      const bareQuoteText = "[“下一步想怎么继续？”](mention://message-quote/q-after-reload) 提交 PR";
      assert.equal(hasMessageQuoteMention(bareQuoteText), true);

      const dismissed = resolveDismissedChoiceMessageIds({
        messages: [assistant, ...unquotedUsers],
        runs: [makeRun("run-1"), ...unquotedUsers.map((u) => makeRun(u.runId))],
        guidanceReceipts: [
          {
            id: "rcpt-1",
            inputId: "inp-steer-1",
            kind: "steer_run",
            state: "pending",
            content: [{ type: "text", text: bareQuoteText }],
          },
        ],
        isRouterConversation: false,
      });
      assert.equal(dismissed.has("msg-task-1"), false);
    });
  });

  describe("single-quote invariant & non-canonical empty-summary fallback", () => {
    it("canonical non-slash choice uses structured replyTo without inline mention://message-quote so bubbles never render duplicate quote bars", () => {
      const canonicalAssistant = {
        ...makeMessage({
          id: "msg-canon-1",
          role: "assistant",
          runId: "run-1",
          text: CHOICES_MARKDOWN,
          createdAtMs: 1_000,
        }),
        semantics: { userVisibleAssistantResponse: true },
      };
      assert.equal(canCanonicalReplyTo(canonicalAssistant), true);

      const replyTo = draftReply(canonicalAssistant);
      const choiceText = "提交 PR";
      assert.equal(replyTo.target.messageId, "msg-canon-1");
      assert.equal(replyTo.target.version, "1");
      assert.equal(replyTo.excerpt.includes("```choices"), false);
      assert.equal(replyTo.excerpt.includes("提交 PR"), false);
      assert.equal(splitLeadingMessageQuoteMentions(choiceText).quotes.length, 0);

      // Slash-prefixed option keeps inline quote path so it does not trigger slash command parsing
      const slashChoice = "/review";
      const slashQuoted = buildQuickReplyWithQuote({
        choice: slashChoice,
        messageId: canonicalAssistant.id,
        bodyText: "下一步想怎么继续？",
      });
      assert.equal(slashQuoted.startsWith("/"), false);
      const splitSlash = splitLeadingMessageQuoteMentions(slashQuoted);
      assert.equal(splitSlash.quotes.length, 1);
      assert.equal(splitSlash.body, "/review");
    });

    it("never degrades buildQuickReplyWithQuote to unquoted plain text when bodyText and taskTitle are empty", () => {
      const withSourceFallback = buildQuickReplyWithQuote({
        choice: "继续执行",
        messageId: "channel-reply:rep-empty-1",
        bodyText: "",
        taskTitle: "",
        sourceText: "![screenshot](https://example.com/a.png)\n\n```choices\n继续执行\n```",
        fallbackSummary: "助理回复",
      });
      assert.match(withSourceFallback, /mention:\/\/message-quote\//);
      assert.deepEqual(extractQuickReplySelectionFromInput(withSourceFallback), {
        messageId: "channel-reply:rep-empty-1",
        choice: "继续执行",
      });

      const withLocalizedFallback = buildQuickReplyWithQuote({
        choice: "继续执行",
        messageId: "channel-reply:rep-empty-2",
        bodyText: "   ",
        taskTitle: "",
        sourceText: "",
        fallbackSummary: "助理回复",
      });
      assert.match(withLocalizedFallback, /“助理回复”/);
      assert.deepEqual(extractQuickReplySelectionFromInput(withLocalizedFallback), {
        messageId: "channel-reply:rep-empty-2",
        choice: "继续执行",
      });
    });
    it("distinguishes admitted-then-run-failed (stays answered) from rejected send (recovers retryable)", () => {
      const choicesMsg = makeMessage({
        id: "msg-choices-runfail",
        role: "assistant",
        runId: "run-1",
        text: CHOICES_MARKDOWN,
        createdAtMs: 1_000,
      });
      // Admitted user message (status completed) whose Run later failed
      const admittedUserMsg = makeMessage({
        id: "msg-u-admitted",
        role: "user",
        runId: "run-2",
        text: "提交 PR",
        createdAtMs: 2_000,
        status: "completed",
        replyToMessageId: "msg-choices-runfail",
      });
      const dismissedAfterRunFailure = resolveDismissedChoiceMessageIds({
        messages: [choicesMsg, admittedUserMsg],
        runs: [makeRun("run-1", "completed"), makeRun("run-2", "failed")],
        isRouterConversation: true,
      });
      assert.equal(dismissedAfterRunFailure.has("msg-choices-runfail"), true);

      // Rejected user message (status failed, never admitted) -> stays retryable
      const rejectedUserMsg = makeMessage({
        id: "msg-u-rejected",
        role: "user",
        runId: "run-3",
        text: "提交 PR",
        createdAtMs: 3_000,
        status: "failed",
        replyToMessageId: "msg-choices-runfail",
      });
      const dismissedAfterRejection = resolveDismissedChoiceMessageIds({
        messages: [choicesMsg, rejectedUserMsg],
        runs: [makeRun("run-1", "completed")],
        isRouterConversation: true,
      });
      assert.equal(dismissedAfterRejection.has("msg-choices-runfail"), false);
    });

    it("anchors a router_reply reference at its exact reference index rather than Run tail for same-Run superseding reports and unquoted count", () => {
      const refWithChoices = {
        id: "ref-router_reply-rep-choice",
        threadId: "t1",
        runId: "run-steer",
        ordinal: "10",
        role: "system",
        kind: "reference",
        status: "completed",
        reference: { refKind: "router_reply", refId: "rep-choice" },
      } as unknown as ConversationMessage;
      const laterSameRunReport = makeMessage({
        id: "msg-later-report",
        role: "assistant",
        runId: "run-steer",
        text: "最新任务已完成",
        createdAtMs: 2_000,
      });

      const dismissedByLaterSameRunReport = resolveDismissedChoiceMessageIds({
        messages: [refWithChoices, laterSameRunReport],
        runs: [makeRun("run-steer", "completed")],
        messageTaskLinksByMessageId: new Map([
          ["msg-later-report", { taskLinks: [{ threadId: "task-1" }] }],
        ]),
        channelReplies: [
          {
            id: "channel-reply:rep-choice",
            rawId: "rep-choice",
            runId: "run-steer",
            text: CHOICES_MARKDOWN,
            createdAtMs: 9_999, // Even with clock skew, reference index 0 precedes msg-later-report at index 1.
            taskLinks: [{ threadId: "task-1" }],
          },
        ],
        taskStatuses: new Map([["task-1", "completed"]]),
      });
      assert.equal(dismissedByLaterSameRunReport.has("channel-reply:rep-choice"), true);

      // Same-Run steers after the reference index count toward unquoted eviction (non-Router thread).
      const steersAfterRef = Array.from({ length: 10 }, (_, idx) =>
        makeMessage({
          id: `u-steer-${idx}`,
          role: "user",
          runId: "run-steer",
          text: `追问 ${idx}`,
          createdAtMs: 2_000 + idx * 100,
        }),
      );
      const dismissedBySteers = resolveDismissedChoiceMessageIds({
        messages: [refWithChoices, ...steersAfterRef],
        runs: [makeRun("run-steer", "completed")],
        channelReplies: [
          {
            id: "channel-reply:rep-choice",
            rawId: "rep-choice",
            runId: "run-steer",
            text: CHOICES_MARKDOWN,
            createdAtMs: 9_999,
          },
        ],
      });
      assert.equal(dismissedBySteers.has("channel-reply:rep-choice"), true);
    });
  });
});

describe("choiceTaskStatuses", () => {
  it("keeps a working task's unanswered question selectable without touching other tasks", () => {
    const statuses = new Map([["asked", "running"], ["busy", "running"], ["closed", "closed"]]);
    assert.deepEqual(
      [...choiceTaskStatuses(statuses, new Set(["asked", "closed"]))],
      [["asked", "waiting"], ["busy", "running"], ["closed", "closed"]],
    );
  });
});
