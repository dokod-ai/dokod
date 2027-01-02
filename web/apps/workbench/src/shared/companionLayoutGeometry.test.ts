import assert from "node:assert/strict";
import { test } from "node:test";
import { companionSplitGeometry } from "./companionLayoutGeometry.ts";

test("a pinned companion floats when a split no longer fits and retains room for the composer", () => {
  const layout = (containerWidth: number) =>
    companionSplitGeometry({ containerWidth, preferredWidth: 600, visible: true, maximized: false, pinned: true });

  assert.equal(layout(739).overlay, true);
  assert.equal(layout(740).panelWidth, 440);
  assert.equal(layout(800).floating, true);
  assert.equal(layout(800).panelWidth, 500);
  assert.equal(layout(880).floating, false);
  assert.equal(layout(880).panelWidth, 440);
  assert.equal(layout(1200).panelWidth, 600);
});
