import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  clampBounds,
  defaultWindowBackground,
  defaultWindowBounds,
  loadWindowState,
  pageBackground,
  saveWindowState,
} from "./window-state.ts";

const dir = () => mkdtempSync(join(tmpdir(), "dokod-window-state-"));
const defaultState = { ...defaultWindowBounds, background: defaultWindowBackground };

test("文件缺失返回默认值", () => {
  assert.deepEqual(loadWindowState(join(dir(), "missing.json")), defaultState);
});

test("JSON 损坏返回默认值", () => {
  const file = join(dir(), "state.json");
  writeFileSync(file, "{");
  assert.deepEqual(loadWindowState(file), defaultState);
});

test("缺字段或类型不对返回默认值", () => {
  const file = join(dir(), "state.json");
  writeFileSync(file, JSON.stringify({ x: 0, y: 0, width: "wide" }));
  assert.deepEqual(loadWindowState(file), defaultState);
});

test("保存后可读回", () => {
  const file = join(dir(), "state.json");
  const state = { x: 40, y: 60, width: 1100, height: 700, background: "#18191b" };
  saveWindowState(file, state);
  assert.deepEqual(loadWindowState(file), state);
});

test("旧版文件没有底色，保留位置并用默认底色", () => {
  const file = join(dir(), "state.json");
  const bounds = { x: 40, y: 60, width: 1100, height: 700 };
  writeFileSync(file, JSON.stringify(bounds));
  assert.deepEqual(loadWindowState(file), { ...bounds, background: defaultWindowBackground });
});

test("底色不是六位十六进制时用默认底色，位置不受影响", () => {
  const file = join(dir(), "state.json");
  const bounds = { x: 40, y: 60, width: 1100, height: 700 };
  for (const background of ["#00000000", "red", "#fff", 0x18191b, null]) {
    writeFileSync(file, JSON.stringify({ ...bounds, background }));
    assert.deepEqual(loadWindowState(file), { ...bounds, background: defaultWindowBackground });
  }
});

test("页面算出的不透明底色转成窗口颜色", () => {
  assert.equal(pageBackground("rgb(24, 25, 27)"), "#18191b");
  assert.equal(pageBackground("rgb(255, 255, 255)"), "#ffffff");
  assert.equal(pageBackground("rgb(0, 0, 0)"), "#000000");
});

test("透明、其他写法或不是字符串的底色不采纳", () => {
  // A page that sets no background computes to transparent; the window keeps its colour.
  for (const value of ["rgba(0, 0, 0, 0)", "rgba(24, 25, 27, 0.5)", "oklch(0.2 0.01 270)", "rgb(256, 0, 0)",
    "#18191b", "rgb(24, 25, 27); x", "", undefined, null, 24, {}]) {
    assert.equal(pageBackground(value), undefined, String(value));
  }
});

test("窗口完全在可见区域外时拉回主屏", () => {
  const visible = [{ x: 0, y: 0, width: 1440, height: 900 }];
  const result = clampBounds({ x: 5000, y: 5000, width: 1280, height: 860 }, visible);
  assert.ok(result.x + result.width > 0 && result.x < 1440, `x=${result.x}`);
  assert.ok(result.y + result.height > 0 && result.y < 900, `y=${result.y}`);
});

test("窗口部分可见时保持不动", () => {
  const visible = [{ x: 0, y: 0, width: 1440, height: 900 }];
  const bounds = { x: 1300, y: 100, width: 900, height: 700 };
  assert.deepEqual(clampBounds(bounds, visible), bounds);
});

test("只剩一条缝在屏幕内也算不可见，拉回主屏", () => {
  // The saved position came from a wider display; what is left of it here is a
  // sliver too small to grab or read.
  const visible = [{ x: 0, y: 0, width: 1280, height: 800 }];
  const bounds = { x: 1240, y: 100, width: 900, height: 700 };
  const result = clampBounds(bounds, visible);
  assert.equal(result.x, 24);
  assert.equal(result.y, 24);
});

test("多显示器时按任意一块可见区域判断", () => {
  const visible = [
    { x: 0, y: 0, width: 1440, height: 900 },
    { x: 1440, y: 0, width: 1920, height: 1080 },
  ];
  const bounds = { x: 2000, y: 200, width: 1000, height: 700 };
  assert.deepEqual(clampBounds(bounds, visible), bounds);
});
