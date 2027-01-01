import assert from "node:assert/strict";
import { it } from "node:test";
import { JSDOM } from "jsdom";
import * as shortcuts from "./shortcuts.ts";

const { window } = new JSDOM("<input>");
const key = (key: string, options: KeyboardEventInit = {}) =>
  new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });

it("normalizes platform modifiers, shifted punctuation and Option characters", () => {
  assert.equal(shortcuts.recordShortcut(key("F", { shiftKey: true, metaKey: true }), true), "Mod+Shift+F");
  assert.equal(shortcuts.recordShortcut(key("f", { shiftKey: true, ctrlKey: true }), false), "Mod+Shift+F");
  assert.equal(shortcuts.recordShortcut(key("®", { altKey: true, code: "KeyR" }), true), "Alt+R");
  assert.equal(shortcuts.recordShortcut(key("?", { shiftKey: true }), false), "Shift+/");
  assert.equal(shortcuts.formatShortcut("Mod+Control+Alt+Shift+F", true), "⌃⌥⇧⌘F");
  assert.equal(shortcuts.formatShortcut("Mod+Alt+Shift+F", false), "Ctrl+Alt+Shift+F");
  assert.equal(shortcuts.formatShortcut("Shift+/", true), "?");
  for (const invalid of ["Control", "Escape", "Tab", "Enter", "Dead", "ArrowUp"]) {
    assert.equal(shortcuts.recordShortcut(key(invalid), false), "");
  }
});

it("routes actual keydown events to the new action only, outside editable targets", () => {
  const calls: string[] = [];
  const current = { archiveItem: "Shift+F" };
  const listen = (event: KeyboardEvent) => {
    const action = shortcuts.resolveShortcut(current, event, false);
    if (action) calls.push(action);
  };
  window.addEventListener("keydown", listen);
  window.dispatchEvent(key("e"));
  window.dispatchEvent(key("F", { shiftKey: true }));
  window.document.querySelector("input")!.dispatchEvent(key("F", { shiftKey: true }));
  window.dispatchEvent(key("f", { altKey: true, shiftKey: true }));
  window.removeEventListener("keydown", listen);
  assert.deepEqual(calls, ["archiveItem"]);
});

it("updates mounted listeners even when their bindings aren't rendered", async () => {
  const { registerHooks } = await import("node:module");
  const { existsSync } = await import("node:fs");
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
        const url = new URL(specifier + ".ts", context.parentURL);
        if (existsSync(url)) return { url: url.href, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  const { act, createElement, useEffect } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { proxy } = await import("valtio");
  const { ShortcutProvider, useShortcuts } = await import("./useShortcuts.ts");
  hook.deregister();
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const store = proxy({ preferences: { shortcuts: {} as shortcuts.ShortcutOverrides } });
  const root = createRoot(window.document.createElement("div"));
  const calls: string[] = [];
  function Consumer() {
    const bindings = useShortcuts();
    useEffect(() => {
      const onKey = (event: KeyboardEvent) => {
        const action = bindings.action(event);
        if (action) calls.push(event.key + "=" + action);
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [bindings]);
    return bindings.label("archiveItem");
  }
  try {
    await act(async () => root.render(createElement(ShortcutProvider, { store }, createElement(Consumer))));
    await act(async () => { store.preferences.shortcuts = { archiveItem: "Alt+G" }; });
    await act(async () => { store.preferences.shortcuts = { archiveItem: "Alt+G", renameFile: "Alt+Q" }; });
    window.dispatchEvent(key("F2"));
    window.dispatchEvent(key("q", { altKey: true, isComposing: true }));
    window.dispatchEvent(key("q", { altKey: true }));
    assert.deepEqual(calls, ["q=renameFile"]);
    await act(async () => { store.preferences.shortcuts = {}; });
    window.dispatchEvent(key("q", { altKey: true }));
    window.dispatchEvent(key("F2"));
    window.dispatchEvent(key("e", { isComposing: true }));
    window.dispatchEvent(key("e", { ctrlKey: true }));
    const prevented = key("e");
    prevented.preventDefault();
    window.dispatchEvent(prevented);
    window.dispatchEvent(key("e"));
    assert.deepEqual(calls, ["q=renameFile", "F2=renameFile", "e=archiveItem"]);
  } finally {
    await act(async () => root.unmount());
  }
});

it("rejects Enter chords and maps non-Latin Ctrl chords by physical key", () => {
  assert.equal(shortcuts.recordShortcut(key("Enter", { ctrlKey: true }), false), "");
  assert.equal(shortcuts.recordShortcut(key("Enter", { shiftKey: true }), false), "");
  assert.equal(shortcuts.recordShortcut(key("ArrowLeft", { altKey: true }), false), "");
  assert.equal(shortcuts.recordShortcut(key("к", { ctrlKey: true, code: "KeyR" }), false), "Mod+R");
  assert.deepEqual(shortcuts.parseShortcuts({ saveAutomation: "Mod+Enter" }), {});
});

it("keeps Drive deletion scoped to its action and rejects duplicate saved bindings", () => {
  assert.equal(shortcuts.resolveShortcut({}, key("Delete"), false), "trashFile");
  assert.equal(shortcuts.canAssignShortcut("archiveItem", "Delete"), false);
  const custom = shortcuts.assignShortcut({}, "trashFile", "Alt+D");
  assert.equal(shortcuts.resolveShortcut(custom, key("Delete"), false), undefined);
  assert.equal(shortcuts.resolveShortcut(custom, key("D", { altKey: true }), false), "trashFile");
  assert.deepEqual(shortcuts.parseShortcuts({ archiveItem: "Alt+D", trashFile: "Alt+D", zoomIn: "F4" }), { zoomIn: "F4" });
  assert.equal(shortcuts.resolveShortcut({}, key("z", { ctrlKey: true }), false), "undoAction");
});

it("uses the typed character for French Shift+0 and shifted punctuation", () => {
  const zero = key("0", { code: "Digit0", shiftKey: true });
  assert.equal(shortcuts.resolveShortcut({}, zero, false), "resetZoom");
  assert.equal(shortcuts.resolveShortcut({}, key("à", { code: "Digit0" }), false), undefined);
  assert.equal(shortcuts.recordShortcut(key("?", { code: "Minus", shiftKey: true }), false), "Shift+/");
  assert.equal(shortcuts.recordShortcut(key("+", { code: "BracketRight" }), false), "Shift+=");
  assert.equal(shortcuts.recordShortcut(key("A", { shiftKey: true }), false), "Shift+A");
  assert.equal(shortcuts.recordShortcut(key("/", { ctrlKey: true, shiftKey: true }), false), "Mod+Shift+/");
});

function inputAction(event: KeyboardEvent, mac: boolean, overrides: shortcuts.ShortcutOverrides = {}) {
  const input = window.document.querySelector("input")!;
  input.focus();
  input.dispatchEvent(event);
  return shortcuts.resolveShortcut(overrides, event, mac);
}

it("honors recorded Alt and function keys while editing for saveAutomation and openSearch", () => {
  for (const id of ["saveAutomation", "openSearch"] as const) {
    for (const event of [key("s", { altKey: true }), key("F2"), key("F10", { shiftKey: true })]) {
      const chord = shortcuts.recordShortcut(event, false);
      assert.ok(shortcuts.canAssignShortcut(id, chord));
      assert.equal(inputAction(event, false, shortcuts.assignShortcut({}, id, chord)), id);
    }
    assert.equal(inputAction(key("a"), false, { [id]: "A" }), undefined);
    assert.equal(inputAction(key("v", { ctrlKey: true }), false, { [id]: "Mod+V" }), undefined);
  }
  assert.equal(inputAction(key("F2"), false), undefined);
  assert.equal(inputAction(key("s", { altKey: true }), false, { archiveItem: "Alt+S" }), undefined);
});

it("keeps custom bindings when a new default claims the same key, in either order", () => {
  const saved = { archiveItem: "F2", saveAutomation: "Mod+Z", zoomIn: "Alt+Q", zoomOut: null };
  const parsed = shortcuts.parseShortcuts(saved);
  assert.deepEqual(parsed, { ...saved, renameFile: null, undoAction: null });
  assert.deepEqual(shortcuts.parseShortcuts(parsed), parsed);
  assert.equal(shortcuts.resolveShortcut(parsed, key("F2"), false), "archiveItem");
  const swap = { archiveItem: "F2", renameFile: "E" };
  assert.deepEqual(shortcuts.parseShortcuts(swap), swap);
});

it("keeps both bindings until the user accepts replacement and allows resetting either action", () => {
  const { shortcutOwner, assignShortcut, shortcutDefaults } = shortcuts;
  const before = { archiveItem: "Alt+F" };
  assert.equal(shortcutOwner(before, "F2"), "renameFile");
  const next = assignShortcut(before, "archiveItem", "F2");
  assert.deepEqual(before, { archiveItem: "Alt+F" });
  assert.deepEqual(next, { archiveItem: "F2", renameFile: null });
  assert.equal(shortcutOwner(next, "E"), undefined);
  assert.equal(shortcutOwner(next, "F2"), "archiveItem");
  const restored = assignShortcut(next, "archiveItem", shortcutDefaults.archiveItem);
  assert.deepEqual(assignShortcut(restored, "renameFile", "F2"), {});
});

it("toggles voice input with Mod+D, also from the composer it types into", () => {
  for (const mac of [true, false]) {
    const mod = mac ? { metaKey: true } : { ctrlKey: true };
    assert.equal(shortcuts.resolveShortcut({}, key("d", mod), mac), "voiceInput");
    assert.equal(inputAction(key("d", mod), mac), "voiceInput");
    assert.equal(inputAction(key("d"), mac), undefined);
  }
  // Moved elsewhere, it still needs a command modifier and never takes a text editing command.
  assert.ok(shortcuts.canAssignShortcut("voiceInput", "Mod+Shift+M"));
  assert.ok(shortcuts.canAssignShortcut("voiceInput", "Control+D"));
  for (const chord of ["D", "Alt+D", "F5", "Mod+V", "Mod+Shift+V", "Mod+Shift+Z"]) {
    assert.equal(shortcuts.canAssignShortcut("voiceInput", chord), false, chord);
  }
  const moved = shortcuts.assignShortcut({}, "voiceInput", "Mod+Shift+M");
  assert.equal(inputAction(key("M", { metaKey: true, shiftKey: true }), true, moved), "voiceInput");
  assert.equal(inputAction(key("d", { metaKey: true }), true, moved), undefined);
});

