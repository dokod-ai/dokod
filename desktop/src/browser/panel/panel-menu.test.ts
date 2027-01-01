import assert from "node:assert/strict";
import { test } from "node:test";

import { panelMenuPoint, parseBrowserPanelMenu } from "./panel-menu.ts";

test("keeps well-formed menu commands and their order", () => {
  const commands = parseBrowserPanelMenu([
    { id: "copy", label: "复制链接", enabled: true },
    { id: "reload", label: "重新加载", separatorBefore: true },
  ]);
  assert.deepEqual(commands, [
    { id: "copy", label: "复制链接", enabled: true, separatorBefore: false },
    { id: "reload", label: "重新加载", enabled: true, separatorBefore: true },
  ]);
});

test("treats an omitted enabled flag as enabled and an explicit false as disabled", () => {
  const commands = parseBrowserPanelMenu([
    { id: "a", label: "A" },
    { id: "b", label: "B", enabled: false },
  ]);
  assert.equal(commands[0]?.enabled, true);
  assert.equal(commands[1]?.enabled, false);
});

test("drops malformed entries instead of handing them to the native menu", () => {
  assert.deepEqual(parseBrowserPanelMenu(null), []);
  assert.deepEqual(parseBrowserPanelMenu("copy"), []);
  assert.deepEqual(
    parseBrowserPanelMenu([
      null,
      { label: "no id" },
      { id: "", label: "empty id" },
      { id: "no-label" },
      { id: "blank", label: "" },
      { id: "ok", label: "好" },
    ]).map((command) => command.id),
    ["ok"],
  );
});

test("opens the menu at the button's lower edge in content pixels", () => {
  assert.deepEqual(
    panelMenuPoint({ x: 100, y: 20, width: 24, height: 24 }, { zoomFactor: 1 }),
    { x: 100, y: 44 },
  );
  assert.deepEqual(
    panelMenuPoint({ x: 100, y: 20, width: 24, height: 24 }, { zoomFactor: 1.5 }),
    { x: 150, y: 66 },
  );
});

test("falls back to the cursor when the anchor is unusable", () => {
  assert.equal(panelMenuPoint(null, { zoomFactor: 1 }), null);
  assert.equal(
    panelMenuPoint({ x: 0, y: 0, width: 0, height: 24 }, { zoomFactor: 1 }),
    null,
  );
  assert.equal(
    panelMenuPoint({ x: Number.NaN, y: 0, width: 24, height: 24 }, { zoomFactor: 1 }),
    null,
  );
});
