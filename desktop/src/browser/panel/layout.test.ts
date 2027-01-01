import test from "node:test";
import assert from "node:assert/strict";

import {
  backgroundViewRect,
  browserToolbarHeight,
  fitPage,
  isPanelRectUsable,
  layoutBrowser,
  panelRectToContentRect,
  recordingSize,
} from "./layout.ts";

test("工具条在页面之上，两者铺满给定矩形", () => {
  const { toolbar, page } = layoutBrowser({ x: 10, y: 20, width: 800, height: 600 });
  assert.deepEqual(toolbar, { x: 10, y: 20, width: 800, height: browserToolbarHeight });
  assert.deepEqual(page, {
    x: 10,
    y: 20 + browserToolbarHeight,
    width: 800,
    height: 600 - browserToolbarHeight,
  });
});

test("矩形比工具条还矮时不出现负高度", () => {
  const { toolbar, page } = layoutBrowser({ x: 0, y: 0, width: 800, height: 20 });
  assert.equal(toolbar.height, 20);
  assert.equal(page.height, 0);
});

test("矩形取整，避免原生视图半像素", () => {
  const { toolbar, page } = layoutBrowser({ x: 0.4, y: 0.6, width: 799.6, height: 599.2 });
  assert.equal(toolbar.width, 800);
  assert.equal(page.height, 599 - browserToolbarHeight);
});

test("页面坐标按缩放换算到窗口内容坐标", () => {
  assert.deepEqual(
    panelRectToContentRect({ x: 600, y: 0, width: 520, height: 700 }, { zoomFactor: 1 }),
    { x: 600, y: 0, width: 520, height: 700 },
  );
  assert.deepEqual(
    panelRectToContentRect({ x: 600, y: 0, width: 520, height: 700 }, { zoomFactor: 1.25 }),
    { x: 750, y: 0, width: 650, height: 875 },
  );
});

test("缩放值异常时按 1 处理", () => {
  assert.deepEqual(
    panelRectToContentRect({ x: 0, y: 0, width: 10, height: 10 }, { zoomFactor: 0 }),
    { x: 0, y: 0, width: 10, height: 10 },
  );
});

test("面板收起时的零矩形不可用于摆放视图", () => {
  assert.equal(isPanelRectUsable({ x: 0, y: 0, width: 0, height: 0 }), false);
  assert.equal(isPanelRectUsable({ x: 0, y: 0, width: 200, height: 900 }), false);
  assert.equal(isPanelRectUsable({ x: 0, y: 0, width: 520, height: 700 }), true);
});

test("被弹窗盖住的标签页在隐藏舞台上保持面板尺寸，其余后台标签页用默认尺寸", () => {
  const panelRect = { x: 700, y: 76, width: 640, height: 720 };
  assert.deepEqual(backgroundViewRect({ covered: true, panelRect, zoomFactor: 1.25 }), {
    x: 0,
    y: 0,
    width: 800,
    height: 900,
  });
  const fallback = { x: 0, y: 0, width: 1280, height: 800 };
  assert.deepEqual(backgroundViewRect({ covered: false, panelRect, zoomFactor: 1 }), fallback);
  assert.deepEqual(backgroundViewRect({ covered: true, panelRect: null, zoomFactor: 1 }), fallback);
  assert.deepEqual(
    backgroundViewRect({ covered: false, keepPanelSize: true, panelRect, zoomFactor: 1.25 }),
    { x: 0, y: 0, width: 800, height: 900 },
  );
  assert.deepEqual(
    backgroundViewRect({ covered: false, keepPanelSize: true, panelRect: null, zoomFactor: 1 }),
    fallback,
  );
});

test("Agent 的页面保持自己的尺寸，按比例放进面板并居中", () => {
  const page = { width: 1280, height: 800 };
  assert.deepEqual(fitPage(page, { x: 700, y: 76, width: 640, height: 720 }), {
    rect: { x: 700, y: 236, width: 640, height: 400 },
    scale: 0.5,
  });
  assert.deepEqual(fitPage(page, { x: 0, y: 0, width: 1500, height: 400 }).rect, { x: 430, y: 0, width: 640, height: 400 });
  const panel = { x: 700, y: 76, width: 641, height: 719 };
  assert.deepEqual(fitPage(panel, panel), { rect: panel, scale: 1 });
});

test("录屏画面放进给定尺寸，保持页面比例，边长取偶数，不放大超过屏幕像素", () => {
  const box = { width: 1280, height: 720 };
  assert.deepEqual(recordingSize({ width: 1280, height: 800 }, box, 2), { width: 1152, height: 720 });
  assert.deepEqual(recordingSize({ width: 333, height: 900 }, box, 2), { width: 266, height: 720 });
  assert.deepEqual(recordingSize({ width: 400, height: 300 }, box, 1), { width: 400, height: 300 });
});
