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

const {
  ActiveTaskOrderTracker,
  compareActiveTaskOrder,
  isActiveTaskThread,
  resolveActiveTaskAnchorTime,
  stabilizeVisibleActiveTaskOrder,
} = await import("./threadProgress.ts");

type Thread = Parameters<typeof isActiveTaskThread>[0];

function makeThread(
  id: string,
  overrides: {
    status?: Thread["status"];
    currentRunState?: string;
    createdAt?: string;
    section?: "working" | "needs_me" | "done";
    state?: string;
    runId?: string;
    runStartedAt?: string;
    lastActivityAt?: string;
    activeRunCreatedAt?: string;
    activeRunId?: string;
    latestRunCreatedAt?: string;
    latestRunId?: string;
    previewInputCreatedAt?: string;
    previewRunId?: string;
  } = {},
): Thread {
  const runId = overrides.runId ?? (overrides.section ? `run-${id}` : undefined);
  return {
    id,
    title: `Task ${id}`,
    status: overrides.status ?? "open",
    agentKey: "codex",
    agentComputerId: "computer-1",
    workspaceComputerId: "computer-1",
    modelSourceId: "src-1",
    model: "gpt-5",
    cwd: ".",
    createdAt: overrides.createdAt ?? "2026-12-14T10:00:00Z",
    ...(overrides.currentRunState !== undefined
      ? { currentRunState: overrides.currentRunState }
      : {}),
    ...(overrides.section !== undefined || overrides.state !== undefined
      ? {
          progress: {
            section: overrides.section ?? "working",
            state: overrides.state ?? "working",
            ...(runId !== undefined ? { runId } : {}),
            ...(overrides.runStartedAt !== undefined ? { runStartedAt: overrides.runStartedAt } : {}),
            lastActivityAt: overrides.lastActivityAt ?? "2026-12-14T10:00:00Z",
          },
        }
      : {}),
    ...(overrides.activeRunCreatedAt || overrides.latestRunCreatedAt
      ? {
          activity: {
            ...(overrides.activeRunCreatedAt
              ? {
                  activeRun: {
                    runId: overrides.activeRunId ?? runId ?? `run-${id}`,
                    status: overrides.currentRunState ?? "running",
                    createdAt: overrides.activeRunCreatedAt,
                  },
                }
              : {}),
            ...(overrides.latestRunCreatedAt
              ? {
                  latestRun: {
                    runId: overrides.latestRunId ?? runId ?? `run-${id}`,
                    status: overrides.currentRunState ?? "completed",
                    createdAt: overrides.latestRunCreatedAt,
                  },
                }
              : {}),
          },
        }
      : {}),
    ...(overrides.previewInputCreatedAt
      ? {
          preview: {
            userRunCount: 1,
            currentRun: {
              runId: overrides.previewRunId ?? runId ?? `run-${id}`,
              input: {
                runId: overrides.previewRunId ?? runId ?? `run-${id}`,
                inputId: `in-${id}`,
                excerpt: "prompt",
                createdAt: overrides.previewInputCreatedAt,
              },
            },
          },
        }
      : {}),
  } as Thread;
}

function sortIds(threads: readonly Thread[], tracker?: InstanceType<typeof ActiveTaskOrderTracker>) {
  const anchors = tracker?.snapshot();
  return [...threads]
    .sort((a, b) => compareActiveTaskOrder(a, b, { anchors }))
    .map((t) => t.id);
}

describe("isActiveTaskThread", () => {
  it("treats pending, running, waiting, and cancel_requested as active even if progress.section lags behind", () => {
    assert.equal(
      isActiveTaskThread(
        makeThread("pending-lag", {
          currentRunState: "pending",
          section: "needs_me",
          state: "finished",
        }),
      ),
      true,
    );
    assert.equal(
      isActiveTaskThread(
        makeThread("running-lag", {
          currentRunState: "running",
          section: "done",
          state: "finished",
        }),
      ),
      true,
    );
    assert.equal(
      isActiveTaskThread(
        makeThread("waiting-task", {
          currentRunState: "completed",
          section: "needs_me",
          state: "waiting",
        }),
      ),
      true,
    );
    assert.equal(
      isActiveTaskThread(
        makeThread("stopping-task", {
          currentRunState: "cancel_requested",
          section: "working",
          state: "working",
        }),
      ),
      true,
    );
    for (const currentRunState of ["completed", "failed", "canceled"]) {
      const ended = { currentRunState, section: "working", state: "working" };
      assert.equal(isActiveTaskThread(makeThread("awaiting-router", ended)), true);
      assert.equal(
        isActiveTaskThread(makeThread("released", { ...ended, section: "needs_me", state: "finished" })),
        false,
      );
    }
    assert.equal(
      isActiveTaskThread(
        makeThread("failed-waiting", {
          currentRunState: "failed",
          section: "needs_me",
          state: "waiting",
        }),
      ),
      false,
    );
    assert.equal(
      isActiveTaskThread(
        makeThread("closed-running", {
          status: "closed",
          currentRunState: "running",
          section: "working",
          state: "working",
        }),
      ),
      false,
    );
  });
});

describe("ActiveTaskOrderTracker & compareActiveTaskOrder", () => {

  it("never swaps two ongoing tasks when delayed preview metadata refines anchorTime", () => {
    const tracker = new ActiveTaskOrderTracker();
    tracker.markSeeded();

    // Task A arrives via SSE without preview -> locked with lastActivityAt (10:00:05).
    const taskAInitial = makeThread("task-a", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-a1",
      createdAt: "2026-12-14T10:00:01Z",
      lastActivityAt: "2026-12-14T10:00:05Z",
    });
    tracker.observe(taskAInitial);

    // Task B enters slightly after A -> inserts at the top ([task-b, task-a]).
    const taskBInitial = makeThread("task-b", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-b1",
      createdAt: "2026-12-14T10:00:02Z",
      lastActivityAt: "2026-12-14T10:00:06Z",
    });
    tracker.observe(taskBInitial);
    assert.deepEqual(sortIds([taskAInitial, taskBInitial], tracker), ["task-b", "task-a"]);

    // Delayed refreshPreview(task-b) arrives with an earlier input.createdAt (10:00:00).
    // anchorTime refines for elapsed-timer display, but enteredOrder MUST stay immutable.
    const taskBWithPreview = makeThread("task-b", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-b1",
      createdAt: "2026-12-14T10:00:02Z",
      lastActivityAt: "2026-12-14T10:00:07Z",
      previewInputCreatedAt: "2026-12-14T10:00:00Z",
    });
    tracker.observe(taskBWithPreview);
    assert.equal(tracker.get("task-b")?.anchorTime, "2026-12-14T10:00:00Z");
    assert.deepEqual(sortIds([taskAInitial, taskBWithPreview], tracker), ["task-b", "task-a"]);
  });

  it("preserves locked order across sub-state transitions (pending -> running -> waiting -> running -> stopping) and same-run flicker", () => {
    let nowMs = 2_000_000;
    const tracker = new ActiveTaskOrderTracker({ now: () => nowMs });
    const older = makeThread("older", {
      currentRunState: "pending",
      section: "working",
      state: "working",
      runId: "r-old",
      previewInputCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:00:00Z",
    });
    const newer = makeThread("newer", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-new",
      previewInputCreatedAt: "2026-12-14T10:01:00Z",
      lastActivityAt: "2026-12-14T10:01:00Z",
    });
    tracker.observeBatch([older, newer], { isInitialLoad: true });
    tracker.markSeeded();
    assert.deepEqual(sortIds([older, newer], tracker), ["newer", "older"]);

    // older transitions pending -> running -> waiting -> running -> cancel_requested.
    const transitions = [
      makeThread("older", { currentRunState: "running", section: "working", state: "working", runId: "r-old", lastActivityAt: "2026-12-14T10:02:00Z" }),
      makeThread("older", { currentRunState: "completed", section: "needs_me", state: "waiting", runId: "r-old", lastActivityAt: "2026-12-14T10:03:00Z" }),
      makeThread("older", { currentRunState: "running", section: "working", state: "working", runId: "r-old", lastActivityAt: "2026-12-14T10:04:00Z" }),
      makeThread("older", { currentRunState: "cancel_requested", section: "working", state: "working", runId: "r-old", lastActivityAt: "2026-12-14T10:05:00Z" }),
    ];
    for (const nextOlder of transitions) {
      tracker.observe(nextOlder);
      assert.deepEqual(sortIds([nextOlder, newer], tracker), ["newer", "older"]);
    }

    // Brief same-run flicker through needs_me/finished within reentryGraceMs restores original slot.
    tracker.observe(
      makeThread("older", {
        currentRunState: "completed",
        section: "needs_me",
        state: "finished",
        runId: "r-old",
        lastActivityAt: "2026-12-14T10:05:01Z",
      }),
    );
    nowMs += 500;
    const restored = makeThread("older", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-old",
      lastActivityAt: "2026-12-14T10:05:02Z",
    });
    tracker.observe(restored);
    assert.deepEqual(sortIds([restored, newer], tracker), ["newer", "older"]);
  });

  it("produces identical deterministic initial order regardless of whether working or needs_me HTTP page lands first", () => {
    const waitingOlder = makeThread("t-waiting", {
      currentRunState: "completed",
      section: "needs_me",
      state: "waiting",
      runId: "r-w",
      previewInputCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:10:00Z",
    });
    const runningNewer = makeThread("t-running", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-r",
      previewInputCreatedAt: "2026-12-14T10:05:00Z",
      lastActivityAt: "2026-12-14T10:06:00Z",
    });

    // Order 1: working returns first, then needs_me.
    const trackerA = new ActiveTaskOrderTracker();
    trackerA.observeBatch([runningNewer], { isInitialLoad: true });
    trackerA.observeBatch([waitingOlder], { isInitialLoad: true });
    trackerA.markSeeded();

    // Order 2: needs_me returns first, then working.
    const trackerB = new ActiveTaskOrderTracker();
    trackerB.observeBatch([waitingOlder], { isInitialLoad: true });
    trackerB.observeBatch([runningNewer], { isInitialLoad: true });
    trackerB.markSeeded();

    assert.deepEqual(sortIds([waitingOlder, runningNewer], trackerA), ["t-running", "t-waiting"]);
    assert.deepEqual(sortIds([waitingOlder, runningNewer], trackerB), ["t-running", "t-waiting"]);
  });

  it("maintains strict transitivity when mixing anchored and unanchored threads", () => {
    const anchoredNew = makeThread("a", { createdAt: "2026-12-14T10:00:00Z" });
    const anchoredOld = makeThread("b", { createdAt: "2026-12-14T10:05:00Z" });
    const unanchoredMid = makeThread("u", { createdAt: "2026-12-14T10:02:00Z" });
    const anchors = {
      a: { anchorTime: "2026-12-14T10:00:00Z", enteredOrder: 2 },
      b: { anchorTime: "2026-12-14T10:05:00Z", enteredOrder: 1 },
    };

    const ab = compareActiveTaskOrder(anchoredNew, anchoredOld, { anchors });
    const bu = compareActiveTaskOrder(anchoredOld, unanchoredMid, { anchors });
    const au = compareActiveTaskOrder(anchoredNew, unanchoredMid, { anchors });
    assert.ok(ab < 0, "a < b by enteredOrder");
    assert.ok(bu < 0, "b < u because anchored precedes unanchored");
    assert.ok(au < 0, "a < u transitively");
  });

  it("keeps cached tasks in frozen relative order across cache-to-network promotion and dual working/needs_me responses", () => {
    const cachedWaitingA = makeThread("task-a", {
      currentRunState: "completed",
      section: "needs_me",
      state: "waiting",
      runId: "r-a1",
      previewInputCreatedAt: "2026-12-14T10:05:00Z",
      lastActivityAt: "2026-12-14T10:05:00Z",
    });
    const cachedRunningB = makeThread("task-b", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-b1",
      previewInputCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:01:00Z",
    });

    // Scenario A: working page returns first, then needs_me page.
    // Neither intermediate response may flip [task-a, task-b] to [task-b, task-a].
    const trackerWorkingFirst = new ActiveTaskOrderTracker();
    trackerWorkingFirst.observeBatch([cachedWaitingA, cachedRunningB], {
      isInitialLoad: true,
      fromCache: true,
    });
    assert.deepEqual(sortIds([cachedWaitingA, cachedRunningB], trackerWorkingFirst), [
      "task-a",
      "task-b",
    ]);

    const freshRunningB = makeThread("task-b", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-b1",
      previewInputCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:07:00Z",
    });
    trackerWorkingFirst.observeBatch([freshRunningB], {
      isInitialLoad: true,
      fromCache: false,
    });
    assert.deepEqual(sortIds([cachedWaitingA, freshRunningB], trackerWorkingFirst), [
      "task-a",
      "task-b",
    ]);

    const freshWaitingA = makeThread("task-a", {
      currentRunState: "completed",
      section: "needs_me",
      state: "waiting",
      runId: "r-a1",
      previewInputCreatedAt: "2026-12-14T10:05:00Z",
      lastActivityAt: "2026-12-14T10:08:00Z",
    });
    trackerWorkingFirst.observeBatch([freshWaitingA], {
      isInitialLoad: true,
      fromCache: false,
    });
    trackerWorkingFirst.markSeeded();
    assert.deepEqual(sortIds([freshWaitingA, freshRunningB], trackerWorkingFirst), [
      "task-a",
      "task-b",
    ]);

    // Scenario B: needs_me page returns first, then working page — zero swaps at every step.
    const trackerNeedsMeFirst = new ActiveTaskOrderTracker();
    trackerNeedsMeFirst.observeBatch([cachedWaitingA, cachedRunningB], {
      isInitialLoad: true,
      fromCache: true,
    });
    assert.deepEqual(sortIds([cachedWaitingA, cachedRunningB], trackerNeedsMeFirst), [
      "task-a",
      "task-b",
    ]);
    trackerNeedsMeFirst.observeBatch([freshWaitingA], {
      isInitialLoad: true,
      fromCache: false,
    });
    assert.deepEqual(sortIds([freshWaitingA, cachedRunningB], trackerNeedsMeFirst), [
      "task-a",
      "task-b",
    ]);
    trackerNeedsMeFirst.observeBatch([freshRunningB], {
      isInitialLoad: true,
      fromCache: false,
    });
    trackerNeedsMeFirst.markSeeded();
    assert.deepEqual(sortIds([freshWaitingA, freshRunningB], trackerNeedsMeFirst), [
      "task-a",
      "task-b",
    ]);
  });

  it("promotes same-run cached anchors in place without swapping visible cached tasks or overtaking live entrants", () => {
    const tracker = new ActiveTaskOrderTracker();
    const cachedOld = makeThread("old-continued", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-old-2",
      createdAt: "2026-12-13T10:00:00Z",
      lastActivityAt: "2026-12-14T10:05:00Z",
    });
    const cachedNew = makeThread("new-task", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-new-1",
      createdAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:01:00Z",
    });

    // Cached threads lacked preview, so initial visible order is [new-task, old-continued].
    tracker.observeBatch([cachedOld, cachedNew], { isInitialLoad: true, fromCache: true });
    assert.deepEqual(sortIds([cachedOld, cachedNew], tracker), ["new-task", "old-continued"]);

    // A live SSE task arrives before network reload finishes.
    const liveTop = makeThread("live-top", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-live-1",
      createdAt: "2026-12-14T10:06:00Z",
      lastActivityAt: "2026-12-14T10:06:00Z",
    });
    tracker.observe(liveTop);
    assert.deepEqual(sortIds([cachedOld, cachedNew, liveTop], tracker), [
      "live-top",
      "new-task",
      "old-continued",
    ]);

    // Network batch arrives with accurate preview times for the same runs:
    // anchorTime refines for elapsed-timer display, but already-visible cached tasks
    // MUST NOT swap with each other and live-top stays at the very top.
    const networkOld = makeThread("old-continued", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-old-2",
      createdAt: "2026-12-13T10:00:00Z",
      previewInputCreatedAt: "2026-12-14T10:05:00Z",
      lastActivityAt: "2026-12-14T10:07:00Z",
    });
    const networkNew = makeThread("new-task", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-new-1",
      createdAt: "2026-12-14T10:00:00Z",
      previewInputCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:08:00Z",
    });
    tracker.observeBatch([networkOld, networkNew, liveTop], {
      isInitialLoad: true,
      fromCache: false,
    });
    tracker.markSeeded();
    assert.equal(tracker.get("old-continued")?.anchorTime, "2026-12-14T10:05:00Z");
    assert.deepEqual(sortIds([networkOld, networkNew, liveTop], tracker), [
      "live-top",
      "new-task",
      "old-continued",
    ]);
  });

  it("keeps live real-time entrants at the top when older cold-start/paginated responses arrive later", () => {
    const tracker = new ActiveTaskOrderTracker();

    // Cold start: a real-time new task arrives via SSE before working/needs_me pages resolve.
    const liveNew = makeThread("live-new", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-live",
      createdAt: "2026-12-14T10:10:00Z",
      lastActivityAt: "2026-12-14T10:10:00Z",
    });
    tracker.observe(liveNew);
    assert.deepEqual(sortIds([liveNew], tracker), ["live-new"]);

    // Late initial working page returns older ongoing tasks -> must insert BELOW live-new.
    const oldW1 = makeThread("old-w1", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-w1",
      previewInputCreatedAt: "2026-12-14T10:05:00Z",
      lastActivityAt: "2026-12-14T10:09:00Z",
    });
    const oldW2 = makeThread("old-w2", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-w2",
      previewInputCreatedAt: "2026-12-14T10:00:00Z",
      lastActivityAt: "2026-12-14T10:08:00Z",
    });
    tracker.observeBatch([oldW1, oldW2], { isInitialLoad: true });
    assert.deepEqual(sortIds([liveNew, oldW1, oldW2], tracker), [
      "live-new",
      "old-w1",
      "old-w2",
    ]);

    // Late initial needs_me page returns a waiting task started between old-w1 and old-w2.
    // Inserts chronologically without swapping live-new, old-w1, or old-w2.
    const oldWaiting = makeThread("old-waiting", {
      currentRunState: "completed",
      section: "needs_me",
      state: "waiting",
      runId: "r-n1",
      previewInputCreatedAt: "2026-12-14T10:03:00Z",
      lastActivityAt: "2026-12-14T10:11:00Z",
    });
    tracker.observeBatch([oldWaiting], { isInitialLoad: true });
    tracker.markSeeded();
    assert.deepEqual(sortIds([liveNew, oldW1, oldW2, oldWaiting], tracker), [
      "live-new",
      "old-w1",
      "old-waiting",
      "old-w2",
    ]);

    // Also protect an optimistic live entrant with missing timestamp or exact-second timestamp tie.
    const trackerEdge = new ActiveTaskOrderTracker();
    const optimisticLive = makeThread("a-live-notime", {
      currentRunState: "pending",
      section: "working",
      state: "working",
      runId: "r-opt",
      createdAt: "",
      lastActivityAt: "",
    });
    trackerEdge.observe(optimisticLive);
    const lateOld = makeThread("z-old-page", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-z",
      previewInputCreatedAt: "2026-12-14T10:05:00Z",
      lastActivityAt: "2026-12-14T10:05:00Z",
    });
    trackerEdge.observeBatch([lateOld], { isInitialLoad: true });
    assert.deepEqual(sortIds([optimisticLive, lateOld], trackerEdge), [
      "a-live-notime",
      "z-old-page",
    ]);
  });

  it("never falls back to mutable anchorTime when two anchored tasks share an enteredOrder", () => {
    const taskA = makeThread("task-a", { createdAt: "2026-12-14T10:00:00Z" });
    const taskB = makeThread("task-b", { createdAt: "2026-12-14T10:05:00Z" });

    // Both anchored with enteredOrder = 1: tie-breaker is immutable thread.id ("task-b" > "task-a").
    const before = {
      "task-a": { anchorTime: "2026-12-14T10:00:00Z", enteredOrder: 1 },
      "task-b": { anchorTime: "2026-12-14T10:05:00Z", enteredOrder: 1 },
    };
    const after = {
      "task-a": { anchorTime: "2026-12-14T10:59:00Z", enteredOrder: 1 },
      "task-b": { anchorTime: "2026-12-14T10:05:00Z", enteredOrder: 1 },
    };

    assert.deepEqual(
      [taskA, taskB].sort((l, r) => compareActiveTaskOrder(l, r, { anchors: before })).map((t) => t.id),
      ["task-b", "task-a"],
    );
    assert.deepEqual(
      [taskA, taskB].sort((l, r) => compareActiveTaskOrder(l, r, { anchors: after })).map((t) => t.id),
      ["task-b", "task-a"],
    );
  });

  it("inserts older post-seed directory/reconnect batch tasks below newer live tasks while placing genuinely newer ones on top", () => {
    const tracker = new ActiveTaskOrderTracker();
    const initialA = makeThread("initial-a", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-a1",
      previewInputCreatedAt: "2026-12-14T10:05:00Z",
      lastActivityAt: "2026-12-14T10:05:00Z",
    });
    tracker.observeBatch([initialA], { isInitialLoad: true });
    tracker.markSeeded();

    // Real-time task Y arrives after seeding.
    const liveY = makeThread("live-y", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-y1",
      createdAt: "2026-12-14T10:10:00Z",
      lastActivityAt: "2026-12-14T10:10:00Z",
    });
    tracker.observe(liveY);
    assert.deepEqual(sortIds([initialA, liveY], tracker), ["live-y", "initial-a"]);

    // Post-seed directory/reconnect batch returns older task X (10:02) and newer task Z (10:12).
    const olderX = makeThread("older-x", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-x1",
      previewInputCreatedAt: "2026-12-14T10:02:00Z",
      lastActivityAt: "2026-12-14T10:09:00Z",
    });
    const newerZ = makeThread("newer-z", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "r-z1",
      previewInputCreatedAt: "2026-12-14T10:12:00Z",
      lastActivityAt: "2026-12-14T10:12:00Z",
    });
    tracker.observeBatch([olderX, newerZ], { isInitialLoad: false });
    assert.deepEqual(sortIds([initialA, liveY, olderX, newerZ], tracker), [
      "newer-z",
      "live-y",
      "initial-a",
      "older-x",
    ]);
  });

  it("stabilizeVisibleActiveTaskOrder freezes relative order of staying tasks and places older entrants below lower-ranked staying tasks", () => {
    // Even if top visible task B becomes unanchored (rank 2) while bottom task A stays rank 0,
    // an older late entrant O (rank 1, below A) must insert at the bottom [B, A, O], not above B.
    const nextSorted = [{ id: "A" }, { id: "O" }, { id: "B" }];
    const stabilized = stabilizeVisibleActiveTaskOrder(["B", "A"], nextSorted, (item) => item.id);
    assert.deepEqual(
      stabilized.map((item) => item.id),
      ["B", "A", "O"],
    );

    // A brand-new top-ranked entrant D (rank 0) inserts cleanly at the very top [D, B, A].
    const withNewTop = stabilizeVisibleActiveTaskOrder(
      ["B", "A"],
      [{ id: "D" }, { id: "A" }, { id: "B" }],
      (item) => item.id,
    );
    assert.deepEqual(
      withNewTop.map((item) => item.id),
      ["D", "B", "A"],
    );
  });

  it("uses progress.runStartedAt as the authoritative anchor even when preview is absent and lastActivityAt advances", () => {
    const tracker = new ActiveTaskOrderTracker();
    const initial = makeThread("long-running", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "run-2",
      runStartedAt: "2026-12-22T18:02:04Z",
      lastActivityAt: "2026-12-22T18:09:30Z",
    });
    tracker.observeBatch([initial], { isInitialLoad: true });
    tracker.markSeeded();
    assert.equal(tracker.snapshot()["long-running"]?.anchorTime, "2026-12-22T18:02:04Z");

    // Transitioning waiting -> working on the same Run with a fresher lastActivityAt must keep runStartedAt.
    const waiting = makeThread("long-running", {
      currentRunState: "waiting_for_input",
      section: "needs_me",
      state: "waiting",
      runId: "run-2",
      runStartedAt: "2026-12-22T18:02:04Z",
      lastActivityAt: "2026-12-22T18:10:00Z",
    });
    tracker.observe(waiting);
    const resumed = makeThread("long-running", {
      currentRunState: "running",
      section: "working",
      state: "working",
      runId: "run-2",
      runStartedAt: "2026-12-22T18:02:04Z",
      lastActivityAt: "2026-12-22T18:11:00Z",
    });
    tracker.observe(resumed);
    assert.equal(tracker.snapshot()["long-running"]?.anchorTime, "2026-12-22T18:02:04Z");
    assert.equal(resolveActiveTaskAnchorTime(resumed), "2026-12-22T18:02:04Z");
  });
});
