import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');}";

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

const { ActiveTaskOrderTracker } = await import("../../agent/contract.ts");
const {
  countUnlistedActiveTasks,
  countUnlistedTasks,
  resolveHomeTaskSectionDisplayCount,
  selectHomeActiveTaskEntries,
  selectHomeCompletedTaskEntries,
  stabilizeVisibleActiveTaskEntries,
} = await import("./homeTasksOrder.ts");

function makeEntry(
  id: string,
  options: {
    status: "running" | "waiting" | "stopping" | "done" | "failed";
    lastActivityAt: string;
    createdAt?: string;
    runCreatedAt?: string;
    runId?: string;
    pinned?: boolean;
    archived?: boolean;
    /** The Run ended, and the Server keeps the task working until its Router speaks. */
    awaitingRouter?: boolean;
  },
) {
  const isCompleted = options.status === "done" || options.status === "failed";
  const runId = options.runId ?? `run-${id}`;
  return {
    thread: {
      id,
      title: `Task ${id}`,
      status: options.archived ? "closed" : "open",
      currentRunState:
        options.status === "stopping"
          ? "cancel_requested"
          : options.status === "running" && !options.awaitingRouter
            ? "running"
            : options.status === "failed"
              ? "failed"
              : "completed",
      agentKey: "codex",
      agentComputerId: "computer-1",
      createdAt: options.createdAt ?? options.lastActivityAt,
      updatedAt: options.lastActivityAt,
      pinned: options.pinned ?? false,
      progress: {
        section:
          options.status === "running" || options.status === "stopping"
            ? "working"
            : options.status === "waiting"
              ? "needs_me"
              : "done",
        state:
          options.status === "running" || options.status === "stopping"
            ? "working"
            : options.status === "waiting"
              ? "waiting"
              : "finished",
        runId,
        lastActivityAt: options.lastActivityAt,
      },
      ...(options.runCreatedAt
        ? {
            preview: {
              userRunCount: 1,
              currentRun: {
                runId,
                input: {
                  runId,
                  inputId: `in-${id}`,
                  excerpt: "prompt",
                  createdAt: options.runCreatedAt,
                },
              },
            },
          }
        : {}),
    } as never,
    status: options.status,
    isCompleted,
    archived: options.archived ?? false,
    pinned: options.pinned ?? false,
  };
}

describe("homeTasksOrder", () => {
  it("keeps pinned completed tasks in natural chronological descending order instead of forcing them to the top", () => {
    const entries = [
      makeEntry("older-pinned", {
        status: "done",
        lastActivityAt: "2026-12-12T08:00:00Z",
        pinned: true,
      }),
      makeEntry("newest-unpinned", {
        status: "done",
        lastActivityAt: "2026-12-12T10:00:00Z",
        pinned: false,
      }),
      makeEntry("middle-pinned", {
        status: "failed",
        lastActivityAt: "2026-12-12T09:00:00Z",
        pinned: true,
      }),
      makeEntry("archived-done", {
        status: "done",
        lastActivityAt: "2026-12-12T11:00:00Z",
        pinned: false,
        archived: true,
      }),
    ];

    const completed = selectHomeCompletedTaskEntries(entries);
    assert.deepEqual(
      completed.map((entry) => entry.thread.id),
      ["newest-unpinned", "middle-pinned", "older-pinned"],
    );
  });

  it("returns empty active list when there are no active tasks so the In Progress section can collapse", () => {
    const entries = [
      makeEntry("done-1", { status: "done", lastActivityAt: "2026-12-12T10:00:00Z", pinned: true }),
    ];
    assert.deepEqual(selectHomeActiveTaskEntries(entries), []);
  });

  it("keeps ongoing sub-states (running, waiting, stopping) in a single stable order without swapping on status changes", () => {
    const tracker = new ActiveTaskOrderTracker();
    const initial = [
      makeEntry("running-pinned", {
        status: "running",
        createdAt: "2026-12-12T11:00:00Z",
        runCreatedAt: "2026-12-12T11:00:00Z",
        lastActivityAt: "2026-12-12T11:00:00Z",
        pinned: true,
      }),
      makeEntry("older-task", {
        status: "running",
        createdAt: "2026-12-12T09:00:00Z",
        runCreatedAt: "2026-12-12T09:00:00Z",
        lastActivityAt: "2026-12-12T09:00:00Z",
        pinned: false,
      }),
      makeEntry("middle-task", {
        status: "running",
        createdAt: "2026-12-12T10:00:00Z",
        runCreatedAt: "2026-12-12T10:00:00Z",
        lastActivityAt: "2026-12-12T10:00:00Z",
        pinned: false,
      }),
    ];
    tracker.observeBatch(
      initial.map((entry) => entry.thread),
      { isInitialLoad: true },
    );
    tracker.markSeeded();

    assert.deepEqual(
      selectHomeActiveTaskEntries(initial, { anchors: tracker.snapshot() }).map((e) => e.thread.id),
      ["running-pinned", "middle-task", "older-task"],
    );

    // older-task switches to waiting and gets a newer lastActivityAt; middle-task switches to stopping.
    // Neither may swap above running-pinned or each other.
    const transitioned = [
      initial[0]!,
      makeEntry("older-task", {
        status: "waiting",
        createdAt: "2026-12-12T09:00:00Z",
        runCreatedAt: "2026-12-12T09:00:00Z",
        lastActivityAt: "2026-12-12T12:00:00Z",
      }),
      makeEntry("middle-task", {
        status: "stopping",
        createdAt: "2026-12-12T10:00:00Z",
        runCreatedAt: "2026-12-12T10:00:00Z",
        lastActivityAt: "2026-12-12T11:30:00Z",
      }),
    ];
    for (const entry of transitioned) tracker.observe(entry.thread);

    assert.deepEqual(
      selectHomeActiveTaskEntries(transitioned, { anchors: tracker.snapshot() }).map(
        (e) => e.thread.id,
      ),
      ["running-pinned", "middle-task", "older-task"],
    );
  });

  it("never swaps two ongoing tasks on alternating activity updates, and inserts new or re-run tasks at the top", () => {
    const tracker = new ActiveTaskOrderTracker();
    const taskA = makeEntry("task-a", {
      status: "running",
      runId: "r-a1",
      runCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:00:10Z",
    });
    const taskB = makeEntry("task-b", {
      status: "running",
      runId: "r-b1",
      runCreatedAt: "2026-12-14T10:01:00Z",
      lastActivityAt: "2026-12-14T10:01:10Z",
    });
    tracker.observeBatch([taskA.thread, taskB.thread], { isInitialLoad: true });
    tracker.markSeeded();
    assert.deepEqual(
      selectHomeActiveTaskEntries([taskA, taskB], { anchors: tracker.snapshot() }).map(
        (e) => e.thread.id,
      ),
      ["task-b", "task-a"],
    );

    // Alternating activity updates on task-a and task-b never swap them.
    const taskAHot = makeEntry("task-a", {
      status: "running",
      runId: "r-a1",
      runCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:05:00Z",
    });
    tracker.observe(taskAHot.thread);
    assert.deepEqual(
      selectHomeActiveTaskEntries([taskAHot, taskB], { anchors: tracker.snapshot() }).map(
        (e) => e.thread.id,
      ),
      ["task-b", "task-a"],
    );

    // Brand-new task-c enters -> inserted at the top.
    const taskC = makeEntry("task-c", {
      status: "running",
      runId: "r-c1",
      runCreatedAt: "2026-12-14T10:06:00Z",
      lastActivityAt: "2026-12-14T10:06:00Z",
    });
    tracker.observe(taskC.thread);
    assert.deepEqual(
      selectHomeActiveTaskEntries([taskAHot, taskB, taskC], { anchors: tracker.snapshot() }).map(
        (e) => e.thread.id,
      ),
      ["task-c", "task-b", "task-a"],
    );

    // task-a finishes, leaves active list, then is re-run -> re-enters at the top.
    const taskADone = makeEntry("task-a", {
      status: "done",
      runId: "r-a1",
      lastActivityAt: "2026-12-14T10:07:00Z",
    });
    tracker.observe(taskADone.thread);
    assert.deepEqual(
      selectHomeActiveTaskEntries([taskADone, taskB, taskC], { anchors: tracker.snapshot() }).map(
        (e) => e.thread.id,
      ),
      ["task-c", "task-b"],
    );

    const taskARerun = makeEntry("task-a", {
      status: "running",
      runId: "r-a2",
      createdAt: "2026-12-14T10:00:00Z",
      runCreatedAt: "2026-12-14T10:08:00Z",
      lastActivityAt: "2026-12-14T10:08:00Z",
    });
    tracker.observe(taskARerun.thread);
    assert.deepEqual(
      selectHomeActiveTaskEntries([taskARerun, taskB, taskC], { anchors: tracker.snapshot() }).map(
        (e) => e.thread.id,
      ),
      ["task-a", "task-c", "task-b"],
    );
  });

  it("retains locked position while a finished task awaits its Router in In Progress, then re-inserts at top if re-run after leaving", () => {
    const tracker = new ActiveTaskOrderTracker();
    let visibleIds: string[] = [];

    const renderActive = (entries: ReturnType<typeof makeEntry>[]) => {
      const anchors = tracker.snapshot();
      const sorted = selectHomeActiveTaskEntries(entries, { anchors });
      const stabilized = stabilizeVisibleActiveTaskEntries(visibleIds, sorted);
      visibleIds = stabilized.map((entry) => entry.thread.id);
      return visibleIds;
    };

    const taskA = makeEntry("task-a", {
      status: "running",
      runId: "r-a1",
      runCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:00:00Z",
    });
    const taskB = makeEntry("task-b", {
      status: "running",
      runId: "r-b1",
      runCreatedAt: "2026-12-14T10:02:00Z",
      lastActivityAt: "2026-12-14T10:02:00Z",
    });
    tracker.observeBatch([taskA.thread, taskB.thread], { isInitialLoad: true });
    tracker.markSeeded();

    assert.deepEqual(renderActive([taskA, taskB]), ["task-b", "task-a"]);

    // task-b's Run ends, and the Server keeps it in progress until its Router speaks.
    const taskBHeld = makeEntry("task-b", {
      status: "running",
      runId: "r-b1",
      createdAt: "2026-12-14T09:00:00Z",
      lastActivityAt: "2026-12-14T10:03:00Z",
      awaitingRouter: true,
    });
    tracker.observe(taskBHeld.thread);
    assert.ok(tracker.get("task-b"));

    assert.deepEqual(renderActive([taskA, taskBHeld]), ["task-b", "task-a"]);
    assert.equal(tracker.get("task-b")?.anchorTime, "2026-12-14T10:02:00Z");

    // A new task-c starts while task-b still waits -> inserts cleanly above both.
    const taskC = makeEntry("task-c", {
      status: "running",
      runId: "r-c1",
      runCreatedAt: "2026-12-14T10:04:00Z",
      lastActivityAt: "2026-12-14T10:04:00Z",
    });
    tracker.observe(taskC.thread);
    assert.deepEqual(renderActive([taskA, taskBHeld, taskC]), ["task-c", "task-b", "task-a"]);

    // The Router speaks: task-b moves to Recently Completed -> evicted from visibleIds.
    const taskBCompleted = makeEntry("task-b", {
      status: "done",
      runId: "r-b1",
      lastActivityAt: "2026-12-14T10:04:30Z",
    });
    tracker.observe(taskBCompleted.thread);
    assert.deepEqual(renderActive([taskA, taskBCompleted, taskC]), ["task-c", "task-a"]);

    // Re-running task-b after it left In Progress inserts it at the very top.
    const taskBRerun = makeEntry("task-b", {
      status: "running",
      runId: "r-b2",
      runCreatedAt: "2026-12-14T10:05:00Z",
      lastActivityAt: "2026-12-14T10:05:00Z",
    });
    tracker.observe(taskBRerun.thread);
    assert.deepEqual(renderActive([taskA, taskBRerun, taskC]), ["task-b", "task-c", "task-a"]);
  });

  it("keeps [A, C, B] strictly frozen when Router-awaiting B is joined by late page C and then re-dispatched with a newer runId", () => {
    let nowMs = 1_000_000;
    const tracker = new ActiveTaskOrderTracker({ now: () => nowMs });
    let visibleIds: string[] = [];

    const renderActive = (entries: ReturnType<typeof makeEntry>[]) => {
      const anchors = tracker.snapshot();
      const sorted = selectHomeActiveTaskEntries(entries, { anchors });
      const stabilized = stabilizeVisibleActiveTaskEntries(visibleIds, sorted);
      visibleIds = stabilized.map((entry) => entry.thread.id);
      return visibleIds;
    };

    // Initial working page returns A (10:02, order=2) and B (10:00, order=1).
    // Use "task-z" for B (lexicographically > "task-c") to prove order never depends on ID collision either.
    const taskA = makeEntry("task-a", {
      status: "running",
      runId: "r-a1",
      runCreatedAt: "2026-12-14T10:02:00Z",
      lastActivityAt: "2026-12-14T10:02:00Z",
    });
    const taskB = makeEntry("task-z", {
      status: "running",
      runId: "r-b1",
      runCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:00:00Z",
    });
    tracker.observeBatch([taskA.thread, taskB.thread], { isInitialLoad: true });
    assert.deepEqual(renderActive([taskA, taskB]), ["task-a", "task-z"]);

    // Step 1: B's Run ends, and the Server keeps B in progress.
    const taskBHeld = makeEntry("task-z", {
      status: "running",
      runId: "r-b1",
      lastActivityAt: "2026-12-14T10:03:00Z",
      awaitingRouter: true,
    });
    tracker.observe(taskBHeld.thread);
    assert.ok(tracker.get("task-z"));
    assert.deepEqual(renderActive([taskA, taskBHeld]), ["task-a", "task-z"]);

    // Step 2: Late needs_me initial page returns waiting task C (10:01) -> inserts between A and B: [A, C, B].
    const taskC = makeEntry("task-c", {
      status: "waiting",
      runId: "r-c1",
      runCreatedAt: "2026-12-14T10:01:00Z",
      lastActivityAt: "2026-12-14T10:01:30Z",
    });
    tracker.observeBatch([taskC.thread], { isInitialLoad: true });
    tracker.markSeeded();
    assert.deepEqual(renderActive([taskA, taskBHeld, taskC]), ["task-a", "task-c", "task-z"]);

    // Step 3: While still in In Progress, B is re-dispatched with a NEW runId (10:03:02).
    // B never left In Progress, so its new Run must not move it: [A, C, B].
    nowMs += 2_000;
    const taskBRedispatched = makeEntry("task-z", {
      status: "running",
      runId: "r-b2",
      runCreatedAt: "2026-12-14T10:03:02Z",
      lastActivityAt: "2026-12-14T10:03:02Z",
    });
    tracker.observe(taskBRedispatched.thread);
    assert.deepEqual(renderActive([taskA, taskBRedispatched, taskC]), [
      "task-a",
      "task-c",
      "task-z",
    ]);
    assert.equal(tracker.get("task-z")?.anchorTime, "2026-12-14T10:00:00Z");
    // React StrictMode duplicate render with identical inputs stays idempotent.
    assert.deepEqual(renderActive([taskA, taskBRedispatched, taskC]), [
      "task-a",
      "task-c",
      "task-z",
    ]);

    // Step 4: Repeated subsequent progress updates on B, C, A must never swap them.
    for (const [sec, status] of [
      ["05", "running"],
      ["10", "waiting"],
      ["15", "running"],
    ] as const) {
      const bNext = makeEntry("task-z", {
        status,
        runId: "r-b2",
        runCreatedAt: "2026-12-14T10:03:02Z",
        lastActivityAt: `2026-12-14T10:03:${sec}Z`,
      });
      const aNext = makeEntry("task-a", {
        status: "running",
        runId: "r-a1",
        runCreatedAt: "2026-12-14T10:02:00Z",
        lastActivityAt: `2026-12-14T10:03:${sec}Z`,
      });
      tracker.observe(bNext.thread);
      tracker.observe(aNext.thread);
      assert.deepEqual(renderActive([aNext, bNext, taskC]), ["task-a", "task-c", "task-z"]);
    }

    // Step 5: Brand-new task D enters -> inserts at the very top: [D, A, C, B].
    const taskD = makeEntry("task-d", {
      status: "running",
      runId: "r-d1",
      runCreatedAt: "2026-12-14T10:04:00Z",
      lastActivityAt: "2026-12-14T10:04:00Z",
    });
    tracker.observe(taskD.thread);
    assert.deepEqual(renderActive([taskA, taskBRedispatched, taskC, taskD]), [
      "task-d",
      "task-a",
      "task-c",
      "task-z",
    ]);

    // Step 6: Once B truly leaves In Progress and is later re-run, B enters fresh at the top.
    const taskBDone = makeEntry("task-z", {
      status: "done",
      runId: "r-b2",
      lastActivityAt: "2026-12-14T10:05:00Z",
    });
    tracker.observe(taskBDone.thread);
    assert.deepEqual(renderActive([taskA, taskBDone, taskC, taskD]), [
      "task-d",
      "task-a",
      "task-c",
    ]);

    const taskBRun3 = makeEntry("task-z", {
      status: "running",
      runId: "r-b3",
      runCreatedAt: "2026-12-14T10:06:00Z",
      lastActivityAt: "2026-12-14T10:06:00Z",
    });
    tracker.observe(taskBRun3.thread);
    assert.deepEqual(renderActive([taskA, taskBRun3, taskC, taskD]), [
      "task-z",
      "task-d",
      "task-a",
      "task-c",
    ]);
  });

  it("keeps [A, B] strictly frozen when B is already awaiting its Router on load and is then re-dispatched", () => {
    const tracker = new ActiveTaskOrderTracker();
    let visibleIds: string[] = [];

    const renderActive = (entries: ReturnType<typeof makeEntry>[]) => {
      const sorted = selectHomeActiveTaskEntries(entries, { anchors: tracker.snapshot() });
      const stabilized = stabilizeVisibleActiveTaskEntries(visibleIds, sorted);
      visibleIds = stabilized.map((entry) => entry.thread.id);
      return visibleIds;
    };

    // Cold start: A is running, while B's Run has already ended and waits for its Router.
    const taskA = makeEntry("task-a", {
      status: "running",
      runId: "r-a1",
      runCreatedAt: "2026-12-14T10:02:00Z",
      lastActivityAt: "2026-12-14T10:02:00Z",
    });
    const taskBHeldFromStart = makeEntry("task-b", {
      status: "running",
      runId: "r-b1",
      createdAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:02:30Z",
      awaitingRouter: true,
    });
    tracker.observeBatch([taskA.thread, taskBHeldFromStart.thread], { isInitialLoad: true });
    tracker.markSeeded();
    assert.ok(tracker.get("task-a") !== undefined);
    assert.ok(tracker.get("task-b"));

    assert.deepEqual(renderActive([taskA, taskBHeldFromStart]), ["task-a", "task-b"]);

    // The Router re-dispatches B with a new runId. B never left In Progress, so the order stays.
    const taskBRedispatched = makeEntry("task-b", {
      status: "running",
      runId: "r-b2",
      runCreatedAt: "2026-12-14T10:03:00Z",
      lastActivityAt: "2026-12-14T10:03:00Z",
    });
    tracker.observe(taskBRedispatched.thread);
    assert.deepEqual(renderActive([taskA, taskBRedispatched]), ["task-a", "task-b"]);
    assert.deepEqual(renderActive([taskA, taskBRedispatched]), ["task-a", "task-b"]);

    // A brand-new task C enters -> inserts cleanly at the top: [task-c, task-a, task-b].
    const taskC = makeEntry("task-c", {
      status: "running",
      runId: "r-c1",
      runCreatedAt: "2026-12-14T10:04:00Z",
      lastActivityAt: "2026-12-14T10:04:00Z",
    });
    tracker.observe(taskC.thread);
    assert.deepEqual(renderActive([taskA, taskBRedispatched, taskC]), [
      "task-c",
      "task-a",
      "task-b",
    ]);
  });

  it("falls back deterministically when timestamps are missing or equal", () => {
    const entries = [
      makeEntry("missing-a", { status: "running", createdAt: "", lastActivityAt: "" }),
      makeEntry("missing-b", { status: "running", createdAt: "invalid", lastActivityAt: "" }),
      makeEntry("tie-a", {
        status: "running",
        createdAt: "2026-12-14T10:00:00Z",
        lastActivityAt: "2026-12-14T10:00:00Z",
      }),
      makeEntry("tie-z", {
        status: "waiting",
        createdAt: "2026-12-14T10:00:00Z",
        lastActivityAt: "2026-12-14T10:05:00Z",
      }),
    ];
    assert.deepEqual(
      selectHomeActiveTaskEntries(entries).map((e) => e.thread.id),
      ["tie-z", "tie-a", "missing-b", "missing-a"],
    );
  });
});

describe("unlisted Task counts", () => {
  it("counts what the Server holds beyond the loaded rows while a list can still be read", () => {
    assert.equal(countUnlistedTasks("next", 120, 20), 100);
    // A stale total never counts below nothing.
    assert.equal(countUnlistedTasks("next", 19, 20), 0);
    // Without a cursor the loaded rows are the whole list, whatever the total says.
    assert.equal(countUnlistedTasks("", 120, 20), 0);
    assert.equal(countUnlistedTasks("next", undefined, 20), 0);
  });

  it("splits the unloaded in-progress Tasks into running and waiting", () => {
    const row = (state: string) => ({ progress: { state } });
    const threads = [row("waiting"), row("working"), row("working")];
    assert.deepEqual(
      countUnlistedActiveTasks({ cursor: "next", threads }, { active: 30, working: 25 }),
      { running: 23, waiting: 4 },
    );
    assert.deepEqual(countUnlistedActiveTasks({ cursor: "", threads }, { active: 30, working: 25 }), {
      running: 0,
      waiting: 0,
    });
    assert.deepEqual(countUnlistedActiveTasks({ cursor: "next", threads }, {}), { running: 0, waiting: 0 });
  });

  it("resolves section header display counts from totals for incomplete lists and from visible rows for complete lists", () => {
    // Incomplete list (cache hydration without cursor or paginated list) reports the full total.
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 20, total: 120, incomplete: true }), 120);
    // Local additions exceeding a stale total never show fewer than the visibly listed rows.
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 1, total: 0, incomplete: true }), 1);
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 21, total: 20, incomplete: true }), 21);
    // Optimistic archive/delete decrements match when total >= listed on an incomplete list.
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 19, total: 119, incomplete: true }), 119);
    // Complete network list (loaded && !cursor) trusts the visible rows even if total is stale.
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 1, total: 2, incomplete: false }), 1);
    // Undefined or non-finite counts fall back to the loaded row count.
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 20, total: undefined, incomplete: true }), 20);
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 20, total: Number.NaN, incomplete: true }), 20);
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 20, total: Number.POSITIVE_INFINITY, incomplete: true }), 20);
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 2, total: -5, incomplete: true }), 2);
    assert.equal(countUnlistedTasks("next", Number.NaN, 20), 0);
    // Exiting section transitions freeze to the collapsing snapshot count.
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 1, total: 0, incomplete: true, exiting: true }), 1);
    assert.equal(resolveHomeTaskSectionDisplayCount({ listed: 0, total: 119, incomplete: true, exiting: true }), 0);
  });
});
