import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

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

const { readTaskOriginalPrompt } = await import("./taskOriginalPrompt.ts");

describe("readTaskOriginalPrompt pending requeued guidance handling", () => {
  it("ignores pending requeued guidance on r-1 so it never overwrites lastInputByRun or steals r-1's reply", async () => {
    const requestedOriginalIds: string[] = [];
    const result = await readTaskOriginalPrompt(
      {
        taskHandoff: async () => undefined,
        originalPrompts: async (_threadId, inputIds) => {
          requestedOriginalIds.push(...inputIds);
          return {};
        },
        taskDialogue: async () =>
          ({
            messages: [
              {
                id: "m-in-1",
                threadId: "t-1",
                runId: "r-1",
                ordinal: "1",
                version: "1",
                role: "user",
                kind: "text",
                status: "completed",
                input: { inputId: "in-1" },
                textBody: { text: "First task prompt" },
              },
              {
                id: "m-requeued-pending",
                threadId: "t-1",
                runId: "r-1",
                ordinal: "2",
                version: "2",
                role: "user",
                kind: "text",
                status: "pending",
                input: { inputId: "in-requeued" },
                guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED" },
                textBody: { text: "Follow-up waiting for next run" },
              },
              {
                id: "m-requeued-canceled",
                threadId: "t-1",
                runId: "r-1",
                ordinal: "2.5",
                version: "2",
                role: "user",
                kind: "text",
                status: "canceled",
                input: { inputId: "in-requeued-canceled" },
                guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED" },
                textBody: { text: "Follow-up withdrawn on close" },
              },
              {
                id: "m-reply-1",
                threadId: "t-1",
                runId: "r-1",
                ordinal: "3",
                version: "3",
                role: "assistant",
                kind: "text",
                status: "completed",
                semantics: { userVisibleAssistantResponse: true },
                textBody: { text: "Finished first task" },
              },
              {
                id: "m-requeued-promoted",
                threadId: "t-1",
                runId: "r-2",
                ordinal: "4",
                version: "4",
                role: "user",
                kind: "text",
                status: "completed",
                input: { inputId: "in-2" },
                guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED" },
                textBody: { text: "Promoted follow-up opening r-2" },
              },
              {
                id: "m-reply-2",
                threadId: "t-1",
                runId: "r-2",
                ordinal: "5",
                version: "5",
                role: "assistant",
                kind: "text",
                status: "completed",
                semantics: { userVisibleAssistantResponse: true },
                textBody: { text: "Finished follow-up" },
              },
            ],
            runs: [],
            hasMore: false,
            nextHistoryCursor: "",
          }) as never,
      },
      {
        threadId: "t-1",
        runId: "r-2",
        resultRunId: "r-2",
        inputId: "in-2",
        firstRunId: "r-1",
        firstInputId: "in-1",
      },
      new AbortController().signal,
    );

    assert.ok(result.rounds);
    assert.deepEqual(requestedOriginalIds, []);
    assert.deepEqual(
      result.rounds.map((r) => ({
        runId: r.runId,
        inputId: r.inputId,
        text: r.text,
        reply: r.reply,
      })),
      [
        {
          runId: "r-1",
          inputId: "in-1",
          text: "First task prompt",
          reply: "Finished first task",
        },
        {
          runId: "r-2",
          inputId: "in-2",
          text: "Promoted follow-up opening r-2",
          reply: "Finished follow-up",
        },
      ],
    );
  });

  it("preserves per-round IM sender metadata for guest-dispatched tasks", async () => {
    const result = await readTaskOriginalPrompt(
      {
        taskHandoff: async () => undefined,
        originalPrompts: async () => ({
          "handoff-g1": {
            text: "帮我修一下登录超时",
            sender: {
              userId: "ou_bob",
              displayName: "张三",
              isOwner: false,
              channel: "feishu",
              guestThreadId: "guest-thread-1",
            },
          },
          "handoff-g2": {
            text: "Safari 也顺手测下",
            sender: {
              userId: "ou_carol",
              displayName: "李四",
              isOwner: false,
              channel: "feishu",
              guestThreadId: "guest-thread-1",
            },
          },
        }),
        taskDialogue: async () =>
          ({
            messages: [
              {
                id: "m-1",
                threadId: "t-guest",
                runId: "r-1",
                ordinal: "1",
                version: "1",
                role: "user",
                kind: "text",
                status: "completed",
                input: { inputId: "handoff-g1", inputOrigin: "assistant" },
                textBody: { text: "Bot rewritten prompt 1" },
              },
              {
                id: "m-2",
                threadId: "t-guest",
                runId: "r-1",
                ordinal: "2",
                version: "1",
                role: "assistant",
                kind: "text",
                status: "completed",
                semantics: { userVisibleAssistantResponse: true },
                textBody: { text: "已修复登录超时" },
              },
              {
                id: "m-3",
                threadId: "t-guest",
                runId: "r-2",
                ordinal: "3",
                version: "1",
                role: "user",
                kind: "text",
                status: "completed",
                input: { inputId: "handoff-g2", inputOrigin: "assistant" },
                textBody: { text: "Bot rewritten prompt 2" },
              },
            ],
            runs: [],
            hasMore: false,
            nextHistoryCursor: "",
          }) as never,
      },
      {
        threadId: "t-guest",
        runId: "r-2",
        resultRunId: "r-2",
        inputId: "handoff-g2",
        firstRunId: "r-1",
        firstInputId: "handoff-g1",
      },
      new AbortController().signal,
    );

    assert.ok(result.rounds);
    assert.equal(result.rounds.length, 2);
    assert.equal(result.rounds[0]?.text, "帮我修一下登录超时");
    assert.equal(result.rounds[0]?.sender?.displayName, "张三");
    assert.equal(result.rounds[1]?.text, "Safari 也顺手测下");
    assert.equal(result.rounds[1]?.sender?.displayName, "李四");
  });
});
