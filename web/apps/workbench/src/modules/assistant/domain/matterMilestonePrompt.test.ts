import "../../../../scripts/resolveTestModules.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ConversationMessage, MatterConversationReply, RouterRunTaskLink } from "@dokod/sdk";

const { resolveMilestoneOrigins } = await import("./matterMilestonePrompt.ts");

function ownerMessage(
  id: string,
  runId: string,
  inputId: string,
  text: string,
  tsMs: number,
): ConversationMessage {
  return {
    id,
    role: "user",
    runId,
    occurredAtUnixMs: String(tsMs),
    displayText: text,
    input: {
      inputId,
      inputOrigin: "owner",
      text,
    },
  } as unknown as ConversationMessage;
}

function makeStep(overrides: {
  id: string;
  taskThreadId: string;
  sourceInputId?: string;
  sourceRunId?: string;
  taskRunIds?: string[];
  createdAt: string;
  replyExcerpt?: string;
  title?: string;
}) {
  return {
    id: overrides.id,
    kind: "task_step" as const,
    status: "complete" as const,
    title: overrides.title ?? overrides.taskThreadId,
    taskThreadId: overrides.taskThreadId,
    sourceInputId: overrides.sourceInputId ?? "",
    sourceRunId: overrides.sourceRunId ?? "",
    taskRunIds: overrides.taskRunIds ?? [],
    createdAt: overrides.createdAt,
    replyExcerpt: overrides.replyExcerpt ?? "",
    files: [],
    fileCount: 0,
    webPreviews: [],
    pullRequests: [],
  };
}

describe("resolveMilestoneOrigins", () => {
  it("preserves attribution when taskThreadId is empty string", () => {
    const t0 = Date.parse("2027-01-01T10:00:00.000Z");
    const t1 = t0 + 60_000;
    const milestones = [
      makeStep({
        id: "ms-empty-joined",
        taskThreadId: "",
        sourceInputId: "inp-2",
        sourceRunId: "rrun-2",
        taskRunIds: [],
        createdAt: new Date(t1).toISOString(),
      }),
      makeStep({
        id: "ms-empty-main",
        taskThreadId: "",
        sourceInputId: "",
        sourceRunId: "",
        taskRunIds: ["trun-1"],
        createdAt: new Date(t0).toISOString(),
        replyExcerpt: "Completed",
      }),
    ];
    const runLinks = [
      {
        relation: "dispatch",
        routerRunId: "rrun-1",
        taskThreadId: "",
        taskRunId: "trun-1",
        originRunId: "rrun-1",
        originInputId: "inp-1",
        originMessageId: "msg-1",
        createdAt: new Date(t0).toISOString(),
      },
      {
        relation: "report",
        routerRunId: "rrun-rep-1",
        taskThreadId: "",
        taskRunId: "trun-1",
        originRunId: "rrun-1",
        originInputId: "inp-1",
        originMessageId: "msg-1",
        createdAt: new Date(t0).toISOString(),
      },
      {
        relation: "report",
        routerRunId: "rrun-rep-2",
        taskThreadId: "",
        taskRunId: "trun-1",
        originRunId: "rrun-2",
        originInputId: "inp-2",
        originMessageId: "msg-2",
        createdAt: new Date(t1).toISOString(),
      },
    ] as unknown as RouterRunTaskLink[];

    const slice = {
      matterId: "matter-empty-id",
      segments: [
        {
          messages: [
            ownerMessage("msg-1", "rrun-1", "inp-1", "First prompt", t0),
            ownerMessage("msg-2", "rrun-2", "inp-2", "Joined prompt", t1),
          ],
          context: { handoffs: [], runLinks, replies: [], inputMattersByInputId: {} },
        },
      ],
    } as unknown as MatterConversationReply;

    const origins = resolveMilestoneOrigins(milestones, slice);
    const mainOrigin = origins.get("ms-empty-main");
    assert.ok(mainOrigin && mainOrigin.kind === "owner_prompt");
    assert.deepEqual(
      mainOrigin.prompts.map((p) => p.text),
      ["Joined prompt", "First prompt"],
    );
  });

  it("resolves joined-run absorption to the earliest matching step and deduplicates ranHere", () => {
    const t0 = Date.parse("2027-01-01T10:00:00.000Z");
    const t1 = t0 + 60_000;
    const t2 = t0 + 120_000;
    const t3 = t0 + 180_000;

    // Newest first: ms-latest is the newest step; ms-mid and ms-earliest both carry trun-shared;
    // ms-joined (empty marker, not latest) should fold into ms-earliest (the last matching step).
    const milestones = [
      makeStep({
        id: "ms-latest",
        taskThreadId: "task-a",
        sourceInputId: "inp-3",
        sourceRunId: "rrun-3",
        taskRunIds: ["trun-3"],
        createdAt: new Date(t3).toISOString(),
        replyExcerpt: "Latest step",
      }),
      makeStep({
        id: "ms-joined",
        taskThreadId: "task-a",
        sourceInputId: "inp-answer",
        sourceRunId: "rrun-joined",
        taskRunIds: [],
        createdAt: new Date(t2).toISOString(),
      }),
      makeStep({
        id: "ms-mid",
        taskThreadId: "task-a",
        sourceInputId: "inp-2",
        sourceRunId: "rrun-2",
        taskRunIds: ["trun-shared"],
        createdAt: new Date(t1).toISOString(),
        replyExcerpt: "Follow-up step",
      }),
      makeStep({
        id: "ms-earliest",
        taskThreadId: "task-a",
        sourceInputId: "inp-1",
        sourceRunId: "rrun-1",
        taskRunIds: ["trun-shared"],
        createdAt: new Date(t0).toISOString(),
        replyExcerpt: "Initial step",
      }),
    ];

    const runLinks = [
      {
        relation: "dispatch",
        routerRunId: "rrun-1",
        taskThreadId: "task-a",
        taskRunId: "trun-shared",
        originRunId: "rrun-1",
        originInputId: "inp-1",
        originMessageId: "msg-1",
        createdAt: new Date(t0).toISOString(),
      },
      {
        relation: "dispatch",
        routerRunId: "rrun-2",
        taskThreadId: "task-a",
        taskRunId: "trun-shared",
        originRunId: "rrun-2",
        originInputId: "inp-2",
        originMessageId: "msg-2",
        createdAt: new Date(t1).toISOString(),
      },
      {
        relation: "report",
        routerRunId: "rrun-rep-joined",
        taskThreadId: "task-a",
        taskRunId: "trun-shared",
        originRunId: "rrun-joined",
        originInputId: "inp-answer",
        originMessageId: "",
        createdAt: new Date(t2).toISOString(),
      },
      {
        relation: "dispatch",
        routerRunId: "rrun-3",
        taskThreadId: "task-a",
        taskRunId: "trun-3",
        originRunId: "rrun-3",
        originInputId: "inp-3",
        originMessageId: "msg-3",
        createdAt: new Date(t3).toISOString(),
      },
    ] as unknown as RouterRunTaskLink[];

    const slice = {
      matterId: "matter-1",
      segments: [
        {
          messages: [
            ownerMessage("msg-1", "rrun-1", "inp-1", "Start the build", t0),
            ownerMessage("msg-2", "rrun-2", "inp-2", "Check warnings", t1),
            ownerMessage("msg-3", "rrun-3", "inp-3", "Publish report", t3),
          ],
          context: {
            handoffs: [],
            runLinks,
            replies: [
              {
                id: "reply-q1",
                question: {
                  decisionState: "replied",
                  responseInputId: "inp-answer",
                  answerText: "Use release mode",
                  resolvedAt: new Date(t2).toISOString(),
                },
              },
            ],
            inputMattersByInputId: {},
          },
        },
      ],
    } as unknown as MatterConversationReply;

    const origins = resolveMilestoneOrigins(milestones, slice, new Map([["task-a", { title: "Build" }]]));
    const earliestOrigin = origins.get("ms-earliest");
    assert.ok(earliestOrigin && earliestOrigin.kind === "owner_prompt");
    assert.ok(
      earliestOrigin.prompts.some((p) => p.text === "Use release mode"),
      "Joined prompt should attach to the earliest matching step",
    );

    const midOrigin = origins.get("ms-mid");
    assert.ok(midOrigin && midOrigin.kind === "owner_prompt");
    assert.equal(
      midOrigin.prompts.some((p) => p.text === "Use release mode"),
      false,
      "Follow-up step should not duplicate joined prompt owned by earliest step",
    );

    const joinedOrigin = origins.get("ms-joined");
    assert.ok(joinedOrigin && joinedOrigin.kind === "owner_prompt");
    assert.equal(joinedOrigin.absorbedBy, "ms-earliest");
  });

  it("skips moving a joined prompt to an older step when a newer matching step already ran it", () => {
    const t0 = Date.parse("2027-01-01T10:00:00.000Z");
    const t1 = t0 + 60_000;
    const t2 = t0 + 120_000;

    // Newest first: ms-joined has empty taskRunIds; two reports tie rrun-joined to trun-newer and trun-older.
    // ms-newer already ran msg-joined (via dispatch on trun-newer -> ranHere contains msg-joined).
    // ms-older is older (higher order) and did NOT run msg-joined, so without the ranHere guard
    // msg-joined would wrongly be copied onto ms-older.
    const milestones = [
      makeStep({
        id: "ms-joined",
        taskThreadId: "task-a",
        sourceInputId: "inp-joined",
        sourceRunId: "rrun-joined",
        taskRunIds: [],
        createdAt: new Date(t2).toISOString(),
      }),
      makeStep({
        id: "ms-newer",
        taskThreadId: "task-a",
        sourceInputId: "inp-newer",
        sourceRunId: "rrun-newer",
        taskRunIds: ["trun-newer"],
        createdAt: new Date(t1).toISOString(),
        replyExcerpt: "Newer step",
      }),
      makeStep({
        id: "ms-older",
        taskThreadId: "task-a",
        sourceInputId: "inp-older",
        sourceRunId: "rrun-older",
        taskRunIds: ["trun-older"],
        createdAt: new Date(t0).toISOString(),
        replyExcerpt: "Older step",
      }),
    ];

    const runLinks = [
      {
        relation: "dispatch",
        routerRunId: "rrun-older",
        taskThreadId: "task-a",
        taskRunId: "trun-older",
        originRunId: "rrun-older",
        originInputId: "inp-older",
        originMessageId: "msg-older",
        createdAt: new Date(t0).toISOString(),
      },
      {
        relation: "dispatch",
        routerRunId: "rrun-joined",
        taskThreadId: "task-a",
        taskRunId: "trun-newer",
        originRunId: "rrun-joined",
        originInputId: "inp-joined",
        originMessageId: "msg-joined",
        createdAt: new Date(t1).toISOString(),
      },
      {
        relation: "report",
        routerRunId: "rrun-rep-newer",
        taskThreadId: "task-a",
        taskRunId: "trun-newer",
        originRunId: "rrun-joined",
        originInputId: "inp-joined",
        originMessageId: "msg-joined",
        createdAt: new Date(t1).toISOString(),
      },
      {
        relation: "report",
        routerRunId: "rrun-rep-older",
        taskThreadId: "task-a",
        taskRunId: "trun-older",
        originRunId: "rrun-joined",
        originInputId: "inp-joined",
        originMessageId: "msg-joined",
        createdAt: new Date(t2).toISOString(),
      },
    ] as unknown as RouterRunTaskLink[];

    const slice = {
      matterId: "matter-ran-here",
      segments: [
        {
          messages: [
            ownerMessage("msg-older", "rrun-older", "inp-older", "Older prompt", t0),
            ownerMessage("msg-newer", "rrun-newer", "inp-newer", "Newer prompt", t1),
            ownerMessage("msg-joined", "rrun-joined", "inp-joined", "Joined prompt", t2),
          ],
          context: { handoffs: [], runLinks, replies: [], inputMattersByInputId: {} },
        },
      ],
    } as unknown as MatterConversationReply;

    const origins = resolveMilestoneOrigins(milestones, slice);
    const newerOrigin = origins.get("ms-newer");
    const olderOrigin = origins.get("ms-older");
    assert.ok(newerOrigin && newerOrigin.kind === "owner_prompt");
    assert.ok(
      newerOrigin.prompts.some((p) => p.text === "Joined prompt"),
      "Newer step that already ran the joined prompt must keep it",
    );
    assert.ok(olderOrigin && olderOrigin.kind === "owner_prompt");
    assert.deepEqual(
      olderOrigin.prompts.map((p) => p.text),
      ["Older prompt"],
      "Older candidate step must not receive a duplicate copy of a prompt already in ranHere",
    );
  });

  it("blocks fallback owner inference when a non-dispatch link already exists for the router run", () => {
    const t0 = Date.parse("2027-01-01T10:00:00.000Z");
    const milestones = [
      makeStep({
        id: "ms-1",
        taskThreadId: "task-b",
        sourceInputId: "",
        sourceRunId: "rrun-mixed",
        taskRunIds: ["trun-b1"],
        createdAt: new Date(t0).toISOString(),
        replyExcerpt: "Done",
      }),
    ];
    const runLinks = [
      {
        relation: "dispatch",
        routerRunId: "rrun-mixed",
        taskThreadId: "task-b",
        taskRunId: "trun-b1",
        createdAt: new Date(t0).toISOString(),
      },
      {
        relation: "report",
        routerRunId: "rrun-mixed",
        taskThreadId: "task-other",
        taskRunId: "trun-other",
        createdAt: new Date(t0).toISOString(),
      },
    ] as unknown as RouterRunTaskLink[];

    const slice = {
      matterId: "matter-1",
      segments: [
        {
          messages: [ownerMessage("msg-mixed", "rrun-mixed", "inp-mixed", "Unrelated note", t0)],
          context: { handoffs: [], runLinks, replies: [], inputMattersByInputId: {} },
        },
      ],
    } as unknown as MatterConversationReply;

    const origins = resolveMilestoneOrigins(
      milestones,
      slice,
      new Map([["task-other", { title: "Other task" }]]),
    );
    assert.equal(origins.get("ms-1")?.kind, "after_task");
  });

  it("scales linearly on a 400-step single-task timeline without quadratic link scans", () => {
    const baseMs = Date.parse("2027-01-01T10:00:00.000Z");
    const stepCount = 400;
    const milestones = [];
    const messages = [];
    const runLinks = [];
    let taskRunIdReads = 0;

    for (let i = 0; i < stepCount; i += 1) {
      const tsMs = baseMs + i * 60_000;
      const createdAt = new Date(tsMs).toISOString();
      const routerRunId = `rrun-${i}`;
      const taskRunId = `trun-${i}`;
      const msgId = `msg-${i}`;
      const inputId = `inp-${i}`;
      const isJoined = i % 8 === 7;

      messages.push(ownerMessage(msgId, routerRunId, inputId, `Single-task prompt ${i}`, tsMs));

      const dispatchRaw: Record<string, unknown> = {
        relation: "dispatch",
        routerRunId,
        taskThreadId: "task-single",
        originRunId: routerRunId,
        originInputId: inputId,
        originMessageId: msgId,
        createdAt,
      };
      const dispatchTaskRunId = isJoined ? "" : taskRunId;
      Object.defineProperty(dispatchRaw, "taskRunId", {
        enumerable: true,
        get() {
          taskRunIdReads += 1;
          return dispatchTaskRunId;
        },
      });
      runLinks.push(dispatchRaw);

      const targetRunId = isJoined ? `trun-${i - 1}` : taskRunId;
      runLinks.push({
        relation: "report",
        routerRunId: `rrun-rep-${i}`,
        taskThreadId: "task-single",
        taskRunId: targetRunId,
        originRunId: routerRunId,
        originInputId: inputId,
        originMessageId: msgId,
        createdAt,
      });

      milestones.push(
        makeStep({
          id: `ms-${i}`,
          taskThreadId: "task-single",
          sourceInputId: inputId,
          sourceRunId: routerRunId,
          taskRunIds: isJoined ? [] : [taskRunId],
          createdAt,
          replyExcerpt: isJoined ? "" : `Done ${i}`,
        }),
      );
    }

    milestones.reverse();
    const slice = {
      matterId: "matter-single-long",
      segments: [
        {
          messages,
          context: {
            handoffs: [],
            runLinks: runLinks as unknown as RouterRunTaskLink[],
            replies: [],
            inputMattersByInputId: {},
          },
        },
      ],
    } as unknown as MatterConversationReply;

    const origins = resolveMilestoneOrigins(milestones, slice, new Map([["task-single", { title: "Long task" }]]));
    assert.equal(origins.size, stepCount);
    // Linear indexing reads taskRunId O(N) times (~2k) rather than quadratic O(N^2) (~320k).
    assert.ok(
      taskRunIdReads < 10_000,
      `Expected linear taskRunId reads (< 10000) for 400 steps, got ${taskRunIdReads}`,
    );

    // Spot-check that joined step ms-7 folded into ms-6 while keeping ms-6's original prompt.
    const ms7 = origins.get("ms-7");
    const ms6 = origins.get("ms-6");
    assert.ok(ms7 && ms7.kind === "owner_prompt" && ms7.absorbedBy === "ms-6");
    assert.ok(ms6 && ms6.kind === "owner_prompt");
    assert.deepEqual(
      ms6.prompts.map((p) => p.text),
      ["Single-task prompt 7", "Single-task prompt 6"],
    );
  });
});
