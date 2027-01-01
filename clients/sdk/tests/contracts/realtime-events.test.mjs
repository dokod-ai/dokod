import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { AgentRealtime } from "@dokod/sdk";

// Server records what its publish path puts on the wire for every declared
// realtime event and mirrors those samples into contracts/server/realtime-events/.
// Reading those snapshots here proves the SDK reads exactly what Server sends.
const samples = new URL("../../../../contracts/server/realtime-events/", import.meta.url);
const at = "2026-12-02T08:00:00Z";
const workAt = "2026-12-02T07:50:00Z";
const hints = {
  "dokod.thread.conversation.delta": { threadId: "session-observed", messageId: "message-1", runId: "turn-1", kind: "KIND_ASSISTANT_TEXT", offset: 0, text: "你😀" },
  "dokod.thread.changed": [{
    threadId: "session-1",
    version: "1",
    currentRunState: "running",
    progress: { section: "working", state: "running", runId: "turn-1", canMarkDone: true, canUnmarkDone: false, lastActivityAt: at, runStartedAt: at, workStartedAt: workAt, runSettledAt: at, todoProgress: { completedSteps: 0, totalSteps: 2 } },
    threadState: { id: "session-1", agentComputerId: "computer-1", workspaceComputerId: "workspace-1", agentKey: "codex", status: "open", createdAt: at, title: "Deploy worker", origin: "task", pinned: true, latestRunModel: { runSequence: "7", model: "used-model", modelSourceId: "used-source", reasoningEffort: "high", reportedModel: "used-model-1" } },
  }, {
    threadId: "session-1",
    version: "2",
    threadState: { id: "session-1", agentComputerId: "computer-1", workspaceComputerId: "workspace-1", agentKey: "codex", status: "open", createdAt: at, title: "Deploy worker", origin: "task", pinned: false },
  }],
  "dokod.task.subtask.changed": { childThreadId: "worker-child-1" },
  "dokod.thread.run.outputs.changed": { threadId: "session-1", runId: "turn-1" },
  "dokod.router.state.changed": [
    { resource: "handoffs", routerConversationId: "router-1", runId: "router-run-1", taskThreadId: "session-1" },
    { resource: "replies", routerConversationId: "router-1", replyId: "reply-1", guestThreadId: "guest-1" },
    { resource: "pending_items" },
    { resource: "current", initialProfile: true },
  ],
  "dokod.inbox.changed": {},
  "dokod.assistant.matter.changed": { matterId: "mat_1" },
  "dokod.account_skill.changed": {},
  "dokod.github_connection.changed": {},
  "dokod.automation.run.changed": { runId: "run-1", automationId: "automation-1", state: "failed", reason: "turn_failed", threadId: "session-1", changedAt: at },
  "dokod.workspace.git_summary.changed": [
    {
      computerId: "workspace-1",
      dir: ".dokod/worktrees/wt-1/web",
      summary: {
        repoRoot: ".dokod/worktrees/wt-1",
        branch: "feat/diff",
        headOid: "0123456789abcdef",
        baseRef: "origin/main",
        branchFiles: 3,
        branchAdditions: 42,
        branchDeletions: 7,
        workingTreeFiles: 1,
        workingTreeAdditions: 5,
        workingTreeDeletions: 2,
        observedAt: at,
      },
    },
    {
      computerId: "workspace-1",
      dir: ".dokod/worktrees/wt-1/web",
    },
  ],
  "dokod.task.pull_requests.changed": { threadId: "session-1" },
  "dokod.agent.usage_limits.changed": { computerId: "computer-1", agentKey: "codex" },
  "dokod.browser.tabs.changed": {},
  "dokod.computer.changed": { computerId: "computer-1" },
  "dokod.memory.changed": { revision: 7, source: "agent_thread", threadId: "session-1", runId: "turn-1" },
  "dokod.memory.edit.changed": { editId: "med-1", scope: "personal", status: "completed", revision: 8 },
};
const streams = new Set(["dokod.thread.conversation.changed"]);

async function connect() {
  const handlers = new Map(), changes = [], recoveries = [];
  let changed, ready;
  const delivered = new Promise((resolve) => { changed = resolve; });
  const service = new AgentRealtime(
    { endpoint: async () => ({ url: "wss://realtime.example/socket", tenantId: "tenant" }) },
    "account",
    "page",
    () => ({
      on(name, handler) { handlers.set(name, handler); return () => handlers.delete(name); },
      onStateChange: () => () => {},
      onReadyChange(handler) { ready = handler; return () => { ready = undefined; }; },
      async connect() {},
      close() {},
    }),
  );
  return { service, handlers, changes, recoveries, delivered, ready: (value) => ready(value), start: () => service.start((value) => { changes.push(...value); changed(); }, (id) => recoveries.push(id), () => {}) };
}

test("every event Server records is read by the SDK as Server meant it", async (t) => {
  const names = (await readdir(samples)).filter((file) => file.endsWith(".json")).map((file) => file.slice(0, -".json".length)).sort();
  assert.deepEqual(names, [...Object.keys(hints), ...streams].sort(), "an event without an SDK expectation, or an expectation without a sample");
  for (const name of names) {
    const sample = JSON.parse(await readFile(new URL(`${name}.json`, samples), "utf8"));
    const delivery = { tenant_id: "tenant", user_id: "account", device_id: "page", scope: sample.scope };
    const live = await connect();
    t.after(() => live.service.dispose());
    if (streams.has(name)) {
      live.start();
      await new Promise((resolve) => setImmediate(resolve));
      for (const payload of sample.payloads) live.handlers.get(name)({ ...payload, _wsDelivery: delivery });
      await live.delivered;
      for (let turn = 0; turn < 500 && live.recoveries.length === 0; turn++) await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(
        live.changes.map((page) => ({
          threadId: page.threadId,
          afterCursor: page.afterCursor,
          throughCursor: page.throughCursor,
          hasMore: page.hasMore,
          changes: page.changes.map((change) => [
            change.cursor,
            change.kind,
            change.message?.id,
            change.message?.textBody?.text,
          ]),
        })),
        [{
          threadId: "session-observed",
          afterCursor: "0",
          throughCursor: "1",
          hasMore: false,
          changes: [["1", "message", "message-1", "hello"]],
        }],
      );
      // The second change was too large to push: the page reads it back.
      assert.deepEqual(live.recoveries, ["session-observed"]);
      continue;
    }
    const applied = [], rereads = [];
    live.service.on(name, { apply: (value) => applied.push(value), reread: () => rereads.push(name) });
    live.start();
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(live.handlers.get(name), `${name} has no SDK reader`);
    for (const payload of sample.payloads) live.handlers.get(name)({ ...payload, _wsDelivery: delivery });
    assert.deepEqual(rereads, [], `${name} sample was not readable`);
    const expected = Array.isArray(hints[name]) ? hints[name] : [hints[name]];
    assert.deepEqual(applied, expected, name);
  }
});

