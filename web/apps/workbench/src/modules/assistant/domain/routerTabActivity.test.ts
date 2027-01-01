import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const AGENT_CONTRACT_STUB_URL =
  "data:text/javascript,export function resolveThreadExecutionStatus(thread){return thread.status;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "../../agent/contract") return { url: AGENT_CONTRACT_STUB_URL, shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = `${new URL(specifier, context.parentURL).href}.ts`;
      if (existsSync(fileURLToPath(url))) return { url: pathToFileURL(fileURLToPath(url)).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { resolveRouterTabActivities } = await import("./routerTabActivity.ts");

function activity(pendingQuestions: Record<string, boolean>) {
  const handoff = { handoffId: "h1", taskThreadId: "task-1", phase: "escalated", updatedAt: "2026-04-20T10:00:00.000Z" };
  return resolveRouterTabActivities(
    {
      agent: { routers: [{ routerConversationId: "router-main" }] },
      routerViews: { "router-main": { handoffs: [handoff] } },
      selectedRouterConversationId: "router-main",
    } as never,
    { runActivity: {}, pendingQuestions } as never,
    { byId: new Map([["task-1", { id: "task-1", status: "waiting" }]]), sections: { active: { loaded: true, cursor: "" } } } as never,
    { synced: false, computers: [] } as never,
    [],
  )["router-main"];
}

describe("resolveRouterTabActivities", () => {
  it("does not mark a tab as waiting for a Task that merely stopped for the owner", () => {
    assert.equal(activity({}), undefined);
  });

  it("marks a tab as waiting while the Needs you list holds an item of it", () => {
    assert.equal(activity({ "router-main": true }), "waiting");
  });
});
