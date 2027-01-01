import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Thread } from "../../agent/contract.ts";
import {
  buildWaitingTasksSignature,
  computeHomeTasksTabSummary,
  shouldShowLiveOverview,
  createEmptyStableHomeTaskEntriesCache,
  isTemporaryRightPaneOpen,
  projectStableHomeTaskEntries,
  resolveEffectiveTaskDrawerThreadId,
  resolveTaskListDisplaySnapshot,
  reuseArrayIfShallowEqual,
  type HomeTaskEntryLike,
} from "./homeTasksProjection.ts";

function makeThread(
  id: string,
  section: "working" | "needs_me" | "done" = "working",
  runId = "t1",
): Thread {
  return {
    id,
    status: "open",
    progress: {
      section,
      state: section === "working" ? "running" : section === "needs_me" ? "waiting" : "finished",
      runId,
      lastActivityAt: "2026-01-01T10:00:00.000Z",
    },
  } as Thread;
}

function buildTestEntry(
  thread: Thread,
  peekReadSet: ReadonlySet<string>,
): HomeTaskEntryLike {
  const status =
    thread.progress?.section === "done"
      ? "done"
      : thread.progress?.state === "waiting"
        ? "waiting"
        : "running";
  const isCompleted = status === "done";
  const unreadDone = isCompleted;
  return {
    thread,
    status,
    isCompleted,
    unreadDone,
    peekRead: unreadDone && peekReadSet.has(thread.id),
    lastActivityAt: thread.progress?.lastActivityAt ?? "",
    archived: thread.status === "closed",
    pinned: thread.pinned === true,
  };
}

describe("homeTasksProjection", () => {

  it("resolveTaskListDisplaySnapshot defers routine updates but bypasses deferral on waiting changes", () => {
    const running = buildTestEntry(makeThread("r1", "working"), new Set());
    const waiting1 = buildTestEntry(makeThread("w1", "needs_me", "t1"), new Set());
    const waiting2 = buildTestEntry(makeThread("w1", "needs_me", "t2"), new Set());

    const deferred = {
      label: "deferred",
      waitingSignature: buildWaitingTasksSignature([running]),
    };
    const liveRoutine = {
      label: "live-routine",
      waitingSignature: buildWaitingTasksSignature([running]),
    };
    assert.equal(resolveTaskListDisplaySnapshot(liveRoutine, deferred), deferred);

    const liveWaiting = {
      label: "live-waiting",
      waitingSignature: buildWaitingTasksSignature([waiting1, running]),
    };
    assert.equal(resolveTaskListDisplaySnapshot(liveWaiting, deferred), liveWaiting);

    const liveWaitingNextRun = {
      label: "live-waiting-next-run",
      waitingSignature: buildWaitingTasksSignature([waiting2, running]),
    };
    assert.equal(resolveTaskListDisplaySnapshot(liveWaitingNextRun, liveWaiting), liveWaitingNextRun);
  });

  it("bypasses deferral when a pending waiting question arrives or updates within the same run", () => {
    const waiting = buildTestEntry(
      makeThread("w1", "needs_me", "t1"),
      new Set(),
    );

    // 1. Task enters waiting before its handoff question payload arrives.
    const beforeQuestion = {
      label: "before-question",
      waitingSignature: buildWaitingTasksSignature([waiting], []),
    };

    // 2. Question arrives for the exact same threadId + runId.
    const withQuestion1 = {
      label: "question-1",
      waitingSignature: buildWaitingTasksSignature([waiting], [
        {
          taskThreadId: "w1",
          updatedAt: "2026-01-01T10:00:01.000Z",
          question: {
            id: "q1",
            interactionId: "i1",
            prompt: "Should I deploy to staging?",
            pending: true,
          },
        },
      ]),
    };
    assert.notEqual(withQuestion1.waitingSignature, beforeQuestion.waitingSignature);
    assert.equal(resolveTaskListDisplaySnapshot(withQuestion1, beforeQuestion), withQuestion1);

    // 3. Same run receives an updated question prompt (newer handoff wins).
    const withQuestion2 = {
      label: "question-2",
      waitingSignature: buildWaitingTasksSignature([waiting], [
        {
          taskThreadId: "w1",
          updatedAt: "2026-01-01T10:00:01.000Z",
          question: {
            id: "q1",
            interactionId: "i1",
            prompt: "Should I deploy to staging?",
            pending: true,
          },
        },
        {
          taskThreadId: "w1",
          updatedAt: "2026-01-01T10:00:05.000Z",
          question: {
            id: "q2",
            interactionId: "i2",
            prompt: "Confirm production rollout?",
            pending: true,
          },
        },
      ]),
    };
    assert.notEqual(withQuestion2.waitingSignature, withQuestion1.waitingSignature);
    assert.equal(resolveTaskListDisplaySnapshot(withQuestion2, withQuestion1), withQuestion2);

    // 4. Non-pending questions do not pollute signature; routine updates stay deferred when unchanged.
    const settledQuestion = {
      label: "settled-question",
      waitingSignature: buildWaitingTasksSignature([waiting], [
        {
          taskThreadId: "w1",
          updatedAt: "2026-01-01T10:00:06.000Z",
          question: {
            id: "q2",
            interactionId: "i2",
            prompt: "Confirm production rollout?",
            pending: false,
          },
        },
      ]),
    };
    assert.equal(settledQuestion.waitingSignature, beforeQuestion.waitingSignature);
    assert.equal(resolveTaskListDisplaySnapshot(settledQuestion, withQuestion2), settledQuestion);
  });

  it("computeHomeTasksTabSummary separates waiting from unread finished tasks and never maps needs_me onto waitingCount", () => {
    // Before thread entries load, workingCount may populate runningCount,
    // while waitingCount must stay 0 rather than conflating counts.needs_me (waiting + finished).
    assert.deepEqual(
      computeHomeTasksTabSummary({
        entries: [],
        hasThreadData: false,
        workingCount: 3,
        unreadDoneCount: 0,
      }),
      { runningCount: 3, waitingCount: 0, waitingThreadId: null, unreadDoneCount: 0 },
    );

    // Once thread data is available, only true waiting entries count toward waitingCount,
    // finished entries never inflate waitingCount, and archived entries are excluded.
    const running = buildTestEntry(makeThread("r1", "working"), new Set());
    const waiting = buildTestEntry(makeThread("w1", "needs_me"), new Set());
    const finished = buildTestEntry(makeThread("d1", "done"), new Set());
    const archived = buildTestEntry(
      { ...makeThread("a1", "working"), status: "closed" } as Thread,
      new Set(),
    );
    assert.deepEqual(
      computeHomeTasksTabSummary({
        entries: [running, waiting, finished, archived],
        hasThreadData: true,
        workingCount: 99,
        unreadDoneCount: 2,
      }),
      { runningCount: 1, waitingCount: 1, waitingThreadId: "w1", unreadDoneCount: 2 },
    );
  });

  it("counts only active waiting tasks and tracks the newest target even when the count stays the same", () => {
    const waiting = (id: string) => buildTestEntry(
      makeThread(id, "needs_me"), new Set(),
    );
    const summary = (...entries: HomeTaskEntryLike[]) => computeHomeTasksTabSummary({
      entries,
      hasThreadData: true,
      unreadDoneCount: 0,
    });
    const older = waiting("older");
    const newer = waiting("newer");
    const archived = { ...waiting("archived"), archived: true };
    const initial = summary(archived, newer, older);
    assert.equal(initial.waitingCount, 2);
    assert.equal(initial.waitingThreadId, "newer");
    const changed = summary(waiting("latest"), older);
    assert.equal(changed.waitingCount, 2);
    assert.equal(changed.waitingThreadId, "latest");
    assert.equal(summary(archived).waitingThreadId, null);
  });

});

