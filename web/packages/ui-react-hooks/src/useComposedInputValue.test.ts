import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createComposedInputMachine } from "./useComposedInputValue.ts";

describe("createComposedInputMachine (useComposedInputValue state machine)", () => {
  it("keeps newly committed Chinese text while async parent value is still stale", () => {
    const commits: string[] = [];
    const machine = createComposedInputMachine({
      initialValue: "hello",
      onCommit: (next) => commits.push(next)
    });

    // Compose and commit "hello中"
    machine.handleCompositionStart();
    machine.handleChange("hello zh");
    assert.deepEqual(commits, []);
    assert.equal(machine.getState().value, "hello zh");
    assert.equal(machine.getState().isComposing, true);

    machine.handleCompositionEnd("hello中");
    assert.deepEqual(commits, ["hello中"]);
    assert.equal(machine.getState().value, "hello中");
    assert.equal(machine.getState().isComposing, false);

    // First React effect pass after compositionend while async Valtio store still holds "hello"
    machine.syncExternalValue("hello");
    assert.equal(
      machine.getState().value,
      "hello中",
      "must not revert localValue to stale parent value while awaiting async confirmation"
    );

    // Async parent store finally flushes "hello中"
    machine.syncExternalValue("hello中");
    assert.equal(machine.getState().value, "hello中");
    assert.deepEqual(commits, ["hello中"]);
  });

  it("handles rapid consecutive commits before async parent flushes and syncs genuine external reset", () => {
    const commits: string[] = [];
    const machine = createComposedInputMachine({
      initialValue: "",
      onCommit: (next) => commits.push(next)
    });

    machine.handleChange("a");
    machine.handleChange("ab");
    assert.deepEqual(commits, ["a", "ab"]);

    // Parent value still stale on initial effect
    machine.syncExternalValue("");
    assert.equal(machine.getState().value, "ab");

    // Parent flushes first commit "a" -> must keep localValue at "ab"
    machine.syncExternalValue("a");
    assert.equal(machine.getState().value, "ab");

    // Parent flushes second commit "ab"
    machine.syncExternalValue("ab");
    assert.equal(machine.getState().value, "ab");

    // External active reset (e.g., switching record or clicking Reset) overwrites localValue
    machine.syncExternalValue("external-reset");
    assert.equal(machine.getState().value, "external-reset");
  });

  it("adopts external reset arriving while another commit is in flight", () => {
    const commits: string[] = [];
    const machine = createComposedInputMachine({
      initialValue: "old",
      onCommit: (next) => commits.push(next)
    });

    machine.handleChange("old-edit");
    assert.equal(machine.getState().value, "old-edit");

    // Before "old-edit" comes back, parent switches to a completely different record
    machine.syncExternalValue("other-record");
    assert.equal(machine.getState().value, "other-record");
  });

  it("does not double-commit when blur fires immediately before compositionend", () => {
    const commits: string[] = [];
    const timers: Array<{ fn: () => void; cancelled: boolean }> = [];
    let domValue = "zh";

    const machine = createComposedInputMachine({
      initialValue: "",
      onCommit: (next) => commits.push(next),
      scheduleTimer: (fn) => {
        const handle = { fn, cancelled: false };
        timers.push(handle);
        return handle as unknown as ReturnType<typeof setTimeout>;
      },
      cancelTimer: (timer) => {
        (timer as unknown as { cancelled: boolean }).cancelled = true;
      }
    });

    machine.handleCompositionStart();
    machine.handleChange("zh");
    // Browser fires blur before compositionend
    machine.handleBlur(() => domValue);
    assert.deepEqual(
      commits,
      [],
      "blur during active composition must wait for trailing compositionend"
    );

    // compositionend arrives with finalized text "中"
    domValue = "中";
    machine.handleCompositionEnd(domValue);
    assert.deepEqual(commits, ["中"]);
    assert.equal(machine.getState().isComposing, false);
    assert.equal(machine.getState().value, "中");

    // Running any scheduled timer must be a no-op
    for (const t of timers) {
      if (!t.cancelled) t.fn();
    }
    assert.deepEqual(commits, ["中"]);
  });

  it("commits once via blur fallback timer if compositionend never fires", () => {
    const commits: string[] = [];
    const timers: Array<{ fn: () => void; cancelled: boolean }> = [];
    const domValue = "zh";

    const machine = createComposedInputMachine({
      initialValue: "",
      onCommit: (next) => commits.push(next),
      scheduleTimer: (fn) => {
        const handle = { fn, cancelled: false };
        timers.push(handle);
        return handle as unknown as ReturnType<typeof setTimeout>;
      },
      cancelTimer: (timer) => {
        (timer as unknown as { cancelled: boolean }).cancelled = true;
      }
    });

    machine.handleCompositionStart();
    machine.handleChange("zh");
    machine.handleBlur(() => domValue);
    assert.deepEqual(commits, []);

    for (const t of timers) {
      if (!t.cancelled) t.fn();
    }
    assert.deepEqual(commits, ["zh"]);
    assert.equal(machine.getState().isComposing, false);
  });

  it("deduplicates Safari trailing onChange after compositionend and applies normalize only on commit", () => {
    const commits: string[] = [];
    const limit5 = (s: string) => Array.from(s).slice(0, 5).join("");
    const machine = createComposedInputMachine({
      initialValue: "1234",
      normalize: limit5,
      onCommit: (next) => commits.push(next)
    });

    machine.handleCompositionStart();
    // Preedit exceeds 5 chars -> must NOT be truncated mid-composition
    machine.handleChange("1234zhongwen");
    assert.equal(machine.getState().value, "1234zhongwen");
    assert.deepEqual(commits, []);

    // Commit clamps cleanly to 5 chars
    machine.handleCompositionEnd("1234中文");
    assert.equal(machine.getState().value, "1234中");
    assert.deepEqual(commits, ["1234中"]);

    // Safari trailing onChange with same finalized value must not double-commit
    machine.handleChange("1234中文");
    assert.deepEqual(commits, ["1234中"]);
  });

  it("discards stale composition draft when parent externally resets or switches record mid-composition", () => {
    const commits: string[] = [];
    const machine = createComposedInputMachine({
      initialValue: "record-A",
      onCommit: (next) => commits.push(next)
    });

    machine.handleCompositionStart();
    machine.handleChange("record-A zhong");
    // Parent switches to record-B (or resets to "") mid-composition
    machine.syncExternalValue("record-B");
    assert.equal(
      machine.getState().value,
      "record-A zhong",
      "must not clobber active preedit mid-composition"
    );

    // When composition ends, must adopt record-B and NOT overwrite it with old draft
    machine.handleCompositionEnd("record-A 中");
    assert.equal(machine.getState().value, "record-B");
    assert.equal(machine.getState().isComposing, false);
    assert.deepEqual(commits, []);
  });

  it("discards stale composition draft on blur fallback after mid-composition external reset", () => {
    const commits: string[] = [];
    const timers: Array<{ fn: () => void; cancelled: boolean }> = [];
    const machine = createComposedInputMachine({
      initialValue: "draft-1",
      onCommit: (next) => commits.push(next),
      scheduleTimer: (fn) => {
        const handle = { fn, cancelled: false };
        timers.push(handle);
        return handle as unknown as ReturnType<typeof setTimeout>;
      },
      cancelTimer: (timer) => {
        (timer as unknown as { cancelled: boolean }).cancelled = true;
      }
    });

    machine.handleCompositionStart();
    machine.handleChange("draft-1 nihao");
    machine.syncExternalValue("");
    machine.handleBlur(() => "draft-1 nihao");

    for (const t of timers) {
      if (!t.cancelled) t.fn();
    }
    assert.equal(machine.getState().value, "");
    assert.equal(machine.getState().isComposing, false);
    assert.deepEqual(commits, []);
  });
});
