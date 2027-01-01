import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy, snapshot } from "valtio/vanilla";
import { subscribeStoreFields } from "../../../shared/valtioFieldSubscribe.ts";
import type { ConversationMessage, PendingInput, RunResult } from "./models.ts";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";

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
  projectThreadInputView,
  reconcileProjectedMessages,
  resolveStreamProjectionMode,
  unreadGuidanceMessage,
} = await import("./conversationInputs.ts");
const { createMessageQuoteMention } = await import("./messageQuoteMentions.ts");
const { submittedInput } = await import("./inputMentions.ts");

function makeMessage(
  id: string,
  overrides: Partial<ConversationMessage> = {},
): ConversationMessage {
  return {
    id,
    threadId: "thread-1",
    runId: "run-1",
    commandId: "",
    ordinal: "1",
    version: "1",
    role: "assistant",
    kind: "text",
    status: "running",
    textBody: { text: `body:${id}` },
    ...overrides,
  } as ConversationMessage;
}

describe("reconcileProjectedMessages", () => {

  it("patches a single streaming message in place, preserving untouched historical snapshots and notifying subscribers", async () => {
    const m1 = makeMessage("m1", { status: "completed" });
    const m2 = makeMessage("m2", { status: "completed" });
    const m3 = makeMessage("m3", { status: "running", textBody: { text: "hel" } });
    const store = proxy<{ messages: ConversationMessage[] }>({ messages: [] });

    let projected: ConversationMessage[] = [];
    const init = reconcileProjectedMessages({
      target: store.messages,
      replaceTarget: (next) => {
        store.messages = next;
      },
      prevProjected: projected,
      nextMessages: [m1, m2, m3],
    });
    projected = init.projected;
    const snapBefore = snapshot(store);

    let notifications = 0;
    const stop = subscribeStoreFields(store, ["messages"], () => {
      notifications += 1;
    });

    const m3Next = makeMessage("m3", { status: "running", textBody: { text: "hello" } });
    const canonical = [m1, m2, m3Next];
    const patched = reconcileProjectedMessages({
      target: store.messages,
      replaceTarget: (next) => {
        store.messages = next;
      },
      prevProjected: projected,
      nextMessages: canonical,
    });
    projected = patched.projected;
    await Promise.resolve();

    const snapAfter = snapshot(store);
    assert.equal(patched.mode, "patch");
    assert.equal(patched.changedCount, 1);
    assert.equal(notifications, 1);
    // Untouched historical messages keep their exact Valtio snapshot identity.
    assert.equal(snapAfter.messages[0], snapBefore.messages[0]);
    assert.equal(snapAfter.messages[1], snapBefore.messages[1]);
    assert.notEqual(snapAfter.messages[2], snapBefore.messages[2]);
    assert.equal(snapAfter.messages[2]?.textBody?.text, "hello");

    // Mutating the caller's canonical array does not alias projected mirror.
    canonical[2] = makeMessage("m3", { status: "completed", textBody: { text: "hello!" } });
    const terminal = reconcileProjectedMessages({
      target: store.messages,
      replaceTarget: (next) => {
        store.messages = next;
      },
      prevProjected: projected,
      nextMessages: canonical,
    });
    await Promise.resolve();
    stop();

    assert.equal(terminal.mode, "patch");
    assert.equal(terminal.changedCount, 1);
    assert.equal(notifications, 2);
    assert.equal(snapshot(store).messages[2]?.status, "completed");
  });

  it("handles tail append, tail shrink, and prepend replacement cleanly", () => {
    const m1 = makeMessage("m1", { status: "completed" });
    const m2 = makeMessage("m2", { status: "completed" });
    const m3 = makeMessage("m3", { status: "running" });
    const store = proxy<{ messages: ConversationMessage[] }>({ messages: [] });

    let projected: ConversationMessage[] = [];
    projected = reconcileProjectedMessages({
      target: store.messages,
      replaceTarget: (next) => {
        store.messages = next;
      },
      prevProjected: projected,
      nextMessages: [m1, m2],
    }).projected;

    // Tail append
    const appended = reconcileProjectedMessages({
      target: store.messages,
      replaceTarget: (next) => {
        store.messages = next;
      },
      prevProjected: projected,
      nextMessages: [m1, m2, m3],
    });
    projected = appended.projected;
    assert.equal(appended.mode, "patch");
    assert.deepEqual(
      store.messages.map((m) => m.id),
      ["m1", "m2", "m3"],
    );

    // Tail shrink (e.g. optimistic echo cleared)
    const shrunk = reconcileProjectedMessages({
      target: store.messages,
      replaceTarget: (next) => {
        store.messages = next;
      },
      prevProjected: projected,
      nextMessages: [m1, m2],
    });
    projected = shrunk.projected;
    assert.equal(shrunk.mode, "patch");
    assert.deepEqual(
      store.messages.map((m) => m.id),
      ["m1", "m2"],
    );

    // Prepending older page shifts head ID -> clean single replace
    const m0 = makeMessage("m0", { status: "completed" });
    const prepended = reconcileProjectedMessages({
      target: store.messages,
      replaceTarget: (next) => {
        store.messages = next;
      },
      prevProjected: projected,
      nextMessages: [m0, m1, m2],
    });
    assert.equal(prepended.mode, "replace");
    assert.deepEqual(
      store.messages.map((m) => m.id),
      ["m0", "m1", "m2"],
    );
  });
});

describe("projectThreadInputView", () => {

  it("deduplicates pending steer guidance already present via inputId", () => {
    const canonical = [
      makeMessage("u1", {
        role: "user",
        status: "completed",
        input: { inputId: "inp-1", text: "steer" },
      }),
    ];
    const runs: RunResult[] = [
      {
        run: { id: "run-1", state: "running" },
        guidance: [
          {
            id: "rcpt-1",
            kind: "steer_run",
            state: "pending",
            inputId: "inp-1",
            runId: "run-1",
            createdAt: "2026-01-01T00:00:00.000Z",
            content: [{ type: "text", text: "steer" }],
          },
        ],
      } as unknown as RunResult,
    ];
    const view = projectThreadInputView({
      threadId: "thread-1",
      canonical,
      runs,
      pending: [],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });
    assert.equal(view.messages, canonical);
  });

  it("preserves non-canonical messageQuotes on unreadGuidanceMessage from guidanceMessageQuotes cache or inline payload", () => {
    const mention = createMessageQuoteMention(
      {
        messageId: "channel-reply:rep-42",
        role: "assistant",
        text: "下一步想怎么继续？",
        scope: "message",
      },
      "reply-steer-1",
    );
    const wire = submittedInput(`${mention} 提交 PR`, () => undefined);
    const receipt = {
      id: "rcpt-steer-1",
      kind: "steer_run",
      state: "pending",
      inputId: "inp-steer-1",
      runId: "run-1",
      threadId: "thread-1",
      errorCode: "",
      order: "1",
      createdAt: "2026-12-13T10:00:00.000Z",
      content: [{ type: "text", text: wire.text }],
    };

    // 1. Preserved via guidanceMessageQuotes map (e.g. restored from session cache / queuedInput after reload)
    const view = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [{ run: { id: "run-1", state: "running" }, guidance: [receipt] } as unknown as RunResult],
      pending: [],
      editableLocalIds: new Set(),
      attachments: {},
      guidanceMessageQuotes: new Map([["inp-steer-1", wire.mentions.messageQuotes!]]),
      readOnly: false,
    });
    assert.equal(view.messages.length, 1);
    assert.equal(view.messages[0]?.input?.messageQuotes?.[0]?.messageId, "channel-reply:rep-42");

    // 2. Preserved directly when inline payload is present on receipt content
    const inlineMsg = unreadGuidanceMessage(
      "thread-1",
      { ...receipt, content: [{ type: "text", text: `${mention} 提交 PR` }] } as never,
      [],
    );
    assert.equal(inlineMsg.input?.messageQuotes?.[0]?.messageId, "channel-reply:rep-42");
  });

  it("projects non-image queued attachments into files without flattening filenames into text", () => {
    const view = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [{ run: { id: "run-1", state: "running" } } as unknown as RunResult],
      pending: [
        {
          id: "q-1",
          text: "",
          status: "accepted",
          error: "",
          createdAtUnixMs: 1_760_000_000_000,
          transcriptAnchorOrdinal: 1,
          queuedInput: {
            threadId: "thread-1",
            inputId: "q-1",
            state: "queued",
            version: "1",
            prompt: "",
            content: [
              {
                type: "file",
                attachmentId: "att-q-zip",
                name: "handoff.zip",
                mimeType: "application/zip",
              },
            ],
            acceptedOrder: "1",
            acceptedAtUnixMs: "1760000000000",
          },
          attachments: [
            {
              id: "att-q-zip",
              name: "handoff.zip",
              mimeType: "application/zip",
              sizeBytes: 1_048_576,
              type: "file",
              status: "ready",
              reference: { attachmentId: "att-q-zip" },
            },
          ],
        },
      ],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });
    assert.equal(view.queue.length, 1);
    assert.equal(view.queue[0]?.text, "");
    assert.deepEqual(view.queue[0]?.files, [
      {
        name: "handoff.zip",
        mimeType: "application/zip",
        sizeBytes: 1_048_576,
        attachmentId: "att-q-zip",
      },
    ]);
  });

  function queuedPending(
    id: string,
    text: string,
    opts?: { status?: "accepted" | "failed"; error?: string; steerTargetInputId?: string; order?: string },
  ) {
    return {
      id,
      text,
      status: opts?.status ?? ("accepted" as const),
      error: opts?.error ?? "",
      createdAtUnixMs: 1_760_000_000_000,
      transcriptAnchorOrdinal: 1,
      queuedInput: {
        threadId: "thread-1",
        inputId: id,
        state: "queued" as const,
        version: "1",
        prompt: text,
        content: [{ type: "text" as const, text }],
        acceptedOrder: opts?.order ?? "1",
        acceptedAtUnixMs: "1760000000000",
        ...(opts?.steerTargetInputId ? { steerTargetInputId: opts.steerTargetInputId } : {}),
      },
      attachments: [],
    };
  }

  it("projects Window 1 steerTargetInputId inputs as deferred-steer echoes even before target A is loaded", () => {
    const view = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [],
      pending: [queuedPending("follow-b", "also check Safari", { steerTargetInputId: "open-a", order: "2" })],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });

    assert.equal(view.queue.length, 0);
    assert.deepEqual(view.messages.map(msg => msg.input?.inputId), ["follow-b"]);
    assert.equal(view.preparingInputId, null);
  });

  it("keeps steerTargetRunId as deferred-steer echo before the target Run arrives and moves to queue once settled", () => {
    const basePending = {
      ...queuedPending("steer-1", "check this too", { order: "2" }),
      queuedInput: {
        ...queuedPending("steer-1", "check this too", { order: "2" }).queuedInput,
        steerTargetRunId: "run-new",
      },
    };
    const beforeRunArrives = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [],
      pending: [basePending],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });
    assert.equal(beforeRunArrives.queue.length, 0);
    assert.deepEqual(beforeRunArrives.messages.map(msg => msg.input?.inputId), ["steer-1"]);

    const afterRunSettled = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [{
        run: {
          id: "run-new",
          threadId: "thread-1",
          commandId: "run-new",
          prompt: "",
          state: "completed",
          createdAt: "2026-12-25T00:00:00Z",
          order: "1",
          content: [],
        },
        interactions: [],
        guidance: [],
      }],
      pending: [basePending],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });
    assert.deepEqual(afterRunSettled.queue.map(item => item.id), ["steer-1"]);
  });

  it("surfaces guidanceRequeued and waitingOnChannel status labels and locks requeued edits", () => {
    const requeued = {
      ...queuedPending("requeued-1", "missed current turn", { order: "1" }),
      queuedInput: {
        ...queuedPending("requeued-1", "missed current turn", { order: "1" }).queuedInput,
        guidanceRequeued: true,
      },
    };
    const waitingIm = {
      ...queuedPending("im-wait-1", "wait for feishu", { order: "2" }),
      queuedInput: {
        ...queuedPending("im-wait-1", "wait for feishu", { order: "2" }).queuedInput,
        waitingOnChannel: "feishu",
      },
    };
    const view = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [],
      pending: [requeued, waitingIm],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });
    assert.equal(view.queue.length, 2);
    assert.equal(view.queue[0]?.canEdit, false);
    assert.equal(view.queue[0]?.canCancel, false);
    assert.ok(view.queue[0]?.statusLabel);
    assert.equal(view.queue[1]?.canEdit, true);
    assert.equal(view.queue[1]?.canCancel, true);
    assert.ok(view.queue[1]?.statusLabel);
    assert.notEqual(view.queue[0]?.statusLabel, view.queue[1]?.statusLabel);
  });

  it("keeps detached blocked inputs in the queue so the user can retry or cancel", () => {
    const view = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [],
      pending: [queuedPending("follow-b", "blocked followup", { status: "failed", error: "computer offline" })],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });

    assert.deepEqual(view.queue.map(item => item.id), ["follow-b"]);
    assert.equal(view.queue[0]?.canRetry, true);
    assert.equal(view.messages.length, 0);
    assert.equal(view.preparingInputId, null);
    assert.equal(view.startingRun, null);
  });

  it("separates server pending Runs into startingRun while keeping preparingInputId for local unsent inputs only", () => {
    const replyOnlyPendingRun = {
      run: {
        id: "run-voice-summary",
        threadId: "thread-1",
        commandId: "run-voice-summary",
        prompt: "",
        state: "pending",
        exposure: "reply_only",
        createdAt: "2026-12-25T00:00:00Z",
        order: "1",
        content: [],
      },
      interactions: [],
      guidance: [],
    };
    const pendingOnlyView = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [replyOnlyPendingRun],
      pending: [],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });
    assert.equal(pendingOnlyView.runs.length, 0);
    assert.equal(pendingOnlyView.preparingInputId, null);
    assert.equal(pendingOnlyView.startingRun?.id, "run-voice-summary");
    assert.equal(pendingOnlyView.startingRun?.exposure, "reply_only");

    // A new local user submission before server admission still sets preparingInputId.
    const withLocalSend = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [replyOnlyPendingRun],
      pending: [{
        id: "local-user-1",
        text: "跟进一下纪要",
        status: "sending",
        error: "",
        createdAtUnixMs: 1_760_000_000_000,
        transcriptAnchorOrdinal: 1,
        attachments: [],
      }],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });
    assert.equal(withLocalSend.preparingInputId, "local-user-1");
    assert.equal(withLocalSend.startingRun?.id, "run-voice-summary");

    // Even once the reply_only Run transitions to running, a new local user submission still sets preparingInputId.
    const replyOnlyRunningRun = {
      ...replyOnlyPendingRun,
      run: { ...replyOnlyPendingRun.run, state: "running" },
    };
    const withLocalSendDuringRunningReplyOnly = projectThreadInputView({
      threadId: "thread-1",
      canonical: [],
      runs: [replyOnlyRunningRun],
      pending: [{
        id: "local-user-2",
        text: "继续处理纪要里的待办",
        status: "sending",
        error: "",
        createdAtUnixMs: 1_760_000_001_000,
        transcriptAnchorOrdinal: 2,
        attachments: [],
      }],
      editableLocalIds: new Set(),
      attachments: {},
      readOnly: false,
    });
    assert.equal(withLocalSendDuringRunningReplyOnly.preparingInputId, "local-user-2");
    assert.equal(withLocalSendDuringRunningReplyOnly.startingRun, null);
  });
});

describe("resolveStreamProjectionMode", () => {

});
