import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TabInput, textParts } from "./tab-input.ts";

it("splits a long text between characters into parts of at most 4096 bytes", () => {
  assert.deepEqual(textParts("short"), ["short"]);
  const text = "a" + "😀长".repeat(2_000);
  const parts = textParts(text);
  assert.equal(parts.join(""), text);
  assert.ok(parts.length > 3 && parts.every((part) => Buffer.byteLength(part) <= 4096 && part.isWellFormed()));
});

it("keeps the keys of the page away from the shortcuts of the app around it", () => {
  const sent: unknown[] = [];
  let ready = true;
  const keyboard = new EventTarget();
  Object.assign(globalThis, { window: new EventTarget() });
  new TabInput(
    new EventTarget() as HTMLElement,
    keyboard as HTMLTextAreaElement,
    {
      ready: () => ready,
      watching: () => true,
      usable: () => true,
      size: () => ({ width: 1, height: 1 }),
      act: (command) => void sent.push(command),
      move: async () => {},
    },
    new AbortController().signal,
  );
  const press = (key: string, extra = {}) => {
    const event = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key, code: key, keyCode: 0, ...extra });
    keyboard.dispatchEvent(event);
    return event.cancelBubble;
  };
  assert.equal(press("Escape"), true);
  assert.equal(press("k", { metaKey: true }), true);
  assert.equal(sent.length, 2);
  // The page sees the shortcut of its own system, and Chromium copies.
  press("c", { metaKey: true });
  const { modifiers, commands } = sent.pop() as { modifiers: number; commands: string[] };
  assert.deepEqual([modifiers, commands], [2, ["copy"]]);
  // Paste goes on to the browser, and without control the app keeps its keys.
  assert.equal(press("v", { metaKey: true }), false);
  ready = false;
  assert.equal(press("Escape"), false);
  assert.equal(sent.length, 2);
});

describe("a finger on the picture", () => {
  function setup(ready = true) {
    const sent: { type: string; event?: string; button?: string; delta_y?: number }[] = [], focus: string[] = [];
    const screen = Object.assign(new EventTarget(), {
      setPointerCapture() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 800 }),
    });
    const keyboard = Object.assign(new EventTarget(), { style: {}, value: "", focus: () => focus.push("open"), blur: () => focus.push("closed") });
    Object.assign(globalThis, {
      window: new EventTarget(),
      requestAnimationFrame: (run: (now: number) => void) => setTimeout(() => run(performance.now()), 1),
      cancelAnimationFrame: clearTimeout,
    });
    const input = new TabInput(screen as unknown as HTMLElement, keyboard as unknown as HTMLTextAreaElement, {
      ready: () => ready,
      watching: () => true,
      usable: () => ready,
      size: () => ({ width: 800, height: 1600 }),
      act: (command) => void sent.push(command),
      move: async (command) => void sent.push(command),
    }, new AbortController().signal);
    const finger = (type: string, x: number, y: number, at: number, pointerType = "touch") =>
      screen.dispatchEvent(Object.defineProperty(Object.assign(new Event(type, { cancelable: true }), {
        pointerType, pointerId: 1, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1, detail: 0,
      }), "timeStamp", { value: at }));
    return { input, sent, focus, keyboard, finger, screen };
  }

  it("clicks with a tap, and opens the keyboard only for a field", () => {
    const { input, sent, focus, finger } = setup();
    input.takesText(true);
    finger("pointerdown", 10, 10, 0);
    assert.equal(sent.length, 0, "the page was pressed before the finger said what it does");
    finger("pointerup", 12, 10, 80);
    assert.deepEqual(sent.map(({ event }) => event), ["mousePressed", "mouseReleased"]);
    assert.deepEqual(focus, []);
    input.takesText(true);
    input.takesText(false);
    assert.deepEqual(focus, ["open", "closed"]);
    // The keyboard of a computer stays with the page wherever the mouse clicks.
    finger("pointerdown", 10, 10, 0, "mouse");
    input.takesText(false);
    assert.equal(focus.length, 2);
  });

  it("leaves the browser no click of its own to make of a tap", () => {
    const end = new Event("touchend", { cancelable: true });
    setup().screen.dispatchEvent(end);
    assert.equal(end.defaultPrevented, true);
  });

  it("scrolls up and down, also in a tab of the Agent, and drags sideways", async () => {
    for (const ready of [true, false]) {
      const { sent, finger } = setup(ready);
      finger("pointerdown", 100, 400, 0);
      finger("pointermove", 100, 350, 16);
      finger("pointerup", 100, 350, 200);
      await new Promise((resolve) => setTimeout(resolve, 20));
      // The page is twice as large as its picture.
      assert.deepEqual(sent.map(({ event, delta_y }) => [event, delta_y]), [["mouseWheel", 100]]);
    }
    const { sent, finger } = setup();
    finger("pointerdown", 100, 400, 0);
    finger("pointermove", 150, 402, 16);
    finger("pointerup", 200, 402, 32);
    assert.deepEqual(sent.map(({ event, button }) => [event, button]), [["mousePressed", "left"], ["mouseReleased", "left"]]);
  });

  it("deletes on phones that report no key", () => {
    const { input, sent, finger, keyboard } = setup();
    finger("pointerdown", 10, 10, 0);
    finger("pointerup", 10, 10, 80);
    input.takesText(true);
    assert.equal(keyboard.value, " ", "there is nothing to delete");
    sent.length = 0;
    keyboard.dispatchEvent(Object.assign(new Event("input"), { inputType: "deleteContentBackward", data: null }));
    assert.deepEqual(sent.map(({ type, event }) => [type, event]), [["key", "keyDown"], ["key", "keyUp"]]);
  });

  it("blurs the local keyboard directly without sending a click to the remote page", () => {
    const { input, sent, focus, finger } = setup();
    finger("pointerdown", 10, 10, 0);
    finger("pointerup", 10, 10, 80);
    input.takesText(true);
    sent.length = 0;
    input.blur();
    assert.deepEqual(focus, ["open", "closed"]);
    assert.deepEqual(sent, []);
  });

  it("dismisses the on-screen keyboard when the user drags to scroll the page", () => {
    const { input, focus, finger, keyboard } = setup();
    Object.assign(keyboard, { matches: (selector: string) => selector === ":focus" && focus.at(-1) === "open" });
    finger("pointerdown", 100, 400, 0);
    finger("pointerup", 100, 400, 40);
    input.takesText(true);
    assert.equal(input.keyboardOpen, true);
    finger("pointerdown", 100, 400, 100);
    finger("pointermove", 100, 350, 116);
    finger("pointerup", 100, 350, 140);
    assert.deepEqual(focus, ["open", "closed"]);
  });
});
