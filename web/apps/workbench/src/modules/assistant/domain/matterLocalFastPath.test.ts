import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { TaskPullRequest } from "@dokod/sdk";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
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
  buildLocalMatterSlice,
  filterStepPublishedFiles,
  mergeStepPullRequests,
  resolveMilestoneSliceTargetId,
  resolveSliceMessageId,
  resolveSourceMilestoneId,
} = await import("./matterLocalFastPath.ts");

describe("matterLocalFastPath", () => {
  it("builds a 0-frame local slice from main conversation messages and returns null when absent", () => {
    const messages = [
      { id: "u1", runId: "r1", role: "user", kind: "text" },
      { id: "a1", runId: "r1", role: "assistant", kind: "text" },
      { id: "u2", runId: "r2", role: "user", kind: "text" },
      { id: "a2", runId: "r2", role: "assistant", kind: "text" },
    ] as never;
    const runs = [{ run: { id: "r1" } }, { run: { id: "r2" } }] as never;
    const interactions = [{ id: "ix1", runId: "r1" }, { id: "ix2", runId: "r2" }] as never;
    const context = {
      replies: [{ id: "rep1", runId: "r1" }, { id: "rep2", runId: "r2" }] as never,
      handoffs: [
        { handoffId: "h1", taskThreadId: "t1" },
        { handoffId: "h2", taskThreadId: "t2" },
      ] as never,
      runLinks: [
        { routerRunId: "r1", taskThreadId: "t1" },
        { routerRunId: "r2", taskThreadId: "t2" },
      ] as never,
      toolSettledRunIds: ["r1", "r2"],
    };

    const hit = buildLocalMatterSlice({
      matterId: "mat_1",
      routerConversationId: "rc_main",
      messages,
      runs,
      interactions,
      context,
      attribution: {
        byInputId: { u1: ["mat_1"] },
        byRunId: { r1: ["mat_1"] },
        byTaskThreadId: { t1: "mat_1", t2: "mat_2" },
      },
    });
    assert.ok(hit);
    assert.equal(hit.segments.length, 1);
    assert.deepEqual(
      hit.segments[0]!.messages.map((m) => m.id),
      ["u1", "a1"],
    );
    assert.deepEqual(
      hit.segments[0]!.runs.map((r) => r.run.id),
      ["r1"],
    );
    assert.deepEqual(
      hit.segments[0]!.context.handoffs.map((h) => h.taskThreadId),
      ["t1"],
    );

    const miss = buildLocalMatterSlice({
      matterId: "mat_old",
      routerConversationId: "rc_main",
      messages,
      runs,
      interactions,
      context,
      attribution: { byRunId: { r1: ["mat_1"] } },
    });
    assert.equal(miss, null);
  });

  it("merges pull requests and filters expanded task deliverables by taskRunIds", () => {
    const prA: TaskPullRequest = {
      repository: "dokod-ai/dokod",
      number: 42,
      url: "https://github.com/dokod-ai/dokod/pull/42",
      title: "Fix",
      state: "open",
      draft: false,
      linkedAt: "2026-12-30T10:00:00Z",
    };
    const prB: TaskPullRequest = {
      repository: "dokod-ai/dokod",
      number: 99,
      url: "https://github.com/dokod-ai/dokod/pull/99",
      title: "Other",
      state: "open",
      draft: false,
      linkedAt: "2026-12-30T10:05:00Z",
    };
    const merged = mergeStepPullRequests([prA], [prA, prB]);
    assert.deepEqual(
      merged.map((pr) => pr.number),
      [42, 99],
    );

    const stepFiles = filterStepPublishedFiles(
      {
        files: [{ attachmentId: "a1", name: "a.pdf", mimeType: "application/pdf", sizeBytes: "1", runId: "r1" }],
        taskRunIds: ["r1", "r2"],
      },
      [
        { attachmentId: "a1", name: "a.pdf", mimeType: "application/pdf", sizeBytes: "1", runId: "r1" },
        { attachmentId: "a2", name: "b.pdf", mimeType: "application/pdf", sizeBytes: "1", runId: "r2" },
        { attachmentId: "a3", name: "c.pdf", mimeType: "application/pdf", sizeBytes: "1", runId: "r3" },
      ],
    );
    assert.deepEqual(
      stepFiles.map((f) => f.attachmentId),
      ["a1", "a2"],
    );
  });

  it("matches user messages by input.inputId in buildLocalMatterSlice", () => {
    const slice = buildLocalMatterSlice({
      matterId: "mat_in",
      routerConversationId: "rc_main",
      messages: [
        { id: "it_u1", runId: "r1", role: "user", kind: "text", input: { inputId: "inp_1", content: [] } },
        { id: "it_a1", runId: "r1", role: "assistant", kind: "text" },
      ] as never,
      runs: [{ run: { id: "r1", state: "completed" } }] as never,
      interactions: [],
      context: {
        inputMattersByInputId: { inp_1: ["mat_in"] },
        focusedMatterByInputId: { inp_1: "mat_in" },
      },
    });
    assert.ok(slice);
    assert.deepEqual(
      slice.segments[0]?.messages.map((m) => m.id),
      ["it_u1", "it_a1"],
    );
    assert.deepEqual(slice.segments[0]?.context.focusedMatterByInputId, { inp_1: "mat_in" });
  });

  it("resolves milestone locate targets inside a Matter slice", () => {
    const slice = {
      matterId: "mat_1",
      nextCursor: "",
      segments: [
        {
          routerConversationId: "rc_main",
          isCurrentMain: true,
          messages: [
            {
              id: "it_u1",
              role: "user",
              kind: "text",
              runId: "rr_1",
              input: { inputId: "inp_1", content: [{ text: "start work" }] },
              text: "start work",
            },
            {
              id: "it_a1",
              role: "assistant",
              kind: "text",
              runId: "rr_1",
              textBody: { text: "On it" },
              status: "completed",
            },
            {
              id: "it_u2",
              role: "user",
              kind: "text",
              runId: "rr_2",
              input: { inputId: "inp_2", content: [{ text: "follow up" }] },
              text: "follow up",
            },
          ],
          runs: [],
          interactions: [],
          context: {
            replies: [
              {
                id: "rep_q1",
                runId: "rr_q1",
                text: "Which branch?",
                question: { prompt: "Which branch?" },
              },
              {
                id: "rep_done",
                runId: "rr_done",
                text: "Approved",
                question: { prompt: "Ship?", resolvedAt: "2026-12-30T10:00:00Z" },
              },
            ],
            handoffs: [],
            runLinks: [{ routerRunId: "rr_1", taskThreadId: "task_1", relation: "dispatch" }],
            guestConversations: [],
            missingReferences: [],
            handoffsUnavailable: false,
            toolSettledRunIds: [],
            dispatchReceiptRunIds: [],
            suppressedNativeReplyRunIds: [],
            focusedMatterByInputId: {},
          },
        },
      ],
    } as never;

    assert.equal(
      resolveMilestoneSliceTargetId(
        { id: "rep_q1", kind: "owner_decision", status: "needs_attention" },
        slice,
      ),
      "question:rep_q1",
    );
    assert.equal(
      resolveMilestoneSliceTargetId(
        { id: "rep_done", kind: "owner_decision", status: "complete" },
        slice,
      ),
      "channel-reply:rep_done",
    );
    assert.equal(
      resolveMilestoneSliceTargetId(
        { id: "op_1", kind: "task_step", status: "complete", sourceRunId: "rr_1", sourceInputId: "inp_1" },
        slice,
      ),
      "it_a1",
    );
    assert.equal(
      resolveMilestoneSliceTargetId(
        { id: "op_2", kind: "task_step", status: "complete", sourceInputId: "inp_2" },
        slice,
      ),
      "it_u2",
    );
    assert.equal(
      resolveMilestoneSliceTargetId(
        { id: "op_3", kind: "task_step", status: "complete", taskThreadId: "task_1" },
        slice,
      ),
      "it_a1",
    );
    assert.equal(
      resolveMilestoneSliceTargetId(
        { id: "op_missing", kind: "task_step", status: "complete", sourceRunId: "rr_unknown" },
        slice,
      ),
      null,
    );
  });

  it("finds only the clicked message in a loaded page", () => {
    const slice = {
      matterId: "mat_1",
      nextCursor: "",
      segments: [
        {
          routerConversationId: "rc_1",
          isCurrentMain: true,
          messages: [
            { id: "it_u1", role: "user", kind: "text", runId: "rr_1", input: { inputId: "inp_1" } },
            { id: "it_a1", role: "assistant", kind: "text", runId: "rr_1" },
            { id: "it_ref", role: "assistant", kind: "reference", runId: "rr_2", reference: { refKind: "router_reply", refId: "rep_2" } },
          ],
          runs: [],
          interactions: [],
          context: { replies: [{ id: "rep_1", runId: "rr_1" }], runLinks: [{ routerRunId: "rr_1", taskThreadId: "task_1" }] },
        },
      ],
    } as never;
    assert.equal(resolveSliceMessageId({ messageId: "it_a1" }, slice), "it_a1");
    assert.equal(resolveSliceMessageId({ messageId: "channel-reply:rep_1" }, slice), "channel-reply:rep_1");
    assert.equal(resolveSliceMessageId({ messageId: "question:rep_2" }, slice), "question:rep_2");
    // Clicked before the server confirmed it, so the page has it under its own ID.
    assert.equal(resolveSliceMessageId({ messageId: "client-submit:user:inp_1", inputId: "inp_1" }, slice), "it_u1");
    assert.equal(resolveSliceMessageId({ messageId: "it_other" }, slice), null);
    assert.equal(resolveSliceMessageId({ messageId: "it_a1" }, undefined), null);
  });

  it("matches a click to its own timeline entry or none", () => {
    const step = (id: string, taskThreadId: string, sourceRunId: string, taskRunIds: string[]) => ({
      id, kind: "task_step" as const, sourceInputId: "inp_1", sourceRunId, taskThreadId, taskRunIds,
    });
    const milestones = [
      // Two dispatches under one title: the step keeps the Router Run of the second.
      step("step_1", "task_1", "rr_2", ["tr_1", "tr_2"]),
      { ...step("rep_q", "task_1", "rr_3", []), kind: "owner_decision" as const },
      // The Router read tr_2's result in rr_4 and gave the next step in the same Run.
      step("step_2", "task_1", "rr_4", ["tr_3"]),
      step("step_3", "task_2", "rr_4", []),
    ];
    const find = (source: Parameters<typeof resolveSourceMilestoneId>[0]) => resolveSourceMilestoneId(source, milestones);
    // Reports: the Task Run they came from, never the step that their Router Run started next.
    assert.equal(find({ runId: "rr_4", taskThreadId: "task_1", taskRunId: "tr_2" }), "step_1");
    assert.equal(find({ runId: "rr_4", taskThreadId: "task_1" }), null);
    assert.equal(find({ runId: "rr_9", taskThreadId: "task_1", taskRunId: "tr_9" }), null);
    // Dispatches: the Task Run they started, or their Router Run while that has not started.
    assert.equal(find({ runId: "rr_1", taskThreadId: "task_1", taskRunId: "tr_1", dispatched: true }), "step_1");
    assert.equal(find({ runId: "rr_4", taskThreadId: "task_2", dispatched: true }), "step_3");
    assert.equal(find({ runId: "rr_9", taskThreadId: "task_1", dispatched: true }), null);
    // Questions, also through the Task row under them.
    assert.equal(find({ runId: "rr_3", replyId: "rep_q" }), "rep_q");
    assert.equal(find({ runId: "rr_3", replyId: "rep_q", taskThreadId: "task_1" }), "rep_q");
    // Plain messages: what they started.
    assert.equal(find({ runId: "rr_2" }), "step_1");
    assert.equal(find({ inputId: "inp_1" }), "step_3");
    assert.equal(find({ runId: "rr_9", inputId: "inp_9" }), null);
  });
});
