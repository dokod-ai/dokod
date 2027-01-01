import test from "node:test";
import assert from "node:assert/strict";

import {
  chordOf,
  createPanelKeyFilter,
  parseVoiceInputShortcuts,
  type PanelKeyInput,
} from "./shortcut.ts";

function press(key: string, init: Partial<PanelKeyInput> = {}): PanelKeyInput {
  return {
    type: "keyDown",
    key,
    code: init.code ?? (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : ""),
    isAutoRepeat: false,
    meta: false,
    control: false,
    alt: false,
    shift: false,
    ...init,
  };
}

const release = (key: string, init: Partial<PanelKeyInput> = {}) => press(key, { ...init, type: "keyUp" });
const DEFAULTS = { toggle: "Mod+D", hold: true };

test("只接受工作台能发来的快捷键，不带命令修饰键的组合一律不拦", () => {
  assert.deepEqual(parseVoiceInputShortcuts(DEFAULTS), DEFAULTS);
  assert.deepEqual(parseVoiceInputShortcuts({ toggle: "Control+Shift+K", hold: false }), { toggle: "Control+Shift+K", hold: false });
  assert.deepEqual(parseVoiceInputShortcuts({ toggle: "D", hold: true }), { toggle: "", hold: true });
  assert.deepEqual(parseVoiceInputShortcuts({ toggle: "Alt+D", hold: "yes" }), null);
  assert.deepEqual(parseVoiceInputShortcuts({ toggle: "Mod+Enter", hold: false }), null);
  assert.equal(parseVoiceInputShortcuts(null), null);
  assert.equal(parseVoiceInputShortcuts("Mod+D"), null);
});

test("按工作台记录快捷键的方式拼出组合键，Option 打出的字符和非拉丁键盘按物理键算", () => {
  assert.equal(chordOf(press("d", { meta: true }), true), "Mod+D");
  assert.equal(chordOf(press("D", { meta: true, shift: true }), true), "Mod+Shift+D");
  assert.equal(chordOf(press("∂", { meta: true, alt: true, code: "KeyD" }), true), "Mod+Alt+D");
  assert.equal(chordOf(press("в", { meta: true, code: "KeyD" }), true), "Mod+D");
  assert.equal(chordOf(press("d", { control: true }), true), "Control+D");
  assert.equal(chordOf(press("?", { meta: true, shift: true, code: "Slash" }), true), "Mod+Shift+/");
  assert.equal(chordOf(press("d", { control: true }), false), "Mod+D");
  assert.equal(chordOf(press("d", { meta: true }), false), "");
});

test("面板里按 ⌘D 交给工作台，网页收不到，按住不放只切换一次", () => {
  const filter = createPanelKeyFilter(true);
  assert.deepEqual(filter(press("d", { meta: true }), DEFAULTS), { message: { type: "toggle" }, consume: true });
  assert.deepEqual(filter(press("d", { meta: true, isAutoRepeat: true }), DEFAULTS), { message: null, consume: true });
  assert.deepEqual(filter(press("d"), DEFAULTS), { message: null, consume: false });
  assert.deepEqual(filter(press("d", { meta: true, shift: true }), DEFAULTS), { message: null, consume: false });
  // Moved to another chord, the old one belongs to the site again.
  const moved = { toggle: "Mod+Shift+M", hold: true };
  assert.deepEqual(filter(press("d", { meta: true }), moved), { message: null, consume: false });
  assert.deepEqual(filter(press("M", { meta: true, shift: true }), moved), { message: { type: "toggle" }, consume: true });
});

test("Option 的按下和松开照常给网页，同时告诉工作台；期间的其他按键也告诉它", () => {
  const filter = createPanelKeyFilter(true);
  const sent = (input: PanelKeyInput) => {
    const decision = filter(input, DEFAULTS);
    assert.equal(decision.consume, false);
    return decision.message?.type ?? null;
  };
  assert.equal(sent(press("Alt", { alt: true, code: "AltLeft" })), "hold-press");
  assert.equal(sent(press("Alt", { alt: true, code: "AltLeft", isAutoRepeat: true })), null);
  assert.equal(sent(press("ArrowLeft", { alt: true, code: "ArrowLeft" })), "hold-interrupt");
  assert.equal(sent(release("Alt", { code: "AltLeft" })), "hold-release");
  assert.equal(sent(press("ArrowLeft", { code: "ArrowLeft" })), null);
  assert.equal(sent(release("Alt", { code: "AltLeft" })), null);
  // Right Option counts the same.
  assert.equal(sent(press("Alt", { alt: true, code: "AltRight" })), "hold-press");
  assert.equal(sent(release("Alt", { code: "AltRight" })), "hold-release");
  // Option added to another modifier is a chord, never a hold.
  assert.equal(sent(press("Alt", { alt: true, meta: true })), null);
  assert.equal(sent(press("k", { alt: true, meta: true })), "hold-interrupt");
  assert.equal(sent(release("Alt", { meta: true })), "hold-release");
});

test("工作台没登记快捷键或去掉了长按时，面板的按键原样留给网页", () => {
  const filter = createPanelKeyFilter(true);
  assert.deepEqual(filter(press("d", { meta: true }), null), { message: null, consume: false });
  assert.deepEqual(filter(press("Alt", { alt: true }), null), { message: null, consume: false });
  assert.deepEqual(filter(release("Alt"), null), { message: null, consume: false });
  const noHold = { toggle: "Mod+D", hold: false };
  assert.deepEqual(filter(press("Alt", { alt: true }), noHold), { message: null, consume: false });
  const noToggle = { toggle: "", hold: true };
  assert.deepEqual(filter(press("d", { meta: true, alt: true }), noToggle), { message: { type: "hold-interrupt" }, consume: false });
});
