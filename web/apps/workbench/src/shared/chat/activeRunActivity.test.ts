import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { DokodTranscriptMessage, TranscriptRun } from "./conversation.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(key){return key;}", shortCircuit: true };
    }
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return { url: candidate.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { resolveProcessingBusy, resolveThreadWorkActivity, selectActiveRun } = await import("./activeRunActivity.ts");

const activeRun: TranscriptRun = {
  id: "router-run",
  threadId: "router-thread",
  order: "2",
  state: "running",
};

function message(ordinal: number, overrides: Partial<DokodTranscriptMessage> = {}): DokodTranscriptMessage {
  return {
    id: `message-${ordinal}`,
    runId: activeRun.id,
    threadId: activeRun.threadId,
    commandId: "",
    ordinal: String(ordinal),
    version: "1",
    role: "assistant",
    kind: "text",
    status: "completed",
    ...overrides,
  };
}

const user = message(1, { role: "user", input: { text: "Inspect the project" } });
const preToolReply = message(2, { textBody: { text: "I’ll look through the project." } });
const steer = message(3, {
  role: "user",
  input: { text: "Focus on the test failures" },
  guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_DELIVERED" },
  occurredAtUnixMs: "2000",
});

function processingBusy(input: Partial<Parameters<typeof resolveProcessingBusy>[0]>): boolean {
  return resolveProcessingBusy({
    activeRun,
    isTaskSummaryTransition: false,
    suppressBareProcessing: false,
    hasActiveTool: false,
    messages: [user],
    activityMessages: [],
    ...input,
  });
}

describe("resolveProcessingBusy", () => {
  it("is busy while work goes on whose Run is not in the conversation", () => {
    assert.equal(processingBusy({ activeRun: undefined, hiddenWork: true }), true);
    assert.equal(processingBusy({ activeRun: undefined }), false);
  });

  it("keeps status visible when a tool starts after a completed pre-tool reply", () => {
    const tool = message(3, { kind: "tool_call", status: "running" });
    assert.equal(processingBusy({
      hasActiveTool: true,
      messages: [user, preToolReply],
      activityMessages: [tool],
    }), true);
  });

  it("keeps status visible after the tool finishes while awaiting the next reply", () => {
    const tool = message(3, { kind: "tool_call" });
    assert.equal(processingBusy({
      messages: [user, preToolReply],
      activityMessages: [tool],
    }), true);
  });

  it("shows status when reasoning starts after a completed reply", () => {
    const reasoning = message(3, { kind: "reasoning", status: "running" });
    assert.equal(processingBusy({
      messages: [user, preToolReply],
      activityMessages: [reasoning],
    }), true);
  });

  it("shows status after a steer follows a completed assistant reply in the same Run", () => {
    assert.equal(processingBusy({
      messages: [user, preToolReply, steer],
    }), true);
  });

  it("shows status after a steer follows a channel reply in the same Run", () => {
    assert.equal(processingBusy({
      messages: [user, steer],
      runAttachments: [{ id: "channel-reply:1", anchorRunId: activeRun.id, occurredAt: 1000 }],
    }), true);
  });

  it("uses work after the latest user message when the only reply is a channel reply", () => {
    const input = {
      messages: [user, steer],
      runAttachments: [{ id: "channel-reply:1", anchorRunId: activeRun.id, occurredAt: 2000 }],
    };
    assert.equal(processingBusy({ ...input, activityMessages: [message(2, { kind: "tool_call" })] }), false);
    assert.equal(processingBusy({ ...input, activityMessages: [message(4, { kind: "tool_call" })] }), true);
  });

  it("hides status while visible reply text is streaming", () => {
    const streamingReply = message(4, {
      status: "running",
      textBody: { text: "Here’s what I found" },
    });
    assert.equal(processingBusy({
      hasActiveTool: true,
      messages: [user, preToolReply, streamingReply],
      activityMessages: [message(3, { kind: "tool_call", status: "running" })],
    }), false);
  });

  it("keeps status hidden after the final reply while the Run settles", () => {
    assert.equal(processingBusy({
      messages: [user, preToolReply, message(5, { textBody: { text: "Tests are passing." } })],
      activityMessages: [
        message(3, { kind: "tool_call" }),
        message(4, { kind: "reasoning" }),
        message(6, { kind: "reasoning" }),
      ],
    }), false);
  });

  it("hides processing status in the post-assistant_reply_skip settling window after thread_send + skip", () => {
    const threadSend = message(2, {
      kind: "tool_call",
      status: "completed",
      agentItem: { item: { mcpToolCall: { server: "dokod", tool: "thread_send" } } },
    });
    const replySkip = message(3, {
      kind: "tool_call",
      status: "completed",
      agentItem: { item: { mcpToolCall: { server: "dokod", tool: "assistant_reply_skip", input: { to: ["r1"] } } } },
    });

    assert.equal(processingBusy({
      messages: [],
      activityMessages: [threadSend, replySkip],
    }), false);

    // A steer arriving after assistant_reply_skip restores busy status.
    const postSkipSteer = message(4, {
      role: "user",
      input: { text: "Actually also check logs" },
      guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_DELIVERED" },
      occurredAtUnixMs: "3000",
    });
    assert.equal(processingBusy({
      messages: [postSkipSteer],
      activityMessages: [threadSend, replySkip],
    }), true);

    // Reasoning starting after assistant_reply_skip (multi-input turn) restores busy status.
    assert.equal(processingBusy({
      messages: [],
      activityMessages: [threadSend, replySkip, message(4, { kind: "reasoning", status: "running" })],
    }), true);

    // Once the skip finished every input of the Run, trailing reasoning or text only closes it.
    const settled = { activeRunToolSettled: true, messages: [user] };
    assert.equal(processingBusy({
      ...settled,
      activityMessages: [threadSend, replySkip, message(4, { kind: "reasoning", status: "running" })],
    }), false);
    assert.equal(processingBusy({
      ...settled,
      activityMessages: [
        threadSend,
        replySkip,
        message(4, { textBody: { text: "Done." }, semantics: { userVisibleAssistantResponse: false } }),
      ],
    }), false);
    // A steer or further tool work after it is new work.
    assert.equal(processingBusy({
      activeRunToolSettled: true,
      messages: [user, postSkipSteer],
      activityMessages: [threadSend, replySkip, message(5, { kind: "reasoning", status: "running" })],
    }), true);
    assert.equal(processingBusy({
      ...settled,
      activityMessages: [threadSend, replySkip, message(4, { kind: "tool_call" })],
    }), true);

    // Normal assistant_reply without channel-reply attachment still keeps busy until reply arrives.
    const explicitReplyTool = message(3, {
      kind: "tool_call",
      status: "completed",
      agentItem: { item: { mcpToolCall: { server: "dokod", tool: "assistant_reply" } } },
    });
    assert.equal(processingBusy({
      messages: [],
      activityMessages: [threadSend, explicitReplyTool],
    }), true);
  });

  it("treats an inline router_reply reference (server role=system) after the latest user message as a completed reply", () => {
    const inlineReply = message(2, {
      role: "system",
      kind: "reference",
      status: "completed",
      reference: { refKind: "router_reply", refId: "rep-inline" },
    });
    const steer = {
      ...user,
      id: "steer-3",
      ordinal: "3",
      guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_DELIVERED" as const },
    };
    assert.equal(
      processingBusy({ messages: [user, inlineReply], activityMessages: [] }),
      false,
    );
    assert.equal(
      processingBusy({ messages: [user, inlineReply, steer], activityMessages: [] }),
      true,
    );
  });

  it("never shows bare processing status for reply_only Runs across pending and running states, while allowing new user sends", () => {
    const replyOnlyPending: TranscriptRun = {
      ...activeRun,
      id: "voice-summary-run",
      state: "pending",
      exposure: "reply_only",
    };
    const replyOnlyRunning: TranscriptRun = {
      ...replyOnlyPending,
      state: "running",
    };
    assert.equal(
      processingBusy({
        activeRun: undefined,
        startingRun: replyOnlyPending,
        messages: [],
      }),
      false,
    );
    assert.equal(
      processingBusy({
        activeRun: replyOnlyRunning,
        messages: [],
      }),
      false,
    );
    // A user submitting a new input after the voice summary immediately sees processing status.
    assert.equal(
      processingBusy({
        activeRun: undefined,
        startingRun: replyOnlyPending,
        preparingInputId: "local-send-1",
        messages: [],
      }),
      true,
    );
  });

  it("evaluates pending startingRun using reply visibility, retry state, and background suppression", () => {
    const pendingRun: TranscriptRun = {
      ...activeRun,
      id: "pending-run",
      state: "pending",
      exposure: "public",
    };
    // Normal pending Run without reply yet -> shows thinking.
    assert.equal(
      processingBusy({
        activeRun: undefined,
        startingRun: pendingRun,
        messages: [message(1, { runId: pendingRun.id, role: "user", input: { text: "hello" } })],
      }),
      true,
    );
    // Pending Run that already has a visible reply -> hides thinking.
    assert.equal(
      processingBusy({
        activeRun: undefined,
        startingRun: pendingRun,
        messages: [
          message(1, { runId: pendingRun.id, role: "user", input: { text: "hello" } }),
          message(2, { runId: pendingRun.id, textBody: { text: "Here is the reply" } }),
        ],
      }),
      false,
    );
    // Pending Run waiting for automatic retry keeps thinking visible even if an earlier attempt left text.
    assert.equal(
      processingBusy({
        activeRun: undefined,
        startingRun: { ...pendingRun, retryAttempt: 1 },
        messages: [
          message(1, { runId: pendingRun.id, role: "user", input: { text: "hello" } }),
          message(2, { runId: pendingRun.id, textBody: { text: "Partial earlier attempt" } }),
        ],
      }),
      true,
    );
    // Pending background Run with suppression active stays hidden.
    assert.equal(
      processingBusy({
        activeRun: undefined,
        startingRun: pendingRun,
        suppressBareProcessing: true,
        messages: [],
      }),
      false,
    );
  });

  it("keeps processing status visible while an active run is waiting_reconnect or confirming", () => {
    for (const recoveryState of ["waiting_reconnect", "confirming"] as const) {
      assert.equal(
        processingBusy({
          activeRun: { ...activeRun, recoveryState },
          messages: [user, preToolReply],
          activityMessages: [],
        }),
        true,
      );
    }
  });

  it("does not let a brief confirming state bring the processing status back", () => {
    const confirming = { ...activeRun, recoveryState: "confirming" };
    const input = { activeRun: confirming, messages: [user, preToolReply], activityMessages: [] };
    assert.equal(processingBusy({ ...input, runWaits: false }), false);
    assert.equal(processingBusy({ ...input, runWaits: true }), true);
  });

  it("keeps processing status visible below a reply that stopped streaming when the computer went offline", () => {
    const cutReply = { ...preToolReply, status: "running" };
    assert.equal(processingBusy({ messages: [user, cutReply] }), false);
    assert.equal(processingBusy({ messages: [user, cutReply], runWaits: true }), true);
    assert.equal(processingBusy({ activeRun: undefined, runWaits: true }), false);
  });
});

describe("selectActiveRun", () => {
  it("shows status for the newer running Run when an earlier Run is still canceling", () => {
    const cancelingRun = { ...activeRun, id: "canceling-run", order: "1", state: "cancel_requested" };
    const selected = selectActiveRun([{ run: cancelingRun }, { run: activeRun }]);
    const busy = processingBusy({
      activeRun: selected,
      messages: [
        message(1, { runId: cancelingRun.id, textBody: { text: "Earlier reply" } }),
        { ...user, id: "message-2", ordinal: "2" },
      ],
    });
    assert.deepEqual({ runId: selected?.id, busy }, { runId: activeRun.id, busy: true });
  });
});

describe("resolveThreadWorkActivity", () => {
  it("thinks while work goes on whose Run is not in the conversation", () => {
    assert.equal(resolveThreadWorkActivity({ activeRun: undefined, messages: [], hiddenWork: true }), "thinking");
  });

  it("keeps reply_only idle unless visible reply text is streaming or user sends a new input", () => {
    const replyOnly: TranscriptRun = { ...activeRun, id: "voice-1", state: "running", exposure: "reply_only" };
    assert.equal(resolveThreadWorkActivity({ activeRun: replyOnly, messages: [] }), "idle");
    assert.equal(
      resolveThreadWorkActivity({
        activeRun: replyOnly,
        messages: [message(2, { runId: replyOnly.id, status: "running", textBody: { text: "纪要输出中" } })],
      }),
      "responding",
    );
    assert.equal(
      resolveThreadWorkActivity({
        activeRun: replyOnly,
        messages: [message(2, { runId: replyOnly.id, status: "completed", textBody: { text: "纪要完成" } })],
      }),
      "idle",
    );
    assert.equal(
      resolveThreadWorkActivity({
        activeRun: replyOnly,
        preparingInputId: "local-send-1",
        messages: [],
      }),
      "thinking",
    );
  });

  it("matches conversation busy rules after a finished tool + final reply, quiet background handoff_report, and channel replies", () => {
    // Tool finished earlier in the Run, then final reply completed -> avatar returns to idle while Run settles.
    assert.equal(
      resolveThreadWorkActivity({
        activeRun,
        runningActivity: { hasActiveTool: false, hasFinishedTool: true, activity: "responding" },
        messages: [
          user,
          message(2, { kind: "tool_call", status: "completed" }),
          message(3, { status: "completed", textBody: { text: "全部完成" } }),
        ],
      }),
      "idle",
    );
    // Quiet background handoff_report Run in pending or running stays idle when no tool work is active.
    const bgPending: TranscriptRun = { ...activeRun, id: "bg-run", state: "pending" };
    const handoffNotice = message(1, {
      runId: bgPending.id,
      role: "system",
      kind: "notice",
      notice: { noticeKind: "handoff_report", text: "Worker finished" },
    } as never);
    assert.equal(
      resolveThreadWorkActivity({
        activeRun: bgPending,
        runningActivity: { hasActiveTool: false, hasFinishedTool: false },
        messages: [handoffNotice],
      }),
      "idle",
    );
    // Channel reply already delivered -> avatar returns to idle.
    assert.equal(
      resolveThreadWorkActivity({
        activeRun,
        runningActivity: { hasActiveTool: false, hasFinishedTool: false },
        messages: [user],
        runAttachments: [{ id: "channel-reply:1", anchorRunId: activeRun.id, occurredAt: 1000 }],
      }),
      "idle",
    );
  });
});
