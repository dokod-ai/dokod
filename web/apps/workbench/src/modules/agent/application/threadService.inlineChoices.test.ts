import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DokodRequestError } from "@dokod/sdk";

const I18N_STUB_URL =
  "data:text/javascript,export function formatLocaleNumber(n){return String(n);} export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(){}, success(){} };";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){} export function getLocalReadCacheAccount(){return '';} export function getLocalReadCacheClearGeneration(){return 0;} export function isLocalReadCacheAccountCurrentForPersist(){return true;} export function onLocalReadCacheCleared(){return () => {};}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/localReadCache")) {
      return { url: LOCAL_CACHE_STUB_URL, shortCircuit: true };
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

const { ThreadService } = await import("./threadService.ts");
const {
  collectUserSendEnterAnimations,
  consumeRecentUserSend,
  createUserSendEnterTracker,
  resetRecentUserSendsForTest,
} = await import("../../../shared/chat/sendMotion.ts");
const {
  resolveDismissedChoiceMessageIds,
} = await import("../domain/inlineChoiceDismissal.ts");
const { draftReply } = await import("../domain/replies.ts");
const { buildQuickReplyWithQuote } = await import("../domain/messageQuoteMentions.ts");
const { submittedInput } = await import("../domain/inputMentions.ts");

const CHOICES_MARKDOWN = "下一步怎么处理？\n\n```choices\n提交 PR\n补充单测\n```";

describe("ThreadService inline choices, replyTo consistency & retry freezing", () => {
  it("preserves durable choiceAnswerEvidence across locateMessage slice switches so answered choices never resurrect", async () => {
    const thread = { id: "router-slice", title: "Assistant", status: "open", origin: "router" };
    const oldAssistant = {
      id: "msg-old-choices",
      threadId: thread.id,
      runId: "run-1",
      ordinal: "1",
      version: "1",
      role: "assistant",
      kind: "text",
      status: "completed",
      semantics: { userVisibleAssistantResponse: true },
      textBody: { text: CHOICES_MARKDOWN },
    };
    const recentAnswer = {
      id: "msg-live-answer",
      threadId: thread.id,
      runId: "run-2",
      ordinal: "50",
      version: "1",
      role: "user",
      kind: "text",
      status: "completed",
      input: {
        inputId: "sub-1",
        text: "提交 PR",
        replyTo: {
          target: { messageId: "msg-old-choices", version: "1" },
          role: "assistant",
          excerpt: "下一步怎么处理？",
          truncated: false,
          runId: "run-1",
          sourceThreadId: thread.id,
        },
      },
    };
    const livePage = {
      thread,
      changeCursor: "1",
      runs: [{ run: { id: "run-2", threadId: thread.id, order: "2", state: "completed" }, interactions: [], guidance: [] }],
      interactions: [],
      messages: [recentAnswer],
      hasMore: true,
      nextHistoryCursor: "older",
    };

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => livePage,
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
        messageContext: async () => ({
          ...livePage,
          messages: [oldAssistant],
          runs: [{ run: { id: "run-1", threadId: thread.id, order: "1", state: "completed" }, interactions: [], guidance: [] }],
          hasMore: false,
          nextHistoryCursor: "",
        }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      assert.deepEqual(service.store.choiceAnswerEvidence["msg-old-choices"], ["提交 PR"]);

      // Switch to historical locate slice that contains ONLY oldAssistant (recentAnswer is outside slice)
      assert.equal(await service.locateMessage("msg-old-choices"), true);
      assert.deepEqual(service.store.messages.map((m) => m.id), ["msg-old-choices"]);

      const dismissed = resolveDismissedChoiceMessageIds({
        messages: service.store.messages,
        runs: service.store.runs,
        answeredEvidence: service.store.choiceAnswerEvidence,
        isRouterConversation: true,
      });
      assert.equal(dismissed.has("msg-old-choices"), true);
    } finally {
      service.dispose();
    }
  });

  it("freezes first-submitted canonical replyTo target/version/format across retrySend even after canonicalMessages paginates out", async () => {
    const thread = { id: "task-retry", title: "Task", status: "open", origin: "task" };
    const canonicalMsg = {
      id: "msg-canon-1",
      threadId: thread.id,
      runId: "run-1",
      ordinal: "1",
      version: "3",
      role: "assistant",
      kind: "text",
      status: "completed",
      semantics: { userVisibleAssistantResponse: true },
      textBody: { text: CHOICES_MARKDOWN },
    };
    const newerMsg = {
      id: "msg-newer-99",
      threadId: thread.id,
      runId: "run-9",
      ordinal: "99",
      version: "1",
      role: "assistant",
      kind: "text",
      status: "completed",
      semantics: { userVisibleAssistantResponse: true },
      textBody: { text: "新消息" },
    };

    const calls: Array<{
      inputId: string;
      content: unknown[];
      replyTo: unknown;
      mentions: unknown;
    }> = [];
    let attempt = 0;
    let currentMessages = [canonicalMsg];
    let failQueuedInputs = false;

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: `${attempt}`,
          runs: [{ run: { id: "run-1", threadId: thread.id, order: "1", state: "completed" }, interactions: [], guidance: [] }],
          interactions: [],
          messages: currentMessages,
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => {
          if (failQueuedInputs) {
            throw new TypeError("queued-inputs offline");
          }
          return { queuedInputs: [] };
        },
        queuedInput: async () => {
          throw new DokodRequestError("not found", { status: 404, uncertain: false });
        },
        changes: async () => ({ changes: [], afterCursor: `${attempt}`, throughCursor: `${attempt}`, hasMore: false }),
        acceptInput: async (
          _target: string,
          inputId: string,
          content: unknown[],
          _signal: AbortSignal,
          replyTo: unknown,
          _deliveryMode: unknown,
          mentions: unknown,
        ) => {
          attempt += 1;
          calls.push({ inputId, content, replyTo, mentions });
          if (attempt === 1) {
            throw new TypeError("network timeout");
          }
          return {
            id: "qi-1",
            threadId: thread.id,
            inputId,
            state: "admitted",
            version: "1",
            prompt: "提交 PR",
            content,
            replyTo: draftReply(canonicalMsg as never),
            acceptedOrder: "1",
            acceptedAtUnixMs: String(Date.now()),
            runId: "run-2",
          };
        },
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      const quote = draftReply(canonicalMsg as never);
      failQueuedInputs = true;
      await service.sendTextPreservingDraft("提交 PR", "auto", { replyTo: quote });

      assert.equal(calls.length, 1);
      assert.equal(service.store.sendUnconfirmed, true);
      assert.deepEqual(calls[0]!.replyTo, { messageId: "msg-canon-1", version: "3" });
      assert.deepEqual(calls[0]!.content, [{ type: "text", text: "提交 PR" }]);

      // Snapshot advances so msg-canon-1 is no longer in canonicalMessages while queued-inputs check stays offline
      currentMessages = [newerMsg];
      await service.returnToLatest();
      assert.equal(service.store.messages.some((m) => m.id === "msg-canon-1"), false);
      assert.equal(service.store.sendUnconfirmed, true);

      // Retry the exact same input_id -> must send identical target, version, and pure text (no mention downgrade / INPUT_ID_CONFLICT)
      failQueuedInputs = false;
      await service.retrySend(calls[0]!.inputId);
      assert.equal(calls.length, 2);
      assert.equal(calls[1]!.inputId, calls[0]!.inputId);
      assert.deepEqual(calls[1]!.replyTo, { messageId: "msg-canon-1", version: "3" });
      assert.deepEqual(calls[1]!.content, [{ type: "text", text: "提交 PR" }]);
      assert.deepEqual(calls[1]!.mentions, {});
      assert.equal(service.store.sendUnconfirmed, false);
    } finally {
      service.dispose();
    }
  });

  it("restores retryable state and preserves composer draft on explicit rejection, while keeping admitted-then-run-failed answered", async () => {
    const thread = { id: "task-reject", title: "Task", status: "open", origin: "task" };
    const canonicalMsg = {
      id: "msg-canon-reject",
      threadId: thread.id,
      runId: "run-1",
      ordinal: "1",
      version: "1",
      role: "assistant",
      kind: "text",
      status: "completed",
      semantics: { userVisibleAssistantResponse: true },
      textBody: { text: CHOICES_MARKDOWN },
    };

    let rejectedCallbackCount = 0;
    let shouldReject = true;
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [{ run: { id: "run-1", threadId: thread.id, order: "1", state: "completed" }, interactions: [], guidance: [] }],
          interactions: [],
          messages: [canonicalMsg],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
        acceptInput: async () => {
          if (shouldReject) {
            throw new DokodRequestError("invalid reply", { status: 400, uncertain: false });
          }
          throw new Error("unexpected");
        },
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      // User already has an unsent draft in the composer
      service.changeText("我的草稿内容");
      const quote = draftReply(canonicalMsg as never);

      // 1. Quick-reply explicit rejection: clears pendingInput, preserves composer draft, calls onRejected, choices stay retryable
      await service.sendTextPreservingDraft("提交 PR", "auto", {
        replyTo: quote,
        onRejected: () => {
          rejectedCallbackCount += 1;
        },
      });
      assert.equal(rejectedCallbackCount, 1);
      assert.equal(service.store.pendingInputs.length, 0);
      assert.equal(service.store.sendUnconfirmed, false);
      assert.equal(service.store.text, "我的草稿内容");
      const dismissedAfterQuickReject = resolveDismissedChoiceMessageIds({
        messages: service.store.messages,
        runs: service.store.runs,
        pendingInputs: service.store.pendingInputs,
        queuedInputs: service.store.queuedInputs,
      });
      assert.equal(dismissedAfterQuickReject.has("msg-canon-reject"), false);

      // 2. Composer send with replyTo explicit rejection: restores both text and replyTo into composer
      service.selectReply("msg-canon-reject");
      await service.send("auto");
      assert.equal(service.store.pendingInputs.length, 0);
      assert.equal(service.store.text, "我的草稿内容");
      assert.equal(service.store.replyTo?.target.messageId, "msg-canon-reject");
    } finally {
      service.dispose();
    }
  });

  it("retains non-canonical messageQuotes on unread guidance echoes after steer submission", async () => {
    const thread = { id: "task-steer", title: "Task", status: "open", origin: "task" };
    const quotedText = buildQuickReplyWithQuote({
      choice: "提交 PR",
      messageId: "channel-reply:rep-steer-1",
      bodyText: "下一步怎么处理？",
    });
    const wire = submittedInput(quotedText, () => undefined);
    let steeredInputId = "";

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [
            {
              run: { id: "run-active", threadId: thread.id, order: "1", state: "running" },
              interactions: [],
              guidance: steeredInputId
                ? [
                    {
                      id: "rcpt-steer-1",
                      inputId: steeredInputId,
                      threadId: thread.id,
                      runId: "run-active",
                      kind: "steer_run",
                      state: "pending",
                      errorCode: "",
                      createdAt: "2026-12-13T10:00:00.000Z",
                      order: "2",
                      content: [{ type: "text", text: wire.text }],
                    },
                  ]
                : [],
            },
          ],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({
          queuedInputs: steeredInputId
            ? [
                {
                  id: "qi-steer",
                  threadId: thread.id,
                  inputId: steeredInputId,
                  state: "steered",
                  version: "2",
                  prompt: wire.text,
                  content: [{ type: "text", text: wire.text }],
                  messageQuotes: wire.mentions.messageQuotes,
                  acceptedOrder: "1",
                  acceptedAtUnixMs: "1000",
                  runId: "run-active",
                },
              ]
            : [],
        }),
        changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      steeredInputId = "inp-steered-reloaded";
      await service.refresh();
      const guidanceMsg = service.store.messages.find(
        (m) => m.input?.inputId === steeredInputId,
      );
      assert.ok(guidanceMsg, "expected unread guidance message echo");
      assert.equal(
        guidanceMsg.input?.messageQuotes?.[0]?.messageId,
        "channel-reply:rep-steer-1",
      );
      assert.equal(
        service.store.guidanceMessageQuotes[steeredInputId]?.[0]?.messageId,
        "channel-reply:rep-steer-1",
      );
    } finally {
      service.dispose();
    }
  });

  it("never degrades non-canonical replyTo with empty excerpt to unquoted plain text in resolveWireInput", async () => {
    const thread = { id: "task-empty-excerpt", title: "Task", status: "open", origin: "task" };
    const sent: Array<{ content: unknown[]; replyTo: unknown; mentions: { messageQuotes?: Array<{ messageId: string; text: string }> } }> = [];
    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [],
          interactions: [],
          messages: [],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
        acceptInput: async (
          _target: string,
          inputId: string,
          content: unknown[],
          _signal: AbortSignal,
          replyTo: unknown,
          _deliveryMode: unknown,
          mentions: { messageQuotes?: Array<{ messageId: string; text: string }> },
        ) => {
          sent.push({ content, replyTo, mentions });
          return {
            id: "qi-empty",
            threadId: thread.id,
            inputId,
            state: "admitted",
            version: "1",
            prompt: "继续",
            content,
            messageQuotes: mentions.messageQuotes,
            acceptedOrder: "1",
            acceptedAtUnixMs: String(Date.now()),
            runId: "run-2",
          };
        },
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      await service.sendTextPreservingDraft("继续", "auto", {
        replyTo: {
          target: { messageId: "channel-reply:rep-empty", version: "0" },
          sourceThreadId: thread.id,
          runId: "run-1",
          role: "assistant",
          excerpt: "   ",
          truncated: false,
        },
      });
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.replyTo, undefined);
      assert.equal(sent[0]!.mentions.messageQuotes?.[0]?.messageId, "channel-reply:rep-empty");
      assert.ok((sent[0]!.mentions.messageQuotes?.[0]?.text ?? "").trim().length > 0);
    } finally {
      service.dispose();
    }
  });

  it("draftQuickReply populates composer text and replyTo without dismissing choices until sent", async () => {
    const thread = { id: "task-draft-choice", title: "Task", status: "open", origin: "task" };
    const assistantMsg = {
      id: "msg-draft-choices",
      threadId: thread.id,
      runId: "run-1",
      ordinal: "1",
      version: "2",
      role: "assistant",
      kind: "text",
      status: "completed",
      semantics: { userVisibleAssistantResponse: true },
      textBody: { text: CHOICES_MARKDOWN },
    };
    const submitted: Array<{ text: string; replyTo: unknown }> = [];

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [{ run: { id: "run-1", threadId: thread.id, order: "1", state: "completed" }, interactions: [], guidance: [] }],
          interactions: [],
          messages: [assistantMsg],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
        acceptInput: async (
          _target: string,
          inputId: string,
          content: Array<{ text?: string }>,
          _signal: AbortSignal,
          replyTo: unknown,
        ) => {
          const text = content[0]?.text ?? "";
          submitted.push({ text, replyTo });
          return {
            id: "qi-draft",
            threadId: thread.id,
            inputId,
            state: "admitted",
            version: "1",
            prompt: text,
            createdAt: "2026-04-01T00:00:00Z",
          };
        },
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      const focusBefore = service.store.composerFocusRevision;
      const quote = draftReply(assistantMsg as never);

      // Existing draft text is preserved by appending cleanly rather than overwriting.
      service.changeText("顺便跑一下 lint");
      service.draftQuickReply("提交 PR", quote);

      assert.equal(service.store.text, "顺便跑一下 lint\n\n提交 PR");
      assert.deepEqual(service.store.replyTo?.target, { messageId: assistantMsg.id, version: assistantMsg.version });
      assert.equal(service.store.composerFocusRevision, focusBefore + 1);
      assert.equal(submitted.length, 0);

      // Choices stay open while the user edits in the composer.
      const beforeSendDismissed = resolveDismissedChoiceMessageIds({
        messages: service.store.messages,
        runs: service.store.runs,
        pendingInputs: service.store.pendingInputs,
        answeredEvidence: service.store.choiceAnswerEvidence,
        isRouterConversation: true,
      });
      assert.equal(beforeSendDismissed.has(assistantMsg.id), false);

      // User tweaks the draft and sends; choices now dismiss via replyTo.
      service.changeText("顺便跑一下 lint，然后提交 PR 并加标签");
      await service.send();
      assert.equal(submitted.length, 1);
      assert.equal(submitted[0]?.text, "顺便跑一下 lint，然后提交 PR 并加标签");
      assert.deepEqual(submitted[0]?.replyTo, { messageId: assistantMsg.id, version: assistantMsg.version });

      const afterSendDismissed = resolveDismissedChoiceMessageIds({
        messages: service.store.messages,
        runs: service.store.runs,
        pendingInputs: service.store.pendingInputs,
        answeredEvidence: service.store.choiceAnswerEvidence,
        isRouterConversation: true,
      });
      assert.equal(afterSendDismissed.has(assistantMsg.id), true);
    } finally {
      service.dispose();
    }
  });

  it("draftQuickReply waits out an unconfirmed send and running command, and deduplicates exact repeats", async () => {
    const thread = { id: "task-draft-quick-reply", title: "Task", status: "open", origin: "task" };
    const assistantMsg = {
      id: "msg-inline-html",
      threadId: thread.id,
      runId: "run-1",
      ordinal: "1",
      version: "2",
      role: "assistant",
      kind: "text",
      status: "completed",
      semantics: { userVisibleAssistantResponse: true },
      textBody: { text: "请对比下面两个方案" },
    };

    const service = new ThreadService(
      {
        thread: async () => thread,
        snapshot: async () => ({
          thread,
          changeCursor: "1",
          runs: [{ run: { id: "run-1", threadId: thread.id, order: "1", state: "completed" }, interactions: [], guidance: [] }],
          interactions: [],
          messages: [assistantMsg],
          hasMore: false,
          nextHistoryCursor: "",
        }),
        queuedInputs: async () => ({ queuedInputs: [] }),
        changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
      } as never,
      thread as never,
      "client",
      () => undefined,
      () => undefined,
    );

    try {
      await service.refresh();
      // sendUnconfirmed and active command block prefill without mutating the draft.
      service.store.sendUnconfirmed = true;
      assert.equal(service.draftQuickReply("发送未确认期间"), false);
      service.store.sendUnconfirmed = false;
      service.store.command = "delete";
      assert.equal(service.draftQuickReply("命令进行中"), false);
      service.store.command = "";
      assert.equal(service.store.text, "");

      assert.equal(service.draftQuickReply("反馈 10"), true);
      // Prefix-similar feedback ("反馈 1" after "反馈 10") is NOT swallowed as a duplicate.
      assert.equal(service.draftQuickReply("反馈 1"), true);
      assert.equal(service.store.text, "反馈 10\n\n反馈 1");
      assert.equal(service.draftQuickReply("反馈 10"), true);
      assert.equal(service.store.text, "反馈 10\n\n反馈 1");
    } finally {
      service.dispose();
    }
  });
});
