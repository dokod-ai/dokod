import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const {
  EMPTY_CONVERSATION_MATTER_ATTRIBUTION,
  MatterAttributionTracker,
} = await import("./matterAttributionState.ts");

describe("MatterAttributionTracker", () => {
  it("applies fresh attribution, rejects stale out-of-order responses, and clears deleted entries on replaceMissing", () => {
    const tracker = new MatterAttributionTracker();

    // 1. Initial load at seq=1.
    const s1 = tracker.apply(
      EMPTY_CONVERSATION_MATTER_ATTRIBUTION,
      {
        matters: [
          { id: "mat_a", title: "Alpha" },
          { id: "mat_b", title: "Beta" },
        ],
        inputMattersByInputId: { in_1: ["mat_a"] },
        runMattersByRunId: { r_1: ["mat_a"] },
        taskMatterByThreadId: { t_1: "mat_a", t_2: "mat_b" },
      },
      { seq: 1 },
    );
    assert.deepEqual(s1.byTaskThreadId, { t_1: "mat_a", t_2: "mat_b" });
    assert.deepEqual(s1.byInputId, { in_1: ["mat_a"] });

    // 2. Newer refresh at seq=3: mat_b deleted, t_1 renamed/merged into mat_c, in_1 now multi-Matter.
    const s2 = tracker.apply(
      s1,
      {
        matters: [
          { id: "mat_c", title: "Gamma" },
          { id: "mat_d", title: "Delta" },
        ],
        inputMattersByInputId: { in_1: ["mat_c", "mat_d"] },
        runMattersByRunId: {},
        taskMatterByThreadId: { t_1: "mat_c" },
      },
      {
        seq: 3,
        queriedInputIds: ["in_1"],
        queriedRunIds: ["r_1"],
        queriedTaskThreadIds: ["t_1", "t_2"],
        replaceMissing: true,
      },
    );
    assert.deepEqual(s2.byTaskThreadId, { t_1: "mat_c" }, "deleted Matter attribution for t_2 must be cleared");
    assert.deepEqual(s2.byInputId, { in_1: ["mat_c", "mat_d"] });
    assert.deepEqual(s2.byRunId, {}, "cleared run attribution must be deleted");
    assert.equal(s2.refsById.mat_c?.title, "Gamma");

    // 3. Stale response from seq=2 arrives late: must NEVER overwrite seq=3 entries.
    const s3 = tracker.apply(
      s2,
      {
        matters: [{ id: "mat_c", title: "Old Gamma" }],
        inputMattersByInputId: { in_1: ["mat_a"] },
        runMattersByRunId: { r_1: ["mat_a"] },
        taskMatterByThreadId: { t_1: "mat_a", t_2: "mat_b" },
      },
      {
        seq: 2,
        queriedInputIds: ["in_1"],
        queriedRunIds: ["r_1"],
        queriedTaskThreadIds: ["t_1", "t_2"],
        replaceMissing: true,
      },
    );
    assert.equal(s3, s2, "stale response must leave attribution reference unchanged");
    assert.deepEqual(s3.byTaskThreadId, { t_1: "mat_c" });
    assert.deepEqual(s3.byInputId, { in_1: ["mat_c", "mat_d"] });
    assert.equal(s3.refsById.mat_c?.title, "Gamma");
  });
});
