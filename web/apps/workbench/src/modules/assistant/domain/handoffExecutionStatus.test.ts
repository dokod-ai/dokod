import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  resolveThreadExecutionStatus,
  type ThreadExecutionStatusInput,
} from "../../agent/domain/taskExecutionStatus.ts";
import {
  handoffOnlyExecutionStatus,
  isWorkingSinceQuestions,
  resolveHandoffExecutionStatus,
  type HandoffExecutionStatusInput,
} from "./handoffExecutionStatus.ts";

function makeHandoff(
  overrides: Partial<HandoffExecutionStatusInput> = {},
): HandoffExecutionStatusInput {
  return {
    agentComputerId: "computer-1",
    phase: "completed",
    updatedAt: "2026-12-12T10:00:00Z",
    taskThreadStatus: "open",
    question: null,
    lastRun: {
      runId: "run-1",
      status: "completed",
    },
    ...overrides,
  };
}

function makeTaskThread(
  overrides: Partial<ThreadExecutionStatusInput> = {},
): ThreadExecutionStatusInput {
  return {
    agentComputerId: "computer-1",
    status: "open",
    currentRunState: "completed",
    progress: {
      section: "done",
      state: "finished",
      runId: "run-1",
      lastActivityAt: "2026-12-12T10:00:00Z",
    },
    ...overrides,
  };
}

describe("handoffOnlyExecutionStatus", () => {
  it("shows a Task that still waits for its dependencies as running, not completed", () => {
    assert.equal(
      handoffOnlyExecutionStatus(makeHandoff({ phase: "waiting_dependencies" })),
      "running",
    );
  });

  it("maps closed taskThreadStatus to closed even when phase is completed or failed", () => {
    assert.equal(
      handoffOnlyExecutionStatus(makeHandoff({ taskThreadStatus: "closed", phase: "completed" })),
      "closed",
    );
    assert.equal(
      handoffOnlyExecutionStatus(makeHandoff({ taskThreadStatus: "closed", phase: "failed" })),
      "closed",
    );
    assert.equal(
      handoffOnlyExecutionStatus(makeHandoff({ taskThreadStatus: "deleted", phase: "completed" })),
      undefined,
    );
  });
});

describe("resolveHandoffExecutionStatus", () => {
  const nowMs = Date.parse("2026-12-12T10:05:00Z");

  it("reflects optimistic close immediately even before handoff refreshes", () => {
    const handoff = makeHandoff({ taskThreadStatus: "open", phase: "completed" });
    const worker = makeTaskThread({ status: "closed", currentRunState: "completed" });
    assert.equal(
      resolveHandoffExecutionStatus(
        handoff,
        worker,
        null,
        resolveThreadExecutionStatus,
        false,
        nowMs,
      ),
      "closed",
    );
  });

  it("retains closed state after page refresh when archived task thread is not in active directory", () => {
    const handoff = makeHandoff({ taskThreadStatus: "closed", phase: "completed" });
    assert.equal(
      resolveHandoffExecutionStatus(
        handoff,
        undefined,
        null,
        resolveThreadExecutionStatus,
        true,
        nowMs,
      ),
      "closed",
    );
  });

  it("restores completed or failed status immediately on reopen even if handoff snapshot is still closed", () => {
    const closedCompletedHandoff = makeHandoff({
      taskThreadStatus: "closed",
      phase: "completed",
    });
    const reopenedCompleted = makeTaskThread({
      status: "open",
      currentRunState: "completed",
    });
    assert.equal(
      resolveHandoffExecutionStatus(
        closedCompletedHandoff,
        reopenedCompleted,
        null,
        resolveThreadExecutionStatus,
        false,
        nowMs,
      ),
      "completed",
    );

    const closedFailedHandoff = makeHandoff({
      taskThreadStatus: "closed",
      phase: "failed",
      lastRun: { runId: "run-1", status: "failed" },
    });
    const reopenedBareThread = makeTaskThread({
      status: "open",
      currentRunState: undefined,
      progress: undefined,
    });
    assert.equal(
      resolveHandoffExecutionStatus(
        closedFailedHandoff,
        reopenedBareThread,
        null,
        resolveThreadExecutionStatus,
        false,
        nowMs,
      ),
      "failed",
    );
  });

  it("switches a previously closed task back to running on a brand-new follow-up dispatch", () => {
    const freshDispatch = makeHandoff({
      taskThreadStatus: "open",
      phase: "submitted",
      updatedAt: "2026-12-12T10:04:55Z",
      lastRun: { runId: "run-2", status: "running" },
    });
    const staleClosedWorker = makeTaskThread({
      status: "closed",
      progress: {
        section: "done",
        state: "finished",
        runId: "run-1",
        lastActivityAt: "2026-12-12T10:00:00Z",
      },
    });
    assert.equal(
      resolveHandoffExecutionStatus(
        freshDispatch,
        staleClosedWorker,
        null,
        resolveThreadExecutionStatus,
        false,
        nowMs,
      ),
      "running",
    );
  });

  it("preserves closed status when computer is no longer in knownComputerIds", () => {
    const knownComputers = new Set(["computer-other"]);
    assert.equal(
      resolveHandoffExecutionStatus(
        makeHandoff({ agentComputerId: "computer-1", taskThreadStatus: "closed" }),
        undefined,
        knownComputers,
        resolveThreadExecutionStatus,
        false,
        nowMs,
      ),
      "closed",
    );
    assert.equal(
      resolveHandoffExecutionStatus(
        makeHandoff({ agentComputerId: "computer-1", taskThreadStatus: "open" }),
        undefined,
        knownComputers,
        resolveThreadExecutionStatus,
        false,
        nowMs,
      ),
      "completed",
    );
  });

  it("prefers live taskThread lifecycle over stale handoff snapshot when computer was deleted", () => {
    const knownComputers = new Set(["computer-other"]);
    assert.equal(
      resolveHandoffExecutionStatus(
        makeHandoff({ agentComputerId: "computer-1", taskThreadStatus: "open" }),
        makeTaskThread({ agentComputerId: "computer-1", status: "closed" }),
        knownComputers,
        resolveThreadExecutionStatus,
        false,
        nowMs,
      ),
      "closed",
    );
    assert.equal(
      resolveHandoffExecutionStatus(
        makeHandoff({ agentComputerId: "computer-1", taskThreadStatus: "closed" }),
        makeTaskThread({ agentComputerId: "computer-1", status: "open" }),
        knownComputers,
        resolveThreadExecutionStatus,
        false,
        nowMs,
      ),
      "completed",
    );
    assert.equal(
      resolveHandoffExecutionStatus(
        makeHandoff({ agentComputerId: "computer-1", taskThreadStatus: "open" }),
        makeTaskThread({ agentComputerId: "computer-1", status: "deleted" }),
        knownComputers,
        resolveThreadExecutionStatus,
        false,
        nowMs,
      ),
      undefined,
    );
  });
});

describe("isWorkingSinceQuestions", () => {
  const working = (lastActivityAt: string, state = "working") =>
    ({ section: "working" as const, state, runId: "run-2", lastActivityAt });

  it("is certain only when the Task went back to work after every question", () => {
    const progress = working("2026-12-12T10:05:00Z");
    assert.equal(isWorkingSinceQuestions(progress, ["2026-12-12T10:00:00.123456Z"]), true);
    assert.equal(isWorkingSinceQuestions(progress, ["2026-12-12T10:05:00Z"]), false);
    assert.equal(isWorkingSinceQuestions(progress, ["2026-12-12T10:00:00Z", "2026-12-12T10:06:00Z"]), false);
    assert.equal(isWorkingSinceQuestions(progress, [""]), false);
  });

  it("never overrides a Task that waits, finished or is unknown", () => {
    const asked = ["2026-12-12T10:00:00Z"];
    assert.equal(isWorkingSinceQuestions(working("2026-12-12T10:05:00Z", "waiting"), asked), false);
    assert.equal(isWorkingSinceQuestions(working("2026-12-12T10:05:00Z", "finished"), asked), false);
    assert.equal(isWorkingSinceQuestions(working(""), asked), false);
    assert.equal(isWorkingSinceQuestions(undefined, asked), false);
  });
});
