import test from "node:test";
import assert from "node:assert/strict";
import type { BaseWindow, MenuItemConstructorOptions } from "electron";

import { messages } from "./i18n/messages.ts";
import { appMenuTemplate, type MenuActions } from "./menu.ts";

const flatten = (items: readonly MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap(item => Array.isArray(item.submenu) ? [item, ...flatten(item.submenu)] : [item]);

const build = (actions: Partial<MenuActions> = {}, text = messages["zh-CN"]) =>
  flatten(appMenuTemplate(text.menu, { openSettings() {}, openBrowser() {}, navigate() {}, ...actions }));

const click = (item: MenuItemConstructorOptions | undefined, window?: BaseWindow) =>
  item!.click!(undefined as never, window, undefined as never);

test("包含重新载入、标准剪贴板项和退出", () => {
  const roles = build().map(({ role }) => role);
  for (const role of ["reload", "forceReload", "copy", "paste", "cut", "selectAll", "undo", "redo", "quit"] as const)
    assert.ok(roles.includes(role), role);
});

test("每种语言的每个菜单项都有自己的文字，不用 Electron 的英文默认值", () => {
  for (const [locale, text] of Object.entries(messages)) {
    for (const item of build({}, text))
      if (item.type !== "separator") assert.ok(item.label, `${locale} ${item.role ?? item.id}`);
  }
  assert.deepEqual(
    appMenuTemplate(messages.ja.menu, { openSettings() {}, openBrowser() {}, navigate() {} }).map(({ label }) => label),
    ["dokod", "編集", "表示"],
  );
});

test("应用菜单含检查更新，更新器就绪前不可点", () => {
  const find = (actions?: Partial<MenuActions>) => build(actions).find(({ id }) => id === "check-for-updates");
  assert.equal(find()?.label, "检查更新…");
  assert.equal(find()?.enabled, false);
  let checks = 0;
  const ready = find({ checkForUpdates() { checks++; } });
  assert.equal(ready?.enabled, true);
  click(ready);
  assert.equal(checks, 1);
});

test("应用菜单的设置用 CmdOrCtrl+, 打开，点一下也会打开", () => {
  let opened = 0;
  const template = appMenuTemplate(messages["zh-CN"].menu, { openSettings() { opened++; }, openBrowser() {}, navigate() {} });
  const appMenu = template[0]?.submenu;
  assert.ok(Array.isArray(appMenu));
  const settings = appMenu.find(item => item.id === "settings");
  assert.equal(settings?.label, "设置…");
  assert.equal(settings?.accelerator, "CmdOrCtrl+,");
  click(settings);
  assert.equal(opened, 1);
  assert.equal(template.slice(1).some(menu => Array.isArray(menu.submenu) && menu.submenu.some(item => item.id === "settings")), false);
});

test("前后退和浏览器能点，前后退带上当前窗口", () => {
  const calls: unknown[] = [];
  const items = build({ openBrowser() { calls.push("browser"); }, navigate(window, step) { calls.push([window, step]); } });
  const window = {} as BaseWindow;
  for (const id of ["back", "forward", "open-browser"]) click(items.find(item => item.id === id), window);
  assert.deepEqual(calls, [[window, "back"], [window, "forward"], "browser"]);
});
