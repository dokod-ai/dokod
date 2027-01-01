import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  findTextMatchRanges,
  paintHighlightLayer,
  SEARCH_MATCH_ACTIVE_NAME,
  SEARCH_MATCH_NAME,
} from "./paintMatches.ts";

describe("findTextMatchRanges (Unicode-safe UTF-16 offset mapping)", () => {
  it("never produces out-of-bounds offsets on Unicode case expansion such as Turkish dotted I (İi)", () => {
    const source = "İi";
    const ranges = findTextMatchRanges(source, ["i"]);
    assert.ok(ranges.length >= 2);
    for (const [start, end] of ranges) {
      assert.ok(start >= 0 && start < end && end <= source.length, `out of bounds: [${start}, ${end}] for len ${source.length}`);
    }
    assert.deepEqual(ranges, [
      [0, 1],
      [1, 2],
    ]);
  });

  it("maps multi-character matches after case-expanding code points back to exact source offsets", () => {
    const source = "İnfo: İi item";
    const ranges = findTextMatchRanges(source, ["item"]);
    assert.deepEqual(ranges, [[9, 13]]);
    assert.equal(source.slice(ranges[0]![0], ranges[0]![1]), "item");
  });

  it("preserves surrogate pairs (emoji) without splitting UTF-16 units", () => {
    const source = "🚀AlphaBeta";
    const ranges = findTextMatchRanges(source, ["alpha", "beta"]);
    assert.deepEqual(ranges, [
      [2, 7],
      [7, 11],
    ]);
    assert.equal(source.slice(2, 7), "Alpha");
    assert.equal(source.slice(7, 11), "Beta");
  });

  it("handles empty inputs and ASCII fast path accurately", () => {
    assert.deepEqual(findTextMatchRanges("", ["abc"]), []);
    assert.deepEqual(findTextMatchRanges("hello", []), []);
    assert.deepEqual(findTextMatchRanges("Hello hello", ["HELLO"]), [
      [0, 5],
      [6, 11],
    ]);
  });

  it("matches context-sensitive same-length lowercase forms such as Greek final sigma (ΟΣ / ος)", () => {
    const source = "Greek ΟΣ token";
    const ranges = findTextMatchRanges(source, ["ος"]);
    assert.deepEqual(ranges, [[6, 8]]);
    assert.equal(source.slice(6, 8), "ΟΣ");
  });

  it("keeps split-pane highlight layers isolated so closing one preserves the other", () => {
    const prevCSS = (globalThis as Record<string, unknown>).CSS;
    const prevHighlight = (globalThis as Record<string, unknown>).Highlight;
    const map = new Map<string, FakeHighlight>();
    class FakeHighlight {
      readonly ranges: unknown[];
      priority = 0;
      constructor(...ranges: unknown[]) {
        this.ranges = ranges;
      }
    }
    Object.assign(globalThis, { CSS: { highlights: map }, Highlight: FakeHighlight });
    try {
      const r1 = { id: "r1" } as unknown as Range;
      const r2 = { id: "r2" } as unknown as Range;
      const releaseLeft = paintHighlightLayer([r1], [r1]);
      const releaseRight = paintHighlightLayer([r2], [r2]);
      assert.deepEqual(map.get(SEARCH_MATCH_NAME)?.ranges, [r1, r2]);
      assert.deepEqual(map.get(SEARCH_MATCH_ACTIVE_NAME)?.ranges, [r1, r2]);
      releaseRight();
      assert.deepEqual(map.get(SEARCH_MATCH_NAME)?.ranges, [r1]);
      assert.deepEqual(map.get(SEARCH_MATCH_ACTIVE_NAME)?.ranges, [r1]);
      releaseLeft();
      assert.equal(map.has(SEARCH_MATCH_NAME), false);
      assert.equal(map.has(SEARCH_MATCH_ACTIVE_NAME), false);
    } finally {
      Object.assign(globalThis, { CSS: prevCSS, Highlight: prevHighlight });
    }
  });
});
