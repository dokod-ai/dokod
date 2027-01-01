import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveBubbleMatterRefs,
  resolveTaskMatterDisplay,
} from "../../modules/assistant/domain/bubbleMatter.ts";

test("resolveTaskMatterDisplay uses icon-only when Matter and Task share the same title", () => {
  const same = resolveTaskMatterDisplay(
    { id: "mat_1", title: "  Fix   Login Bug " },
    "fix login bug",
  );
  assert.deepEqual(same, {
    mode: "icon-only",
    matter: { id: "mat_1", title: "  Fix   Login Bug " },
  });

  const untitled = resolveTaskMatterDisplay({ id: "mat_2", title: "   " }, "Any task");
  assert.deepEqual(untitled, {
    mode: "icon-only",
    matter: { id: "mat_2", title: "   " },
  });
});

test("resolveTaskMatterDisplay uses breadcrumb when Matter title differs from Task title", () => {
  const diff = resolveTaskMatterDisplay(
    { id: "mat_1", title: "OAuth 掉态排查" },
    "增加 Cookie 宽限窗口",
  );
  assert.deepEqual(diff, {
    mode: "breadcrumb",
    matter: { id: "mat_1", title: "OAuth 掉态排查" },
  });

  assert.equal(resolveTaskMatterDisplay(null, "Any task"), null);
});

test("resolveBubbleMatterRefs deduplicates, preserves order, and excludes focused Matter", () => {
  const titles: Record<string, string> = {
    mat_a: "修登录",
    mat_b: "写周报",
    mat_c: "上线观测",
  };
  assert.deepEqual(
    resolveBubbleMatterRefs(["mat_a", "mat_b", "mat_a", "mat_missing", "mat_c"], (id) => titles[id]),
    [
      { id: "mat_a", title: "修登录" },
      { id: "mat_b", title: "写周报" },
      { id: "mat_c", title: "上线观测" },
    ],
  );
  assert.deepEqual(
    resolveBubbleMatterRefs(["mat_a", "mat_b"], (id) => titles[id], "mat_a"),
    [{ id: "mat_b", title: "写周报" }],
  );
});
