import assert from "node:assert/strict";
import test from "node:test";

import type { PanelKeyInput } from "../../voice-input/shortcut.ts";
import { matchBrowserTabShortcut } from "./shortcuts.ts";

function key(overrides: Partial<PanelKeyInput> = {}): PanelKeyInput {
  return {
    type: "keyDown",
    key: "",
    code: "",
    isAutoRepeat: false,
    meta: false,
    control: false,
    alt: false,
    shift: false,
    ...overrides,
  };
}

test("matches macOS browser tab shortcuts and handles non-Latin layouts via code", () => {
  assert.equal(matchBrowserTabShortcut(key({ meta: true, key: "r", code: "KeyR" }), true), "reload");
  assert.equal(
    matchBrowserTabShortcut(key({ meta: true, shift: true, key: "R", code: "KeyR" }), true),
    "reload-ignore-cache",
  );
  assert.equal(matchBrowserTabShortcut(key({ meta: true, key: "t", code: "KeyT" }), true), "new-tab");
  assert.equal(matchBrowserTabShortcut(key({ meta: true, shift: true, key: "T", code: "KeyT" }), true), "reopen-closed-tab");
  assert.equal(matchBrowserTabShortcut(key({ meta: true, key: "w", code: "KeyW" }), true), "close-tab");
  assert.equal(matchBrowserTabShortcut(key({ meta: true, key: "д", code: "KeyL" }), true), "focus-address");
  assert.equal(matchBrowserTabShortcut(key({ meta: true, key: "[", code: "BracketLeft" }), true), "back");
  assert.equal(matchBrowserTabShortcut(key({ meta: true, key: "]", code: "BracketRight" }), true), "forward");
  assert.equal(matchBrowserTabShortcut(key({ control: true, key: "Tab", code: "Tab" }), true), "next-tab");
  assert.equal(matchBrowserTabShortcut(key({ control: true, shift: true, key: "Tab", code: "Tab" }), true), "prev-tab");
  assert.equal(matchBrowserTabShortcut(key({ meta: true, alt: true, key: "ArrowRight" }), true), "next-tab");
  assert.equal(matchBrowserTabShortcut(key({ meta: true, alt: true, key: "ArrowLeft" }), true), "prev-tab");
});

test("matches non-macOS browser tab shortcuts and ignores keyUp or unrelated chords", () => {
  assert.equal(matchBrowserTabShortcut(key({ control: true, key: "r", code: "KeyR" }), false), "reload");
  assert.equal(matchBrowserTabShortcut(key({ control: true, key: "t", code: "KeyT" }), false), "new-tab");
  assert.equal(matchBrowserTabShortcut(key({ alt: true, key: "ArrowLeft" }), false), "back");
  assert.equal(matchBrowserTabShortcut(key({ alt: true, key: "ArrowRight" }), false), "forward");
  assert.equal(matchBrowserTabShortcut(key({ type: "keyUp", meta: true, key: "r", code: "KeyR" }), true), null);
  assert.equal(matchBrowserTabShortcut(key({ control: true, shift: true, key: "T", code: "KeyT" }), false), "reopen-closed-tab");
  assert.equal(matchBrowserTabShortcut(key({ meta: true, shift: true, key: "w", code: "KeyW" }), true), null);
  assert.equal(matchBrowserTabShortcut(key({ key: "r", code: "KeyR" }), true), null);
});
