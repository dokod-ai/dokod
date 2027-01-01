import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Thread } from "../../agent/contract";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";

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

const { resolveHomeTaskStatus } = await import("./homeTaskStatus.ts");
const {
  isTaskPeekHeldOpen,
  resolveTaskPeekActionState,
  resolveTaskPeekLiveThread,
  resolveTaskPeekMenuSections,
} = await import("./taskPeekActions.ts");

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "t-1",
    title: "Task 1",
    status: "open",
    agentKey: "codex",
    agentComputerId: "computer-1",
    workspaceComputerId: "ws-1",
    modelSourceId: "src-1",
    cwd: "/workspace",
    model: "gpt-5",
    pinned: false,
    createdAt: "2026-12-13T09:00:00Z",
    ...overrides,
  };
}

describe("taskPeekActions", () => {

  it("hides handoff and archive for guest-dispatched read-only tasks while allowing pin and stop on waiting active runs", () => {
    const state = resolveTaskPeekActionState({
      thread: {
        id: "t-guest",
        status: "open",
        pinned: false,
        readOnlyReason: "guest_conversation",
        currentRunState: "running",
      },
      status: "waiting",
      stoppingThreadIds: [],
    });
    assert.deepEqual(state, {
      pinned: false,
      archived: false,
      canStop: true,
      stopping: false,
      canHandoff: false,
      canArchive: false,
    });
    const sections = resolveTaskPeekMenuSections(state, false);
    assert.deepEqual(sections, {
      primary: [{ id: "viewDetails" }],
      manage: [{ id: "pin" }],
      lifecycle: [],
      destructive: [{ id: "stop", disabled: false, destructive: true }],
    });
  });

  it("distinguishes cancel_requested as stopping and converges terminal run states cleanly", () => {
    const stoppingWithProgress = makeThread({
      currentRunState: "cancel_requested",
      progress: {
        section: "working",
        state: "working",
        runId: "r-1",
        lastActivityAt: "2026-12-13T10:00:00Z",
      },
    });
    assert.equal(resolveHomeTaskStatus(stoppingWithProgress), "stopping");

    const stoppingWithoutProgress = makeThread({
      currentRunState: "cancel_requested",
      progress: undefined,
    });
    assert.equal(resolveHomeTaskStatus(stoppingWithoutProgress), "stopping");

    // However the Run ended, the Task stays in progress until the Server releases its result.
    for (const currentRunState of ["completed", "failed", "interrupted", "canceled"]) {
      const held = makeThread({
        currentRunState,
        progress: {
          section: "working",
          state: "working",
          runId: "r-1",
          lastActivityAt: "2026-12-13T10:00:05Z",
        },
      });
      assert.equal(resolveHomeTaskStatus(held), "running", currentRunState);
      assert.notEqual(resolveHomeTaskStatus({
        ...held,
        progress: { ...held.progress!, section: "needs_me", state: "finished" },
      }), "running", currentRunState);
    }

    const canceledFinished = makeThread({
      currentRunState: "canceled",
      progress: {
        section: "done",
        state: "finished",
        runId: "r-1",
        lastActivityAt: "2026-12-13T10:00:05Z",
      },
    });
    assert.equal(resolveHomeTaskStatus(canceledFinished), "stopped");

    const interrupted = makeThread({
      currentRunState: "interrupted",
      progress: {
        section: "done",
        state: "finished",
        runId: "r-1",
        lastActivityAt: "2026-12-13T10:00:05Z",
      },
    });
    assert.equal(resolveHomeTaskStatus(interrupted), "failed");

    // Warning glyph at the start of a normal reply must never override structured terminal status.
    const completedWithWarningProse = makeThread({
      currentRunState: "completed",
      progress: {
        section: "done",
        state: "finished",
        runId: "r-warn",
        lastActivityAt: "2026-12-13T10:00:06Z",
      },
      preview: {
        currentRun: {
          runId: "r-warn",
          reply: { excerpt: "⚠️ Migration completed; remember to restart workers." },
        },
      },
    });
    assert.equal(resolveHomeTaskStatus(completedWithWarningProse), "done");

    const canceledWithWarningProse = makeThread({
      currentRunState: "canceled",
      progress: {
        section: "done",
        state: "finished",
        runId: "r-cancel-warn",
        lastActivityAt: "2026-12-13T10:00:06Z",
      },
      preview: {
        currentRun: {
          runId: "r-cancel-warn",
          reply: { excerpt: "⚠ Partial output before stop" },
        },
      },
    });
    assert.equal(resolveHomeTaskStatus(canceledWithWarningProse), "stopped");

    const structuredFailure = makeThread({
      currentRunState: "completed",
      progress: {
        section: "done",
        state: "finished",
        runId: "r-fail",
        lastActivityAt: "2026-12-13T10:00:07Z",
      },
      preview: {
        currentRun: {
          runId: "r-fail",
          failure: { errorClass: "FAILURE_CLASS_EXECUTION", errorCode: "EXECUTION_FAILED", message: "boom" },
        },
      },
    });
    assert.equal(resolveHomeTaskStatus(structuredFailure), "failed");

    // Loaded running run must not downgrade an active cancel_requested snapshot back to running.
    const preservedStopping = resolveTaskPeekLiveThread({
      directoryThread: stoppingWithProgress,
      loadedThread: stoppingWithProgress,
      loadedRuns: [{ run: { state: "running" } }],
    });
    assert.ok(preservedStopping);
    assert.equal(resolveHomeTaskStatus(preservedStopping), "stopping");
  });

  it("merges live execution state over stale metadata so started tasks keep stop and archive confirmation", () => {
    const staleMetadata = makeThread({
      id: "t-started",
      status: "open",
      currentRunState: "completed",
      progress: {
        section: "done",
        state: "done",
        lastActivityAt: "2026-12-13T09:00:00Z",
      },
      preview: {
        currentRun: {
          runId: "r-old",
          reply: { excerpt: "previous summary" },
        },
      },
    });

    // Directory transitions to pending/running without duplicating preview or progress.
    const liveDirectory = makeThread({
      id: "t-started",
      status: "open",
      currentRunState: "pending",
      pinned: true,
      activity: {
        activeRun: {
          runId: "r-new",
          status: "pending",
          createdAt: "2026-12-13T09:05:00Z",
        },
      },
    });

    const merged = resolveTaskPeekLiveThread({
      fetchedMetadata: staleMetadata,
      directoryThread: liveDirectory,
    });
    assert.ok(merged);
    assert.equal(merged.pinned, true);
    assert.equal(merged.preview?.currentRun?.reply?.excerpt, "previous summary");
    const status = resolveHomeTaskStatus(merged);
    assert.equal(status, "running");
    assert.equal(
      resolveTaskPeekActionState({
        thread: merged,
        status,
        stoppingThreadIds: [],
      }).canStop,
      true,
    );

    // Loaded thread with an active run resolves as running even before directory refresh.
    const activeLoadedRunMerged = resolveTaskPeekLiveThread({
      fetchedMetadata: staleMetadata,
      loadedThread: staleMetadata,
      loadedRuns: [{ run: { state: "running" } }],
    });
    assert.ok(activeLoadedRunMerged);
    assert.equal(resolveHomeTaskStatus(activeLoadedRunMerged), "running");

    // Loaded thread with a pending interaction resolves as waiting and requires archive confirmation.
    const waitingMerged = resolveTaskPeekLiveThread({
      fetchedMetadata: staleMetadata,
      loadedThread: staleMetadata,
      loadedInteractions: [{ status: "pending" }],
    });
    assert.ok(waitingMerged);
    assert.equal(resolveHomeTaskStatus(waitingMerged), "waiting");

    // Strictly older directory cache does not downgrade fresh running metadata.
    const freshRunningMeta = makeThread({
      id: "t-fresh",
      currentRunState: "running",
      progress: {
        section: "working",
        state: "running",
        lastActivityAt: "2026-12-13T10:00:00Z",
      },
    });
    const staleDirectory = makeThread({
      id: "t-fresh",
      currentRunState: "completed",
      pinned: true,
      progress: {
        section: "done",
        state: "done",
        lastActivityAt: "2026-12-13T09:00:00Z",
      },
    });
    const preserved = resolveTaskPeekLiveThread({
      fetchedMetadata: freshRunningMeta,
      directoryThread: staleDirectory,
    });
    assert.ok(preserved);
    assert.equal(preserved.pinned, true);
    assert.equal(resolveHomeTaskStatus(preserved), "running");
  });

  it("keeps newer Thread version configuration over stale loadedThread and merges latestRunModel by runSequence", () => {
    const updatedDirectory = makeThread({
      id: "t-unstarted",
      version: "2",
      model: "gpt-6.2-sol",
      reasoningEffort: "high",
      latestRunModel: undefined,
    });
    const staleLoaded = makeThread({
      id: "t-unstarted",
      version: "1",
      model: "gpt-5",
      reasoningEffort: "low",
      latestRunModel: undefined,
    });
    const mergedUnstarted = resolveTaskPeekLiveThread({
      directoryThread: updatedDirectory,
      loadedThread: staleLoaded,
    });
    assert.ok(mergedUnstarted);
    assert.equal(mergedUnstarted.version, "2");
    assert.equal(mergedUnstarted.model, "gpt-6.2-sol");
    assert.equal(mergedUnstarted.reasoningEffort, "high");

    const withNewerRun = resolveTaskPeekLiveThread({
      directoryThread: makeThread({
        id: "t-started",
        version: "2",
        model: "gpt-6.2-sol",
        latestRunModel: {
          runSequence: "1",
          model: "gpt-5",
          modelSourceId: "src-1",
          reasoningEffort: "",
        },
      }),
      loadedThread: makeThread({
        id: "t-started",
        version: "1",
        model: "gpt-5",
        latestRunModel: {
          runSequence: "1",
          model: "gpt-5",
          modelSourceId: "src-1",
          reasoningEffort: "",
          reportedModel: "gpt-5-20260101",
        },
      }),
    });
    assert.ok(withNewerRun);
    assert.equal(withNewerRun.model, "gpt-6.2-sol");
    assert.equal(withNewerRun.latestRunModel?.reportedModel, "gpt-5-20260101");
  });

});
