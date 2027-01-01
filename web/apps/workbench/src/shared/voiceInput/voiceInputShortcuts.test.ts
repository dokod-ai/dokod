import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import { JSDOM } from "jsdom";
import { resolveShortcut } from "../shortcuts.ts";

const { window } = new JSDOM(
  `<div id="a"><input id="a-input"></div><div id="b"><input id="b-input"></div><input id="other">`,
  { pretendToBeVisual: true },
);
const shellMessages: Array<(message: unknown) => void> = [];
const shellCalls: unknown[] = [];
Object.assign(window, {
  dokodDesktop: {
    voiceInput: {
      setShortcuts: (bindings: unknown) => shellCalls.push(["setShortcuts", bindings]),
      onShortcut: (listener: (message: unknown) => void) => {
        shellMessages.push(listener);
        return () => shellMessages.splice(shellMessages.indexOf(listener), 1);
      },
      focusWorkbench: () => shellCalls.push(["focusWorkbench"]),
    },
  },
});
Object.assign(globalThis, { window, document: window.document, Node: window.Node });
// The page has no layout here; every connected element counts as visible.
Object.assign(window.HTMLElement.prototype, { checkVisibility: () => true });

const {
  registerVoiceInputShortcutTarget,
  setVoiceInputShortcutBindings,
  VOICE_INPUT_HOLD_MS,
  VoiceInputHold,
} = await import("./voiceInputShortcuts.ts");

const $ = (id: string) => window.document.getElementById(id) as HTMLElement;
const key = (type: string, key: string, init: KeyboardEventInit = {}) =>
  new window.KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...init });

function composer(id: string, calls: string[], available = () => true) {
  return registerVoiceInputShortcutTarget({
    element: () => $(id),
    available,
    toggle: (origin) => calls.push(`${id}:toggle:${origin}`),
    holdStart: (origin) => calls.push(`${id}:holdStart:${origin}`),
    holdEnd: () => calls.push(`${id}:holdEnd`),
  });
}

function bind(overrides: { toggle?: string; hold?: boolean } = {}) {
  setVoiceInputShortcutBindings({
    toggle: overrides.toggle ?? "Mod+D",
    hold: overrides.hold ?? true,
    resolve: (event) => resolveShortcut(overrides.toggle === "" ? { voiceInput: null } : {}, event, true),
  });
}

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  shellCalls.length = 0;
  bind();
});

afterEach(() => {
  mock.timers.reset();
  ($("other") as HTMLInputElement).focus();
  window.document.getElementById("b")!.removeAttribute("aria-hidden");
});

it("starts a hold only once Option has been down alone for the whole delay", () => {
  const calls: string[] = [];
  const hold = new VoiceInputHold({ start: () => calls.push("start"), end: () => calls.push("end") });
  hold.press();
  mock.timers.tick(VOICE_INPUT_HOLD_MS - 1);
  hold.release();
  mock.timers.tick(10);
  assert.deepEqual(calls, []);

  hold.press();
  mock.timers.tick(VOICE_INPUT_HOLD_MS / 2);
  hold.interrupt();
  // Still down after the chord: the press stays spoiled until Option comes up.
  hold.press();
  mock.timers.tick(VOICE_INPUT_HOLD_MS * 2);
  assert.equal(hold.holding, false);
  hold.release();

  hold.press();
  mock.timers.tick(VOICE_INPUT_HOLD_MS);
  hold.interrupt();
  hold.press();
  assert.equal(hold.holding, true);
  hold.release();
  hold.release();
  assert.deepEqual(calls, ["start", "end"]);
});

it("toggles the focused composer with the chord, even while typing in it", () => {
  const calls: string[] = [];
  const stopA = composer("a", calls);
  const stopB = composer("b", calls);
  try {
    ($("a-input") as HTMLInputElement).focus();
    const press = key("keydown", "d", { metaKey: true });
    $("a-input").dispatchEvent(press);
    assert.equal(press.defaultPrevented, true);
    // Without focus in a composer, the one the user was last in is used.
    ($("b-input") as HTMLInputElement).focus();
    ($("other") as HTMLInputElement).focus();
    $("other").dispatchEvent(key("keydown", "d", { metaKey: true }));
    $("other").dispatchEvent(key("keydown", "d", { metaKey: true, repeat: true }));
    // A composer behind a modal dialog is out of reach.
    window.document.getElementById("b")!.setAttribute("aria-hidden", "true");
    $("other").dispatchEvent(key("keydown", "d", { metaKey: true }));
    assert.deepEqual(calls, ["a:toggle:page", "b:toggle:page", "a:toggle:page"]);
  } finally {
    stopA();
    stopB();
  }
});

it("leaves the chord alone without a composer that can take it, or once it is removed", () => {
  const calls: string[] = [];
  const stop = composer("a", calls, () => false);
  try {
    const press = key("keydown", "d", { metaKey: true });
    window.dispatchEvent(press);
    assert.equal(press.defaultPrevented, false);
  } finally {
    stop();
  }
  const stopAgain = composer("a", calls);
  try {
    bind({ toggle: "" });
    const press = key("keydown", "d", { metaKey: true });
    window.dispatchEvent(press);
    assert.equal(press.defaultPrevented, false);
    assert.deepEqual(calls, []);
  } finally {
    stopAgain();
  }
});

it("talks while Option is held and stops when it comes up", () => {
  const calls: string[] = [];
  const stop = composer("a", calls);
  try {
    ($("a-input") as HTMLInputElement).focus();
    const option = { code: "AltRight", altKey: true };
    $("a-input").dispatchEvent(key("keydown", "Alt", option));
    $("a-input").dispatchEvent(key("keydown", "Alt", { ...option, repeat: true }));
    mock.timers.tick(VOICE_INPUT_HOLD_MS);
    $("a-input").dispatchEvent(key("keyup", "Alt"));
    assert.deepEqual(calls, ["a:holdStart:page", "a:holdEnd"]);
  } finally {
    stop();
  }
});

it("never mistakes Option chords, clicks or a removed hold for talking", () => {
  const calls: string[] = [];
  const stop = composer("a", calls);
  try {
    const target = $("a-input");
    target.dispatchEvent(key("keydown", "Alt", { altKey: true }));
    target.dispatchEvent(key("keydown", "ArrowLeft", { altKey: true }));
    mock.timers.tick(VOICE_INPUT_HOLD_MS * 2);
    target.dispatchEvent(key("keyup", "Alt"));

    target.dispatchEvent(key("keydown", "Alt", { altKey: true }));
    target.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, altKey: true }));
    mock.timers.tick(VOICE_INPUT_HOLD_MS * 2);
    target.dispatchEvent(key("keyup", "Alt"));

    target.dispatchEvent(key("keydown", "Alt", { altKey: true, metaKey: true }));
    mock.timers.tick(VOICE_INPUT_HOLD_MS * 2);
    target.dispatchEvent(key("keyup", "Alt"));

    bind({ hold: false });
    target.dispatchEvent(key("keydown", "Alt", { altKey: true }));
    mock.timers.tick(VOICE_INPUT_HOLD_MS * 2);
    target.dispatchEvent(key("keyup", "Alt"));
    assert.deepEqual(calls, []);
  } finally {
    stop();
  }
});

it("ends a hold whose release was missed", () => {
  const calls: string[] = [];
  const stop = composer("a", calls);
  try {
    const target = $("a-input");
    target.dispatchEvent(key("keydown", "Alt", { altKey: true }));
    mock.timers.tick(VOICE_INPUT_HOLD_MS);
    target.dispatchEvent(key("keydown", "Escape", { altKey: true }));
    target.dispatchEvent(key("keydown", "x"));
    target.dispatchEvent(key("keydown", "Alt", { altKey: true }));
    mock.timers.tick(VOICE_INPUT_HOLD_MS);
    window.dispatchEvent(new window.Event("blur"));
    assert.deepEqual(calls, ["a:holdStart:page", "a:holdEnd", "a:holdStart:page", "a:holdEnd"]);
  } finally {
    stop();
  }
});

it("tells the shell its keys while a composer is there and acts on what it passes on", () => {
  const calls: string[] = [];
  const stop = composer("a", calls);
  try {
    assert.deepEqual(shellCalls.at(-1), ["setShortcuts", { toggle: "Mod+D", hold: true }]);
    assert.equal(shellMessages.length, 1);
    const send = (message: unknown) => shellMessages[0](message);
    send({ type: "toggle" });
    send({ type: "hold-press" });
    mock.timers.tick(VOICE_INPUT_HOLD_MS);
    send({ type: "hold-release" });
    send({ type: "hold-press" });
    send({ type: "hold-interrupt" });
    mock.timers.tick(VOICE_INPUT_HOLD_MS);
    send({ type: "hold-release" });
    assert.deepEqual(calls, ["a:toggle:browser", "a:holdStart:browser", "a:holdEnd"]);
    // The composer takes the keyboard from the panel after a toggle, and once a hold there ends.
    assert.equal(shellCalls.filter(([name]) => name === "focusWorkbench").length, 2);
  } finally {
    stop();
  }
  assert.deepEqual(shellCalls.at(-1), ["setShortcuts", null]);
  assert.equal(shellMessages.length, 0);
});
