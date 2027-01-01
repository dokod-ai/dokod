import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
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
  plainQuestionSummary,
  projectConversationTasks,
  questionCardQuote,
  resolveQuestionTaskBinding,
  unavailableTaskThreadIds,
} = await import("./questionBinding.ts");

describe("questionBinding domain", () => {

  it("pairs taskTitle and taskThreadId without borrowing another task's title on direct or multi-task runs", () => {
    // Direct binding to task A whose title is not loaded yet must NOT borrow task B's title from the same Run.
    assert.deepEqual(
      resolveQuestionTaskBinding({
        replyId: "rep-1",
        runId: "run-1",
        replyTaskTargets: { "rep-1": { threadId: "task-A", title: "" } },
        runTaskTargets: { "run-1": { threadId: "task-B", title: "任务B" } },
        replyTaskTitles: {},
        runTaskTitles: { "run-1": "任务B" },
      }),
      { taskThreadId: "task-A", taskTitle: "" },
    );

    // Ambiguous multi-task Run (null sentinel) without direct binding returns no mismatched link or title.
    assert.deepEqual(
      resolveQuestionTaskBinding({
        replyId: "rep-2",
        runId: "run-multi",
        replyTaskTargets: {},
        runTaskTargets: { "run-multi": null },
        replyTaskTitles: {},
        runTaskTitles: { "run-multi": "任务B" },
      }),
      { taskThreadId: "", taskTitle: "" },
    );

    // Single-task Run without direct binding pairs that task's title and threadId cleanly.
    assert.deepEqual(
      resolveQuestionTaskBinding({
        replyId: "rep-3",
        runId: "run-single",
        replyTaskTargets: {},
        runTaskTargets: { "run-single": { threadId: "task-A", title: "任务A" } },
        replyTaskTitles: {},
        runTaskTitles: { "run-single": "任务A" },
      }),
      { taskThreadId: "task-A", taskTitle: "任务A" },
    );
  });

  it("keeps the title but offers no jump for a task that cannot be opened", () => {
    assert.deepEqual(
      resolveQuestionTaskBinding({
        replyId: "rep-1",
        runId: "run-1",
        replyTaskTargets: { "rep-1": { threadId: "task-A", title: "任务A" } },
        runTaskTargets: {},
        replyTaskTitles: { "rep-1": "任务A" },
        runTaskTitles: {},
        unavailableTaskIds: unavailableTaskThreadIds([
          { taskThreadId: "task-A", taskThreadStatus: "deleted" },
          { taskThreadId: "task-B", taskThreadStatus: "active" },
        ] as Parameters<typeof unavailableTaskThreadIds>[0]),
      }),
      { taskThreadId: "", taskTitle: "任务A" },
    );
  });

  it("links a reply to the task it came from, unless that is the open conversation", () => {
    const project = (currentThreadId: string) =>
      projectConversationTasks({
        threads: new Map([["task-A", { id: "task-A", title: "任务A" }]]),
        handoffs: [],
        dispatches: [],
        runLinks: [],
        replies: [{ id: "rep-1", runId: "run-1", taskThreadId: "task-A", handoffId: "" }],
        currentThreadId,
      });
    assert.deepEqual(project("main").replyTaskTargets, { "rep-1": { threadId: "task-A", title: "任务A" } });
    assert.deepEqual(project("task-A").replyTaskTargets, {});
  });
});
