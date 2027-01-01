import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isStorageFailureResolved,
  latestThreadRunId,
  runFailureAction,
} from "./runFailureAction.ts";

const GIB = 1024 ** 3;
const thread = { agentComputerId: "now", agentKey: "current", workspaceComputerId: "cloud" };
const previous = { agentComputerId: "then", agentKey: "original", workspaceComputerId: "mac" };

test("uses the failed Run target even after switching Agent or Workspace", () => {
  assert.deepEqual(runFailureAction({ ...previous, errorClass: "FAILURE_CLASS_AUTHENTICATION" }, thread),
    { kind: "agent", computerId: "then", agentKey: "original" });
  assert.deepEqual(runFailureAction({ ...previous, errorClass: "FAILURE_CLASS_WORKSPACE_UNAVAILABLE" }, thread),
    { kind: "workspace", computerId: "mac" });
  assert.deepEqual(runFailureAction({ ...previous, errorClass: "FAILURE_CLASS_COMPUTER_STORAGE_FULL" }, thread),
    { kind: "storage", computerId: "then" });
  assert.deepEqual(runFailureAction({ ...previous, errorClass: "FAILURE_CLASS_WORKSPACE_STORAGE_FULL" }, thread),
    { kind: "storage", computerId: "mac" });
  assert.deepEqual(runFailureAction({ errorClass: "FAILURE_CLASS_WORKSPACE_STORAGE_FULL" }, thread),
    { kind: "storage", computerId: "cloud" });
  assert.deepEqual(runFailureAction({ errorClass: "FAILURE_CLASS_WORKSPACE_UNAVAILABLE" }, thread),
    { kind: "workspace", computerId: "cloud" });
});

test("hides the storage recovery action when the failed Run is superseded by a newer Run", () => {
  const failedRun = { id: "run-1", ...previous, errorClass: "FAILURE_CLASS_COMPUTER_STORAGE_FULL" as const };
  assert.deepEqual(
    runFailureAction(failedRun, thread, { latestRunId: "run-1" }),
    { kind: "storage", computerId: "then" },
  );
  assert.equal(
    runFailureAction(failedRun, thread, { latestRunId: "run-2" }),
    null,
  );
  // Other failure recovery buttons stay unaffected by latestRunId.
  assert.deepEqual(
    runFailureAction({ id: "run-1", ...previous, errorClass: "FAILURE_CLASS_AUTHENTICATION" }, thread, { latestRunId: "run-2" }),
    { kind: "agent", computerId: "then", agentKey: "original" },
  );
});

test("latestThreadRunId compares numeric order even when older historyFocus Runs are appended later", () => {
  assert.equal(
    latestThreadRunId(
      [
        { run: { id: "run-5", threadId: "t-1", order: "5" } },
        { run: { id: "run-2", threadId: "t-1", order: "2" } },
        { run: { id: "run-9", threadId: "t-other", order: "9" } },
      ],
      "t-1",
    ),
    "run-5",
  );
  assert.equal(
    latestThreadRunId(
      [
        { run: { id: "run-1", threadId: "t-1", order: "1" } },
        { run: { id: "run-10", threadId: "t-1", order: "10" } },
      ],
      "t-1",
    ),
    "run-10",
  );
});

test("isStorageFailureResolved clears after in-session resizeDisk and re-arms on a later failure", () => {
  const failAt = Date.parse("2026-12-18T10:00:00Z");
  const resizeAt = failAt + 30_000;
  const diskResize = { resizedAt: resizeAt, oldDiskMib: 20_480, newDiskMib: 102_400 };

  // Failed before resize -> resolved immediately even without metrics.
  assert.equal(
    isStorageFailureResolved({
      run: { createdAt: new Date(failAt).toISOString(), totalElapsedMs: 5_000 },
      diskResize,
    }),
    true,
  );

  // A new Run started after the resize fills the expanded disk -> button stays visible.
  assert.equal(
    isStorageFailureResolved({
      run: { createdAt: new Date(resizeAt + 60_000).toISOString(), totalElapsedMs: 5_000 },
      diskResize,
      metrics: {
        available: true,
        observationOrigin: "live",
        stale: false,
        observation: {
          sampledAt: resizeAt + 65_000,
          cpuCount: 4,
          cpuUsedPct: 10,
          memoryUsed: 2 * GIB,
          memoryTotal: 8 * GIB,
          memoryCache: 0,
          diskUsed: 99 * GIB,
          diskTotal: 100 * GIB,
        },
      },
    }),
    false,
  );
});

test("isStorageFailureResolved clears from post-failure metrics (live or paused snapshot) but ignores pre-failure snapshots", () => {
  const createdAt = "2026-12-18T10:00:00Z";
  const createdMs = Date.parse(createdAt);
  const run = { createdAt, totalElapsedMs: 60_000 }; // ended at 10:01:00Z

  // Post-failure retained snapshot from paused sandbox (e.g. expanded to 100 GB: 17.6 / 98.2 GiB) -> resolved without waking.
  assert.equal(
    isStorageFailureResolved({
      run,
      computer: { diskMib: 102_400 },
      metrics: {
        available: true,
        observationOrigin: "snapshot",
        stale: true,
        observation: {
          sampledAt: createdMs + 120_000,
          cpuCount: 4,
          cpuUsedPct: 5,
          memoryUsed: 2 * GIB,
          memoryTotal: 8 * GIB,
          memoryCache: 0,
          diskUsed: 17.6 * GIB,
          diskTotal: 98.2 * GIB,
        },
      },
    }),
    true,
  );

  // Pre-failure snapshot that happened to have free space before the Run filled the disk -> NOT resolved.
  assert.equal(
    isStorageFailureResolved({
      run,
      computer: { diskMib: 20_480 },
      metrics: {
        available: true,
        observationOrigin: "snapshot",
        stale: true,
        observation: {
          sampledAt: createdMs - 30_000,
          cpuCount: 4,
          cpuUsedPct: 5,
          memoryUsed: 2 * GIB,
          memoryTotal: 8 * GIB,
          memoryCache: 0,
          diskUsed: 10 * GIB,
          diskTotal: 19.6 * GIB,
        },
      },
    }),
    false,
  );

  // Post-failure observation still nearly full (19.2 / 20 GiB) -> NOT resolved.
  assert.equal(
    isStorageFailureResolved({
      run,
      computer: { diskMib: 20_480 },
      metrics: {
        available: true,
        observationOrigin: "live",
        stale: false,
        observation: {
          sampledAt: createdMs + 120_000,
          cpuCount: 4,
          cpuUsedPct: 5,
          memoryUsed: 2 * GIB,
          memoryTotal: 8 * GIB,
          memoryCache: 0,
          diskUsed: 19.2 * GIB,
          diskTotal: 20 * GIB,
        },
      },
    }),
    false,
  );

  // Cross-reload pre-snapshot resize: computer.diskMib is already 100 GiB while retained observation still shows 20 GiB -> resolved.
  assert.equal(
    isStorageFailureResolved({
      run,
      computer: { diskMib: 102_400 },
      metrics: {
        available: true,
        observationOrigin: "snapshot",
        stale: true,
        observation: {
          sampledAt: createdMs + 10_000,
          cpuCount: 4,
          cpuUsedPct: 5,
          memoryUsed: 2 * GIB,
          memoryTotal: 8 * GIB,
          memoryCache: 0,
          diskUsed: 19.8 * GIB,
          diskTotal: 20 * GIB,
        },
      },
    }),
    true,
  );
});

test("targets workspaceComputerId for WORKSPACE_STORAGE_FULL and never falls back to agentComputerId", () => {
  assert.deepEqual(
    runFailureAction(
      { id: "r3", errorClass: "FAILURE_CLASS_WORKSPACE_STORAGE_FULL", agentComputerId: "agent-1", workspaceComputerId: "ws-2" },
      { agentKey: "codex", agentComputerId: "agent-1", workspaceComputerId: "ws-2" },
      { latestRunId: "r3" },
    ),
    { kind: "storage", computerId: "ws-2" },
  );
  assert.equal(
    runFailureAction(
      { id: "r3", errorClass: "FAILURE_CLASS_WORKSPACE_STORAGE_FULL", agentComputerId: "agent-1", workspaceComputerId: "" },
      { agentKey: "codex", agentComputerId: "agent-1", workspaceComputerId: "" },
      { latestRunId: "r3" },
    ),
    null,
  );
});
