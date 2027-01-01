import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.endsWith("/i18n") ||
      specifier === "../../i18n" ||
      specifier === "../../../i18n"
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
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { isAssistantCommentary, isOpenRunStopRequested, isVisibleAssistantReplyMessage, projectDokodConversation, resolveRunWaitState } = await import("./conversation.ts");

function makeAssistantMessage(
  id: string,
  ordinal: string,
  text: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    threadId: "router-1",
    runId: "run-1",
    commandId: "",
    ordinal,
    version: "1",
    role: "assistant",
    kind: "text",
    status: "completed",
    semantics: { userVisibleAssistantResponse: true },
    textBody: { text },
    ...overrides,
  } as any;
}

describe("isAssistantCommentary and isVisibleAssistantReplyMessage", () => {
  it("classifies ASSISTANT_PHASE_COMMENTARY and userVisibleAssistantResponse=false as commentary while keeping FINAL replies, notices, errors and questions visible", () => {
    const commentaryByPhase = makeAssistantMessage("m-phase-commentary", "1", "Checking files...", {
      agentItem: { item: { assistantText: { text: "Checking files...", phase: "ASSISTANT_PHASE_COMMENTARY" } } },
    });
    const commentaryBySemantics = makeAssistantMessage("m-sem-commentary", "2", "Running tests...", {
      semantics: { userVisibleAssistantResponse: false },
    });
    const finalReply = makeAssistantMessage("m-final", "3", "All checks passed.", {
      agentItem: { item: { assistantText: { text: "All checks passed.", phase: "ASSISTANT_PHASE_FINAL", userVisibleResponse: true } } },
    });
    const unspecifiedReply = makeAssistantMessage("m-unspecified", "4", "Interrupted output", {
      status: "interrupted",
      agentItem: { item: { assistantText: { text: "Interrupted output", phase: "ASSISTANT_PHASE_UNSPECIFIED", userVisibleResponse: true } } },
    });
    const noticeMsg = makeAssistantMessage("m-notice", "5", "Warning", {
      notice: { noticeKind: "warning", text: "Warning" },
      semantics: { userVisibleAssistantResponse: false },
    });
    const childMsg = makeAssistantMessage("m-child", "6", "Subagent note", {
      child: { agentSessionId: "sub-1" },
      semantics: { userVisibleAssistantResponse: false },
    });
    const questionCall = makeAssistantMessage("m-question", "7", "", {
      kind: "tool_call",
      agentItem: { item: { interactionCall: { kind: "INTERACTION_KIND_QUESTION" } } },
      semantics: { userVisibleAssistantResponse: false },
    });
    const memorySyncMsg = makeAssistantMessage("m-mem", "8", "Synced memory", {
      agentItem: { item: { assistantText: { text: "Synced memory", phase: "ASSISTANT_PHASE_COMMENTARY", userVisibleResponse: false } } },
      semantics: { memorySync: true, userVisibleAssistantResponse: false },
    });

    assert.equal(isAssistantCommentary(commentaryByPhase), true);
    assert.equal(isVisibleAssistantReplyMessage(commentaryByPhase), false);

    assert.equal(isAssistantCommentary(commentaryBySemantics), true);
    assert.equal(isVisibleAssistantReplyMessage(commentaryBySemantics), false);

    assert.equal(isAssistantCommentary(finalReply), false);
    assert.equal(isVisibleAssistantReplyMessage(finalReply), true);

    assert.equal(isAssistantCommentary(unspecifiedReply), false);
    assert.equal(isVisibleAssistantReplyMessage(unspecifiedReply), true);

    assert.equal(isAssistantCommentary(noticeMsg), false);
    assert.equal(isAssistantCommentary(childMsg), true);
    assert.equal(isVisibleAssistantReplyMessage(childMsg), false);
    assert.equal(isAssistantCommentary(questionCall), false);
    assert.equal(isAssistantCommentary(memorySyncMsg), false);
    assert.equal(isVisibleAssistantReplyMessage(memorySyncMsg), false);
  });

  it("excludes interrupted commentary from activityMessages on an active retried Run", () => {
    const interruptedCommentary = makeAssistantMessage(
      "m-int-commentary",
      "1",
      "Checking attempt 1 files...",
      {
        status: "interrupted",
        semantics: { userVisibleAssistantResponse: false },
      },
    );
    const liveCommentary = makeAssistantMessage(
      "m-live-commentary",
      "2",
      "Retrying on attempt 2...",
      {
        status: "running",
        agentItem: { item: { assistantText: { text: "Retrying on attempt 2...", phase: "ASSISTANT_PHASE_COMMENTARY" } } },
        semantics: { userVisibleAssistantResponse: false },
      },
    );
    const memorySync = makeAssistantMessage("m-mem-sync", "3", "Syncing memory...", {
      status: "running",
      agentItem: { item: { assistantText: { text: "Syncing memory...", phase: "ASSISTANT_PHASE_COMMENTARY" } } },
      semantics: { memorySync: true, userVisibleAssistantResponse: false },
    });
    const runs = [{ run: { id: "run-1", threadId: "router-1", order: "1", state: "running" } }];

    const projected = projectDokodConversation({
      thread: { id: "router-1", agentKey: "codex" },
      runs,
      messages: [interruptedCommentary, liveCommentary, memorySync],
    });
    assert.deepEqual(
      projected.activityMessages.map((m) => m.id),
      ["m-live-commentary"],
    );
  });
});

it("reuses completed Run projection across tail updates and invalidates on paging, hydration and state changes", () => {
  const cache = new WeakMap();
  const run = { id: "run-1", threadId: "router-1", order: "1", state: "completed" };
  const first = makeAssistantMessage("first", "1", "Checking...", {
    agentItem: { item: { assistantText: { text: "Checking...", phase: "ASSISTANT_PHASE_COMMENTARY" } } },
    semantics: { userVisibleAssistantResponse: false },
  });
  const second = makeAssistantMessage("second", "3", "long final answer", {
    agentItem: { item: { assistantText: { text: "long final answer", phase: "ASSISTANT_PHASE_FINAL", userVisibleResponse: true } } },
  });
  const other = makeAssistantMessage("other", "2", "active", { runId: "run-2", status: "running" });
  const project = (messages: typeof first[], state = run.state) => {
    const input = {
      thread: { id: run.threadId, agentKey: "codex" },
      runs: [{ run: { ...run, state } }, { run: { ...run, id: "run-2", state: "running" } }],
      messages,
    };
    const result = projectDokodConversation(input, cache);
    assert.deepEqual(result, projectDokodConversation(input));
    return result.messages;
  };
  const initial = project([second, other, first]);
  assert.equal(initial[0], first);
  assert.equal(project([first, { ...other, textBody: { text: "new" } }, second])[0], initial[0]);
  const hydrated = { ...second, textBody: { text: "ok" } };
  assert.equal(project([first, other, hydrated])[2], hydrated);
  assert.equal(project([first, other], "interrupted").length, 2);
});

it("reuses projected mixed input and invalidates completed rows when tool visibility changes", () => {
  const cache = new WeakMap();
  const input = {
    thread: { id: "router-1", agentKey: "codex" },
    runs: [{ run: { id: "run-1", threadId: "router-1", order: "1", state: "completed" } }],
    messages: [
      makeAssistantMessage("input", "1", "", {
        role: "user", notice: { noticeKind: "thread_input" },
        input: { content: [{ inputKind: "handoff_report", text: "internal" }, { text: "hello" }] },
      }),
      makeAssistantMessage("tool", "2", "", { kind: "tool_call" }),
    ],
  };
  const projected = projectDokodConversation(input, cache);
  assert.equal(projected.messages.length, 2);
  assert.equal(projected.messages[0]?.input?.text, "hello");
  assert.equal(projectDokodConversation(input, cache).messages[0], projected.messages[0]);
  const hidden = { ...input, showToolCalls: false };
  assert.deepEqual(projectDokodConversation(hidden, cache), projectDokodConversation(hidden));
  assert.equal(projectDokodConversation(hidden, cache).messages.length, 1);
});

it("hides generic reference items from native bubbles while keeping their Run", () => {
  const projected = projectDokodConversation({
    thread: { id: "router-1", agentKey: "codex" },
    runs: [{ run: { id: "run-explicit-only", threadId: "router-1", order: "1", state: "completed" } }],
    messages: [
      {
        id: "ref-1",
        threadId: "router-1",
        runId: "run-explicit-only",
        ordinal: "1",
        role: "system",
        kind: "reference",
        status: "completed",
        reference: { refKind: "router_reply", refId: "reply-1" },
      },
    ],
  });
  assert.deepEqual(projected.messages, []);
  assert.deepEqual(projected.runs.map(({ run }) => run.id), ["run-explicit-only"]);
});

it("hides question_answer control notices and thread_input blocks from visible chat bubbles", () => {
  const projected = projectDokodConversation({
    thread: { id: "router-1", agentKey: "codex" },
    runs: [{ run: { id: "run-ans", threadId: "router-1", order: "1", state: "completed" } }],
    messages: [
      {
        id: "msg-ans-notice",
        threadId: "router-1",
        runId: "run-ans",
        ordinal: "1",
        role: "user",
        kind: "text",
        status: "completed",
        notice: { noticeKind: "question_answer", text: "Yes, deploy now" },
      },
      {
        id: "msg-ans-mixed",
        threadId: "router-1",
        runId: "run-ans",
        ordinal: "2",
        role: "user",
        kind: "text",
        status: "completed",
        notice: {
          noticeKind: "thread_input",
          input: {
            content: [{ type: "text", text: "Ship staging", inputKind: "question_answer" }],
          },
        },
      },
    ],
  });
  assert.deepEqual(projected.messages, []);
});

it("excludes subagent child items from main timeline messages and activity", () => {
  const runs = [{ run: { id: "run-1", threadId: "router-1", order: "1", state: "running" } }];
  const projected = projectDokodConversation({
    thread: { id: "router-1", agentKey: "codex" },
    runs,
    messages: [
      makeAssistantMessage("root-reply", "1", "Main reply"),
      makeAssistantMessage("child-text", "2", "我", {
        status: "interrupted",
        child: { agentSessionId: "sub-1" },
        agentItem: { item: { assistantText: { text: "我", phase: "ASSISTANT_PHASE_COMMENTARY", userVisibleResponse: false } } },
        semantics: { userVisibleAssistantResponse: false },
      }),
      makeAssistantMessage("child-user", "3", "Delegated prompt", {
        role: "user",
        child: { agentSessionId: "sub-1" },
      }),
      makeAssistantMessage("child-tool", "4", "", {
        kind: "tool_call",
        status: "running",
        child: { agentSessionId: "sub-1" },
      }),
      makeAssistantMessage("child-thinking", "5", "Thinking", {
        kind: "reasoning",
        status: "running",
        child: { agentSessionId: "sub-1" },
      }),
    ],
  });
  assert.deepEqual(
    projected.messages.map((m) => m.id),
    ["root-reply"],
  );
  assert.deepEqual(projected.activityMessages, []);
});

describe("resolveRunWaitState", () => {
  const mac = { computerId: "mac-1", kind: "local", status: "offline" };
  const cloud = { computerId: "cloud-1", kind: "cloud", status: "offline" };
  const onMac = { agentComputerId: "mac-1" };
  const running = [{ run: { state: "running" } }];

  it("waits for the Agent's Mac while that Mac is offline", () => {
    assert.equal(resolveRunWaitState(running, onMac, [cloud, mac]), "waiting_reconnect");
    assert.equal(resolveRunWaitState([{ run: { state: "pending" } }], onMac, [mac]), "waiting_reconnect");
    // The Thread summary answers before the Run row arrives.
    assert.equal(resolveRunWaitState([], { ...onMac, currentRunState: "running" }, [mac]), "waiting_reconnect");
  });

  it("waits for nothing while the Mac is online or no Run is open", () => {
    assert.equal(resolveRunWaitState(running, onMac, [{ ...mac, status: "ready" }]), undefined);
    assert.equal(resolveRunWaitState([{ run: { state: "completed" } }], { ...onMac, currentRunState: "completed" }, [mac]), undefined);
    assert.equal(resolveRunWaitState([], onMac, [mac]), undefined);
  });

  it("does not speak for a Cloud Computer, another Mac or a computer the directory lacks", () => {
    assert.equal(resolveRunWaitState(running, { agentComputerId: "cloud-1" }, [cloud, mac]), undefined);
    assert.equal(resolveRunWaitState(running, { agentComputerId: "mac-2" }, [mac]), undefined);
    assert.equal(resolveRunWaitState(running, {}, [mac]), undefined);
  });

  it("keeps the state Server recorded", () => {
    const confirming = [{ run: { state: "running", recoveryState: "confirming" } }];
    assert.equal(resolveRunWaitState(confirming, onMac, [mac]), "confirming");
    const waiting = [{ run: { state: "running", recoveryState: "waiting_reconnect" } }];
    assert.equal(resolveRunWaitState(waiting, onMac, [{ ...mac, status: "ready" }]), "waiting_reconnect");
  });
});

describe("isOpenRunStopRequested", () => {
  it("reads the stop of the open Run only", () => {
    const stopped = { run: { state: "running", stopRequested: true } };
    assert.equal(isOpenRunStopRequested([stopped]), true);
    assert.equal(isOpenRunStopRequested([{ run: { state: "running" } }]), false);
    assert.equal(isOpenRunStopRequested([{ run: { state: "canceled", stopRequested: true } }]), false);
    assert.equal(isOpenRunStopRequested([{ run: { state: "canceled", stopRequested: true } }, { run: { state: "running" } }]), false);
  });
});
