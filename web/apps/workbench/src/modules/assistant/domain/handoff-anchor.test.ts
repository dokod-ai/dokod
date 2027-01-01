import assert from "node:assert/strict";
import { it } from "node:test";
import { lastDispatchedComputerId } from "./handoff-anchor.ts";

const link = (taskThreadId: string, createdAt?: string, relation: "dispatch" | "report" = "dispatch") =>
  ({ taskThreadId, relation, ...(createdAt ? { createdAt } : {}) });
const handoff = (taskThreadId: string, workspaceComputerId: string) =>
  ({ taskThreadId, target: { workspaceComputerId, cwd: "", baseCwd: "" } });

it("takes the computer of the latest dispatch by time, including work continued in an older Task", () => {
  const handoffs = [handoff("old", "mac"), handoff("new", "cloud")];
  const links = [
    link("old", "2026-12-22T10:00:00.5Z"),
    link("new", "2026-12-22T09:00:00Z"),
    link("new", "2026-12-22T11:00:00Z", "report"),
  ];
  assert.equal(lastDispatchedComputerId(links, handoffs, new Map()), "mac");
  assert.equal(lastDispatchedComputerId([...links, link("new", "2026-12-22T10:00:01Z")], handoffs, new Map()), "cloud");
});

it("prefers the Task's current computer and reports unknown instead of guessing an older Task", () => {
  const links = [link("old", "2026-12-22T09:00:00Z"), link("new", "2026-12-22T10:00:00Z")];
  assert.equal(
    lastDispatchedComputerId(links, [handoff("new", "mac")], new Map([["new", { workspaceComputerId: "cloud" }]])),
    "cloud",
  );
  assert.equal(lastDispatchedComputerId(links, [handoff("old", "mac")], new Map()), "");
  assert.equal(lastDispatchedComputerId([link("new")], [handoff("new", "mac")], new Map()), "");
  assert.equal(lastDispatchedComputerId([], [handoff("new", "mac")], new Map()), "");
});
