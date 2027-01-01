import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const { build } = createRequire(new URL("../package.json", import.meta.url))("esbuild");
const { outputFiles: [module] } = await build({
  stdin: {
    contents: `
      export { observeHomeTaskPeekProgress, peekCachedHomeTaskProgress, seedHomeTaskPeekActivity } from "./application/homeTaskPeekProgress";
      export { buildHomeTaskPeekData, retainHomeTaskPeekActivity } from "./domain/homeTaskPeek";
    `,
    resolveDir: fileURLToPath(new URL("../apps/workbench/src/modules/assistant/", import.meta.url)),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const {
  buildHomeTaskPeekData,
  observeHomeTaskPeekProgress,
  peekCachedHomeTaskProgress,
  retainHomeTaskPeekActivity,
  seedHomeTaskPeekActivity,
} = await import(
  `data:text/javascript;base64,${Buffer.from(module.contents).toString("base64")}`
);

function message(ordinal, fields = {}) {
  return {
    id: `message-${ordinal}`,
    ordinal: String(ordinal),
    version: String(ordinal),
    runId: "turn-1",
    role: "assistant",
    kind: "text",
    status: "completed",
    semantics: { userVisibleAssistantResponse: true },
    ...fields,
  };
}

function commentary(ordinal, text, fields) {
  return message(ordinal, { textBody: { text }, ...fields });
}

function tool(ordinal, item, fields) {
  return message(ordinal, { kind: "tool_call", status: "running", agentItem: { item }, ...fields });
}

function checklist(ordinal, steps) {
  return tool(ordinal, { todoList: { steps } }, { status: "completed" });
}

function startObservation(runId, retained = null) {
  let callbacks;
  let signal;
  let progress;
  const workbench = {
    subscribeThreadLive(threadId, observer, lifetime) {
      assert.equal(threadId, "thread");
      callbacks = observer;
      signal = lifetime;
    },
  };
  const stop = observeHomeTaskPeekProgress(
    workbench,
    "thread",
    runId,
    (message) => message.agentItem?.item?.fileRead ? "Reading the test file" : undefined,
    (current) => {
      progress = current;
      retained = retainHomeTaskPeekActivity(retained, current?.activity ?? null);
    },
  );
  return {
    snapshot(messages, snapshotTurnId = runId) {
      callbacks.onSnapshot({ thread: { progress: { runId: snapshotTurnId } }, messages });
    },
    change(...messages) {
      callbacks.onChanges(messages.map((message) => ({ message })));
    },
    fail: () => callbacks.onError(new Error("read failed")),
    stop,
    get stopped() { return signal.aborted; },
    get progress() { return progress; },
    get activity() { return retained; },
  };
}

test("chooses the latest assistant text, active checklist step or readable running tool", () => {
  const observation = startObservation("turn-1");
  const read = tool(4, { fileRead: { path: "task.ts" } });
  observation.snapshot([
    read,
    checklist(3, [
      { text: "First", status: "TODO_STATUS_COMPLETED" },
      { text: "**Check the preview**", status: "TODO_STATUS_IN_PROGRESS" },
    ]),
    commentary(2, "Starting the review"),
    commentary(6, "Streaming draft", { status: "running" }),
    tool(7, { fileRead: { path: "child.ts" } }, { child: { agentSessionId: "child" } }),
    tool(8, { fileRead: { path: "internal.ts" } }, { semantics: { memorySync: true } }),
    tool(9, { otherTool: { name: "_internal" } }),
  ]);
  assert.equal(observation.activity.text, "Reading the test file");
  assert.equal(observation.progress.todo.steps[1].text, "**Check the preview**");

  observation.change({ ...read, version: "10", status: "completed" });
  assert.equal(observation.activity.text, "Reading the test file");
  observation.change(checklist(11, [{ text: "**Run the regression checks**", status: "TODO_STATUS_IN_PROGRESS" }]));
  assert.equal(observation.activity.text, "Run the regression checks");
  observation.change(commentary(12, "The regression checks are passing"));
  assert.equal(observation.activity.text, "The regression checks are passing");
  observation.stop();
});

test("retains the last action through a new Turn until new progress arrives", () => {
  const first = startObservation("turn-1");
  first.snapshot([commentary(18, "Preparing the isolated worktree")]);
  first.stop();

  const next = startObservation("turn-2", first.activity);
  next.snapshot([], "turn-1");
  next.snapshot([
    commentary(19, "Old progress", { runId: "turn-1" }),
    commentary(20, "Still typing", { runId: "turn-2", status: "running" }),
  ]);
  next.fail();
  assert.equal(next.activity.text, "Preparing the isolated worktree");
  assert.equal(next.progress, null);

  next.change(tool(3, { fileRead: { path: "task.ts" } }, { runId: "turn-2" }));
  assert.equal(next.activity.text, "Reading the test file");
  first.change(commentary(21, "Late progress from the old Turn"));
  assert.equal(first.stopped, true);
  assert.equal(first.activity.text, "Preparing the isolated worktree");
  next.stop();
});

test("ignores older projections and never restores an earlier action", () => {
  const observation = startObservation("turn-1");
  const newest = commentary(10, "Review complete", { version: "12" });
  observation.change(newest);
  observation.snapshot([
    commentary(8, "Earlier progress", { version: "15" }),
    { ...newest, version: "11", textBody: { text: "Stale text" } },
  ]);
  assert.equal(observation.activity.text, "Review complete");
  observation.change({ ...newest, version: "13", textBody: { text: "Review complete on Mac" } });
  assert.equal(observation.activity.text, "Review complete on Mac");
  observation.stop();
});

test("omits progress when a checklist contains only finished or pending steps", () => {
  const observation = startObservation("turn-1");
  observation.snapshot([
    checklist(2, [{ text: "Hidden old step", status: "TODO_STATUS_IN_PROGRESS" }]),
    checklist(3, [
      { text: "Done", status: "TODO_STATUS_COMPLETED" },
      { text: "Pending", status: "TODO_STATUS_PENDING" },
    ]),
    commentary(4, "Final answer", { agentItem: { item: { assistantText: { phase: "ASSISTANT_PHASE_FINAL" } } } }),
  ]);
  assert.equal(observation.activity, null);
  observation.stop();
});

test("keeps the task row's completed result available while the next Turn works", () => {
  const thread = { id: "thread", title: "Review task" };
  const project = (status, runId, reply, previousResultSummary) => buildHomeTaskPeekData({
    thread: {
      ...thread,
      progress: { runId },
      preview: { currentRun: { runId, reply: { excerpt: reply } } },
    },
    status,
    handoffs: [],
    inboxItems: [],
    previousResultSummary,
  });
  const prior = project("done", "turn-1", "**Review completed**");
  const current = project("running", "turn-2", "An unfinished current reply", prior.lastResultSummary);
  assert.equal(current.lastResultSummary, "Review completed");
  assert.equal(current.summary, "");
  assert.equal(project("running", "turn-3", "Another unfinished reply").lastResultSummary, undefined);
  assert.equal(project("done", "turn-2", "New result", prior.lastResultSummary).lastResultSummary, "New result");
});

test("can seed a first open from a saved report already in the task list", () => {
  const peek = buildHomeTaskPeekData({
    thread: { id: "thread", progress: { runId: "turn-2" } },
    status: "running",
    handoffs: [
      { taskThreadId: "other", lastRun: { report: { excerpt: "Other task" } } },
      { taskThreadId: "thread", lastRun: { runId: "turn-1", report: { excerpt: "**Saved result**" } } },
    ],
    inboxItems: [],
  });
  assert.equal(peek.lastResultSummary, "Saved result");
});

test("reads existing conversation data synchronously and rejects stale cached tool versions", () => {
  const read = tool(5, { fileRead: { path: "app.ts" } });
  const workbench = {
    peekLoadedThread() {
      return { store: {
        thread: { id: "thread" },
        messages: [{ ...read, status: "completed", version: "6" }, commentary(4, "Checking the application")],
        runs: [],
      } };
    },
    peekPrefetchedSnapshot() {
      return { thread: { id: "thread" }, messages: [read], runs: [] };
    },
  };
  const cached = peekCachedHomeTaskProgress(workbench, "thread", "turn-1", () => "Reading app.ts");
  assert.equal(cached.activity.text, "Checking the application");

  const live = startObservation("turn-1", seedHomeTaskPeekActivity(null, cached.activity));
  live.snapshot([]);
  assert.equal(live.activity.text, "Checking the application");
  live.change(commentary(3, "Older update"));
  assert.equal(live.activity.text, "Checking the application");
  live.change(commentary(7, "New update"));
  assert.equal(live.activity.text, "New update");
  assert.equal(seedHomeTaskPeekActivity(live.activity, cached.activity).text, "New update");
  live.stop();
});

test("falls back to a cached completed reply while the current Turn has no progress", () => {
  const cached = peekCachedHomeTaskProgress({
    peekLoadedThread: () => null,
    peekPrefetchedSnapshot: () => ({
      thread: { id: "thread" },
      runs: [{ run: { id: "turn-1", state: "completed" } }],
      messages: [
        commentary(2, "Previous completed result", {
          agentItem: { item: { assistantText: { phase: "ASSISTANT_PHASE_FINAL" } } },
        }),
        commentary(3, "An unfinished reply", { runId: "turn-2", status: "running" }),
      ],
    }),
  }, "thread", "turn-2", () => undefined);
  assert.equal(cached.activity, null);
  assert.equal(cached.resultSummary, "Previous completed result");
});
