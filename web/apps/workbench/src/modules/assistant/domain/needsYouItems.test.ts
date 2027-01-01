import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PendingSetupRequest, RouterReply } from "../contract";
import type { NeedsYouItem } from "./needsYouItems";

registerHooks({
  resolve(specifier, context, nextResolve) {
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
  foldNeedsYouItems,
  formatNeedsYouItemTitle,
  needsYouOutsideMatter,
  selectNeedsYouItems,
  setupRequestKey,
} = await import("./needsYouItems.ts");

function makeQuestion(
  overrides: Partial<RouterReply> & { id: string; title?: string; prompt?: string; questionKind?: string; pending?: boolean },
): RouterReply {
  const { title, prompt = "Proceed with deploy?", questionKind = "owner_decision", pending = true, ...rest } = overrides;
  return {
    id: overrides.id,
    routerConversationId: overrides.routerConversationId ?? "router-main",
    runId: overrides.runId ?? "run-1",
    inputId: "input-1",
    kind: "question",
    origin: "question",
    text: prompt,
    channel: "web",
    connectionId: "",
    createdAt: overrides.createdAt ?? "2026-04-20T10:00:00.000Z",
    question: {
      id: `q-${overrides.id}`,
      interactionId: "",
      ...(title ? { title } : {}),
      prompt,
      options: [],
      pending,
      kind: questionKind,
      decisionState: pending ? "pending" : "replied",
    },
    ...rest,
  };
}

function makeSetup(
  overrides: Partial<PendingSetupRequest> & {
    requestId: string;
    kind: PendingSetupRequest["kind"];
  },
): PendingSetupRequest {
  return {
    routerConversationId: overrides.routerConversationId ?? "router-main",
    runId: overrides.runId ?? "run-2",
    createdAt: overrides.createdAt ?? "2026-04-20T10:05:00.000Z",
    ...overrides,
  };
}

describe("selectNeedsYouItems", () => {
  it("names a structured question by its title and falls back to the full prompt for legacy questions", () => {
    const items = selectNeedsYouItems({
      routerGroups: [
        {
          routerConversationId: "router-main",
          pendingQuestions: [
            makeQuestion({
              id: "q-new",
              title: "先填还是直接发？",
              prompt: "先填还是直接发？\n\n当前分支的实现与定稿相反。",
              createdAt: "2026-04-20T11:00:00.000Z",
            }),
            makeQuestion({
              id: "q-old",
              prompt: "远程已经合好。\n\n先填还是直接发？",
              createdAt: "2026-04-20T10:00:00.000Z",
            }),
          ],
          pendingSetupRequests: [],
        },
      ],
    });
    assert.deepEqual(
      items.map((item) => item.kind === "question" && item.prompt),
      ["先填还是直接发？", "远程已经合好。 先填还是直接发？"],
    );
  });

  it("projects pending questions and setup requests newest-first, deriving dismissibility and attachment targets", () => {
    const items = selectNeedsYouItems({
      routerGroups: [
        {
          routerConversationId: "router-main",
          pendingQuestions: [
            makeQuestion({ id: "q-old", prompt: "Older decision", createdAt: "2026-04-20T09:00:00.000Z", referenceMessageId: "msg-old" }),
            makeQuestion({ id: "q-quick", prompt: "Quick suggestion", questionKind: "quick_reply", createdAt: "2026-04-20T12:00:00.000Z" }),
            makeQuestion({ id: "q-resolved", prompt: "Already answered", pending: false }),
            makeQuestion({ id: "q-answered-local", prompt: "Answered locally", createdAt: "2026-04-20T11:30:00.000Z" }),
            makeQuestion({ id: "q-task", prompt: "Approve deployment?", questionKind: "handoff_question", createdAt: "2026-04-20T10:30:00.000Z" }),
          ],
          pendingSetupRequests: [
            makeSetup({
              requestId: "env-1",
              kind: "environment_variable",
              referenceMessageId: "msg-env-1",
              sourceThreadId: "task-1",
              variableNames: ["OPENAI_API_KEY", "STRIPE_SECRET"],
              createdAt: "2026-04-20T11:00:00.000Z",
            }),
            makeSetup({
              requestId: "conn-settled",
              kind: "connector",
              connectorKey: "slack",
              createdAt: "2026-04-20T11:45:00.000Z",
            }),
            makeSetup({
              requestId: "mcp-1",
              kind: "custom_mcp",
              serverName: "Linear MCP",
              createdAt: "2026-04-20T09:30:00.000Z",
            }),
          ],
          locallyAnsweredReplyIds: ["q-answered-local"],
        },
      ],
      locallySettledSetupKeys: new Set([setupRequestKey("connector", "conn-settled")]),
    });

    assert.deepEqual(
      items.map((item) => ({
        kind: item.kind,
        dismissible: item.dismissible,
        attachmentId: item.attachmentId,
        referenceMessageId: item.referenceMessageId,
      })),
      [
        {
          kind: "setup-request",
          dismissible: true,
          attachmentId: "request-card:environment_variable:env-1",
          referenceMessageId: "msg-env-1",
        },
        {
          kind: "question",
          dismissible: false,
          attachmentId: "question:q-task",
          referenceMessageId: undefined,
        },
        {
          kind: "setup-request",
          dismissible: true,
          attachmentId: "request-card:custom_mcp:mcp-1",
          referenceMessageId: undefined,
        },
        {
          kind: "question",
          dismissible: true,
          attachmentId: "question:q-old",
          referenceMessageId: "msg-old",
        },
      ],
    );
  });

  it("names the Task behind a setup request without loaded handoffs, but never the Router itself", () => {
    const items = selectNeedsYouItems({
      routerGroups: [
        {
          routerConversationId: "router-main",
          pendingQuestions: [],
          pendingSetupRequests: [
            makeSetup({ requestId: "env-task", kind: "environment_variable", sourceThreadId: "task-1" }),
            makeSetup({ requestId: "env-router", kind: "environment_variable", sourceThreadId: "router-main" }),
          ],
        },
      ],
    });
    assert.deepEqual(
      Object.fromEntries(items.map((item) => [item.kind === "setup-request" && item.requestId, item.taskThreadId])),
      { "env-task": "task-1", "env-router": undefined },
    );
  });

  it("deduplicates questions and setup requests across router groups", () => {
    const items = selectNeedsYouItems({
      routerGroups: [
        {
          routerConversationId: "router-main",
          pendingQuestions: [makeQuestion({ id: "q-1", prompt: "First" })],
          pendingSetupRequests: [makeSetup({ requestId: "conn-1", kind: "connector", connectorKey: "github" })],
        },
        {
          routerConversationId: "router-side",
          pendingQuestions: [makeQuestion({ id: "q-1", prompt: "Duplicate" })],
          pendingSetupRequests: [makeSetup({ requestId: "conn-1", kind: "connector", connectorKey: "github" })],
        },
      ],
    });
    assert.equal(items.length, 2);
  });

  it("includes direct Task setup requests, deduplicating against router-relayed setup cards", () => {
    const items = selectNeedsYouItems({
      routerGroups: [
        {
          routerConversationId: "router-main",
          pendingQuestions: [],
          pendingSetupRequests: [
            makeSetup({
              requestId: "env-relayed",
              kind: "environment_variable",
              variableNames: ["RELAYED_KEY"],
              createdAt: "2026-04-20T11:00:00.000Z",
            }),
          ],
        },
      ],
      directSetupRequests: [
        makeSetup({
          requestId: "env-relayed",
          kind: "environment_variable",
          routerConversationId: "",
          sourceThreadId: "task-relayed",
          variableNames: ["RELAYED_KEY"],
          createdAt: "2026-04-20T11:00:00.000Z",
        }),
        makeSetup({
          requestId: "env-direct",
          kind: "environment_variable",
          routerConversationId: "",
          sourceThreadId: "task-120",
          referenceMessageId: "msg-65",
          variableNames: ["QA_V5_218"],
          createdAt: "2026-04-20T10:30:00.000Z",
        }),
        makeSetup({
          requestId: "env-settled",
          kind: "environment_variable",
          routerConversationId: "",
          sourceThreadId: "task-settled",
          variableNames: ["DONE_KEY"],
          createdAt: "2026-04-20T10:20:00.000Z",
        }),
      ],
      locallySettledSetupKeys: new Set([setupRequestKey("environment_variable", "env-settled")]),
    });

    assert.deepEqual(
      items.map((item) => ({
        kind: item.kind,
        routerConversationId: item.routerConversationId,
        taskThreadId: item.taskThreadId,
        dismissible: item.dismissible,
        attachmentId: item.attachmentId,
      })),
      [
        {
          kind: "setup-request",
          routerConversationId: "router-main",
          taskThreadId: undefined,
          dismissible: true,
          attachmentId: "request-card:environment_variable:env-relayed",
        },
        {
          kind: "setup-request",
          routerConversationId: "",
          taskThreadId: "task-120",
          dismissible: true,
          attachmentId: "request-card:environment_variable:env-direct",
        },
      ],
    );
  });
});

describe("formatNeedsYouItemTitle", () => {
  const t = (key: string, params?: Record<string, string | number>) =>
    params ? `${key}:${JSON.stringify(params)}` : key;

});

describe("foldNeedsYouItems", () => {
  const makeItems = (count: number): NeedsYouItem[] =>
    Array.from({ length: count }, (_, idx) => ({
      kind: "question" as const,
      routerConversationId: "router-main",
      replyId: `q-${idx}`,
      runId: `run-${idx}`,
      attachmentId: `question:q-${idx}`,
      prompt: `Decision ${idx}`,
      dismissible: true,
      timestamp: `2026-04-20T10:0${idx}:00.000Z`,
    }));

});

describe("needsYouOutsideMatter", () => {
  it("leaves out what belongs to the open Matter by Task, question, or Run", () => {
    const items = selectNeedsYouItems({
      routerGroups: [
        {
          routerConversationId: "router-main",
          pendingQuestions: [
            makeQuestion({ id: "own-question" }),
            makeQuestion({ id: "own-task-question", taskThreadId: "task-own" }),
            makeQuestion({ id: "other-question" }),
          ],
          pendingSetupRequests: [
            makeSetup({ requestId: "own-setup", kind: "connector", runId: "run-own" }),
            makeSetup({ requestId: "other-setup", kind: "connector", runId: "run-other" }),
          ],
        },
      ],
    });
    const outside = needsYouOutsideMatter(items, {
      taskThreadIds: ["task-own"],
      milestones: [
        { id: "own-question", kind: "owner_decision" },
        { id: "step-1", kind: "task_step", sourceRunId: "run-own" },
      ],
    });
    assert.deepEqual(
      outside.map((item) => (item.kind === "question" ? item.replyId : item.requestId)).sort(),
      ["other-question", "other-setup"],
    );
  });
});
