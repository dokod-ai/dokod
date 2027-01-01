import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { TaskArchiveUndoLedger } from "./taskArchiveUndo.ts";

describe("TaskArchiveUndoLedger", () => {
  it("preserves pinnedBefore when keyboard undo fires before closeThread settles", () => {
    const ledger = new TaskArchiveUndoLedger();
    const opId = ledger.recordArchiveStart(["task-1"], (id) => id === "task-1");

    // Keyboard Z / Cmd+Z triggers while closeThread("task-1") is still in-flight.
    const toRepin = ledger.consumeUndoPinnedIds(["task-1"]);
    assert.deepEqual(toRepin, ["task-1"]);

    // When the in-flight closeThread eventually resolves, it must not surface a stale archived toast.
    const stillArchived = ledger.settleArchiveResult(opId, ["task-1"], new Set(["task-1"]));
    assert.deepEqual(stillArchived, []);
  });

  it("isolates per-task snapshots across concurrent overlapping archives", () => {
    const ledger = new TaskArchiveUndoLedger();
    const opA = ledger.recordArchiveStart(["task-a"], () => true);
    const opB = ledger.recordArchiveStart(["task-b"], () => false);

    assert.deepEqual(ledger.settleArchiveResult(opB, ["task-b"], new Set(["task-b"])), ["task-b"]);
    assert.deepEqual(ledger.settleArchiveResult(opA, ["task-a"], new Set(["task-a"])), ["task-a"]);

    // Undoing task-a via Toast restores its Pin without disturbing task-b.
    assert.deepEqual(ledger.consumeUndoPinnedIds(["task-a"], opA), ["task-a"]);
    // Undoing task-b via keyboard does not re-pin task-b.
    assert.deepEqual(ledger.consumeUndoPinnedIds(["task-b"]), []);
  });

  it("never re-pins on manual restore from archived history", () => {
    const ledger = new TaskArchiveUndoLedger();
    const opId = ledger.recordArchiveStart(["task-1"], () => true);
    assert.deepEqual(ledger.settleArchiveResult(opId, ["task-1"], new Set(["task-1"])), ["task-1"]);

    // Manual restore clears the undo snapshot without re-pinning.
    ledger.clear(["task-1"]);
    assert.deepEqual(ledger.consumeUndoPinnedIds(["task-1"]), []);
  });

  it("clears failed archive snapshots without touching a newer operation for the same task", () => {
    const ledger = new TaskArchiveUndoLedger();
    const op1 = ledger.recordArchiveStart(["task-1"], () => false);
    const op2 = ledger.recordArchiveStart(["task-1"], () => true);

    // op1 failed later; it must not clear op2's snapshot.
    assert.deepEqual(ledger.settleArchiveResult(op1, ["task-1"], new Set()), []);
    assert.deepEqual(ledger.consumeUndoPinnedIds(["task-1"], op2), ["task-1"]);
  });
});
