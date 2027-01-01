import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { AgentHandoff, HandoffListSnapshot, HandoffScope, RouterRunTaskLink } from "../contract.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const candidate = `${new URL(specifier, context.parentURL).href}.ts`;
      if (existsSync(fileURLToPath(candidate))) return { url: candidate, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { HandoffListService } = await import("./handoffs-service.ts");

const work = (task: string, updatedAt: string, title = task) =>
  ({ handoffId: `h-${task}`, routerConversationId: "router", taskThreadId: task, title, updatedAt }) as unknown as AgentHandoff;
const link = (run: string, task: string, relation: "dispatch" | "report" = "dispatch") =>
  ({ routerConversationId: "router", routerRunId: run, taskThreadId: task, handoffId: `h-${task}`, relation }) as RouterRunTaskLink;
const read = (handoffs: AgentHandoff[], runLinks: RouterRunTaskLink[] = []): HandoffListSnapshot => ({ handoffs, runLinks });

function create(answer: (scope: HandoffScope) => HandoffListSnapshot | Promise<HandoffListSnapshot> = () => read([])) {
  const scopes: Array<{ runIds: string[]; taskThreadIds: string[] }> = [];
  const service = new HandoffListService({
    async listSnapshot(_id, scope) {
      scopes.push({ runIds: [...scope.runIds ?? []], taskThreadIds: [...scope.taskThreadIds ?? []] });
      return await answer(scope) as { handoffs: AgentHandoff[]; runLinks: RouterRunTaskLink[] };
    },
    get: async () => null,
    locate: async () => null,
  });
  service.select("router");
  return { service, scopes };
}

describe("HandoffListService", () => {
  it("counts a Run as read only when it had completed before the read started", async () => {
    let completed: string[] = [];
    const { service } = create(() => {
      completed = ["run-1"];
      return read([]);
    });
    service.merge("router", { runIds: ["run-1", "run-2"] }, read([]), ["run-2"]);
    assert.deepEqual(service.snapshot("router").readRunIds, ["run-2"]);
    service.invalidate("router", { runIds: ["run-1"] });
    await service.refresh("router", () => completed);
    assert.deepEqual(service.snapshot("router").readRunIds, ["run-2"]);
    service.invalidate("router", { runIds: ["run-1"] });
    await service.refresh("router", () => completed);
    assert.deepEqual(service.snapshot("router").readRunIds, ["run-2", "run-1"]);
  });

  it("replaces only what a read covered and keeps the rest of the conversation", async () => {
    const { service, scopes } = create(() => read(
      [work("b", "2026-12-03T00:00:00Z", "B again")],
      [link("run-2", "b", "report")],
    ));
    service.merge("router", { runIds: ["run-1", "run-2"] }, read(
      [work("a", "2026-12-01T00:00:00Z"), work("b", "2026-12-02T00:00:00Z")],
      [link("run-1", "a"), link("run-2", "b")],
    ));
    service.invalidate("router", { runIds: ["run-2"] });
    await service.refresh("router");
    assert.deepEqual(scopes, [{ runIds: ["run-2"], taskThreadIds: [] }]);
    assert.deepEqual(service.store.handoffs.map(({ title }) => title), ["B again", "a"]);
    assert.deepEqual(service.store.runLinks.map((item) => [item.routerRunId, item.relation]), [["run-1", "dispatch"], ["run-2", "report"]]);
  });

  it("drops a Task that another Router took over", async () => {
    const { service } = create(() => read([], [link("run-1", "a")]));
    service.merge("router", { runIds: ["run-1"] }, read([work("a", "2026-12-01T00:00:00Z")], [link("run-1", "a")]));
    service.invalidate("router", { runIds: ["run-1"] });
    await service.refresh("router");
    assert.deepEqual(service.store.handoffs, []);
  });

  it("does not let a late response replace a newer handoff", () => {
    const { service } = create();
    service.merge("router", {}, read([work("a", "2026-12-02T00:00:00Z", "new")]));
    service.merge("router", {}, read([work("a", "2026-12-01T00:00:00Z", "old")]));
    assert.equal(service.store.handoffs[0]?.title, "new");
  });

  it("asks the server for nothing when nothing changed", async () => {
    const { service, scopes } = create();
    await service.refresh("router");
    service.merge("router", { runIds: ["run-1"] }, read([work("a", "2026-12-01T00:00:00Z")]));
    assert.equal(service.request("router", { runIds: ["run-1"], taskThreadIds: ["a"] }), false);
    await service.refresh("router");
    assert.deepEqual(scopes, []);
  });

  it("keeps a failed scope and the loaded handoffs, and reads the scope again next time", async () => {
    let failing = true;
    const { service, scopes } = create(() => {
      if (failing) throw new Error("unavailable");
      return read([work("b", "2026-12-02T00:00:00Z")]);
    });
    service.merge("router", {}, read([work("a", "2026-12-01T00:00:00Z")]));
    service.invalidate("router", { taskThreadIds: ["b"] });
    await service.refresh("router");
    assert.equal(service.stale("router"), true);
    assert.deepEqual(service.store.handoffs.map((item) => item.taskThreadId), ["a"]);
    failing = false;
    await service.refresh("router");
    assert.equal(service.stale("router"), false);
    assert.deepEqual(scopes, [{ runIds: [], taskThreadIds: ["b"] }, { runIds: [], taskThreadIds: ["b"] }]);
    assert.deepEqual(service.store.handoffs.map((item) => item.taskThreadId), ["b", "a"]);
  });

  it("reads again when the same Task changes during a read, and splits large scopes", async () => {
    const first = Promise.withResolvers<HandoffListSnapshot>();
    let calls = 0;
    const { service, scopes } = create(() => (calls++ === 0 ? first.promise : read([])));
    service.invalidate("router", { taskThreadIds: ["a"] });
    const refresh = service.refresh("router");
    service.invalidate("router", { taskThreadIds: ["a", ...Array.from({ length: 120 }, (_, i) => `t${i}`)] });
    first.resolve(read([]));
    await refresh;
    assert.deepEqual(scopes.map((scope) => scope.taskThreadIds.length), [1, 100, 21]);
    assert.equal(scopes[1]?.taskThreadIds[0], "a");
  });

  it("applies a background read to its own conversation, not to the one on screen", async () => {
    const { service } = create(() => read([work("x", "2026-12-01T00:00:00Z")]));
    service.invalidate("other", { taskThreadIds: ["x"] });
    await service.refresh("other");
    assert.deepEqual(service.store.handoffs, []);
    service.select("other");
    assert.equal(service.store.handoffs.length, 1);
  });
});
