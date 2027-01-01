import assert from "node:assert/strict";
import { describe, it } from "node:test";

// Set up minimal DOM globals before importing ime.ts so its module-level
// document listener registers against our controllable mock document.
const listeners = new Map<string, Array<(e: unknown) => void>>();
let mockNow = 1000;

class MockNode {
  isConnected = true;
  children: MockNode[] = [];
  contains(other: MockNode): boolean {
    return other === this || this.children.includes(other);
  }
}

class MockHTMLElement extends MockNode {
  isContentEditable = false;
}

class MockHTMLInputElement extends MockHTMLElement {
  disabled = false;
}

class MockHTMLTextAreaElement extends MockHTMLElement {
  disabled = false;
}

Object.defineProperty(globalThis, "performance", {
  configurable: true,
  value: { now: () => mockNow }
});
Object.defineProperty(globalThis, "Node", {
  configurable: true,
  value: MockNode
});
Object.defineProperty(globalThis, "HTMLElement", {
  configurable: true,
  value: MockHTMLElement
});
Object.defineProperty(globalThis, "HTMLInputElement", {
  configurable: true,
  value: MockHTMLInputElement
});
Object.defineProperty(globalThis, "HTMLTextAreaElement", {
  configurable: true,
  value: MockHTMLTextAreaElement
});
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: {
    addEventListener(type: string, fn: (e: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    }
  }
});

function dispatch(type: string, event: Record<string, unknown>): void {
  for (const fn of listeners.get(type) ?? []) {
    fn(event);
  }
}

const { isImeKeyboardEvent, preventImeSubmit } = await import(
  "../src/lib/ime.ts"
);

describe("isImeKeyboardEvent & preventImeSubmit", () => {
  it("recognizes standard isComposing and 229 boundary flags", () => {
    assert.equal(isImeKeyboardEvent({ isComposing: true }), true);
    assert.equal(
      isImeKeyboardEvent({ nativeEvent: { isComposing: true } }),
      true
    );
    assert.equal(isImeKeyboardEvent({ keyCode: 229 }), true);
    assert.equal(isImeKeyboardEvent({ which: 229 }), true);
    assert.equal(isImeKeyboardEvent({ nativeEvent: { keyCode: 229 } }), true);
    assert.equal(isImeKeyboardEvent({ nativeEvent: { which: 229 } }), true);
    assert.equal(
      isImeKeyboardEvent({ isComposing: false, key: "Enter", keyCode: 13 }),
      false
    );
  });

  it("tracks active composition without leaking to non-editable ancestors or siblings", () => {
    const body = new MockHTMLElement();
    const dialog = new MockHTMLElement();
    const inputA = new MockHTMLInputElement();
    const inputB = new MockHTMLInputElement();
    dialog.children.push(inputA);
    body.children.push(dialog, inputA, inputB);

    dispatch("compositionstart", { target: inputA });
    assert.equal(
      isImeKeyboardEvent({
        isComposing: false,
        key: "Enter",
        keyCode: 13,
        target: inputA
      }),
      true
    );
    assert.equal(
      isImeKeyboardEvent({
        isComposing: false,
        key: "Escape",
        keyCode: 27,
        target: dialog
      }),
      false
    );
    assert.equal(
      isImeKeyboardEvent({
        isComposing: false,
        key: "Escape",
        keyCode: 27,
        target: body
      }),
      false
    );
    assert.equal(
      isImeKeyboardEvent({
        isComposing: false,
        key: "Enter",
        keyCode: 13,
        target: inputB
      }),
      false
    );

    // focusin on dialog clears active composition on child input
    dispatch("focusin", { target: dialog });
    assert.equal(
      isImeKeyboardEvent({
        isComposing: false,
        key: "Enter",
        keyCode: 13,
        target: inputA
      }),
      false
    );

    // Disabled or disconnected targets automatically clear stuck composition
    dispatch("compositionstart", { target: inputA });
    inputA.disabled = true;
    assert.equal(
      isImeKeyboardEvent({
        isComposing: false,
        key: "Enter",
        keyCode: 13,
        target: inputA
      }),
      false
    );
    inputA.disabled = false;

    dispatch("compositionstart", { target: inputA });
    inputA.isConnected = false;
    assert.equal(
      isImeKeyboardEvent({
        isComposing: false,
        key: "Enter",
        keyCode: 13,
        target: inputA
      }),
      false
    );
    inputA.isConnected = true;
  });

  it("guards only the single unmodified Safari compositionend -> Enter/Escape race within 24ms", () => {
    const input = new MockHTMLInputElement();

    // Safari: compositionend fires right before the confirming unmodified Enter
    mockNow = 2000;
    dispatch("compositionstart", { target: input });
    dispatch("compositionend", { target: input });
    mockNow = 2005;

    const safariEnter = {
      isComposing: false,
      key: "Enter",
      keyCode: 13,
      target: input
    };
    dispatch("keydown", safariEnter);
    // Multiple capture/bubble handlers seeing the SAME event all agree it's IME
    assert.equal(isImeKeyboardEvent(safariEnter), true);
    assert.equal(
      isImeKeyboardEvent({ nativeEvent: safariEnter, target: input }),
      true
    );

    let prevented = false;
    preventImeSubmit({
      key: "Enter",
      nativeEvent: safariEnter,
      target: input,
      preventDefault: () => {
        prevented = true;
      }
    });
    assert.equal(prevented, true);

    // A second distinct Enter right after (even 5ms later without keyup!) must NOT be swallowed
    mockNow = 2010;
    const secondEnter = {
      isComposing: false,
      key: "Enter",
      keyCode: 13,
      target: input
    };
    dispatch("keydown", secondEnter);
    assert.equal(isImeKeyboardEvent(secondEnter), false);
    prevented = false;
    preventImeSubmit({
      ...secondEnter,
      preventDefault: () => {
        prevented = true;
      }
    });
    assert.equal(prevented, false);
  });

  it("does not swallow ordinary Enter after 30ms or modified shortcuts right after compositionend", () => {
    const input = new MockHTMLInputElement();

    // 30ms after compositionend without keyup -> outside 24ms window, ordinary Enter works
    mockNow = 3000;
    dispatch("compositionstart", { target: input });
    dispatch("compositionend", { target: input });
    mockNow = 3030;
    const laterEnter = {
      isComposing: false,
      key: "Enter",
      keyCode: 13,
      target: input
    };
    dispatch("keydown", laterEnter);
    assert.equal(isImeKeyboardEvent(laterEnter), false);

    // Modified shortcuts (Cmd+Enter, Ctrl+K, Shift+Enter, Alt+R) 5ms after compositionend must NOT be swallowed
    for (const shortcut of [
      { key: "Enter", keyCode: 13, metaKey: true },
      { key: "Enter", keyCode: 13, ctrlKey: true },
      { key: "Enter", keyCode: 13, shiftKey: true },
      { key: "k", keyCode: 75, metaKey: true },
      { key: "r", keyCode: 82, altKey: true }
    ]) {
      mockNow += 100;
      dispatch("compositionstart", { target: input });
      dispatch("compositionend", { target: input });
      mockNow += 5;
      const evt = { isComposing: false, target: input, ...shortcut };
      dispatch("keydown", evt);
      assert.equal(
        isImeKeyboardEvent(evt),
        false,
        `expected shortcut ${JSON.stringify(shortcut)} not to be swallowed`
      );
    }

    // Typing a normal character after compositionend clears the guard so an immediate Enter works
    mockNow = 5000;
    dispatch("compositionstart", { target: input });
    dispatch("compositionend", { target: input });
    mockNow = 5005;
    const letter = { isComposing: false, key: "a", keyCode: 65, target: input };
    dispatch("keydown", letter);
    assert.equal(isImeKeyboardEvent(letter), false);
    mockNow = 5010;
    const immediateEnter = {
      isComposing: false,
      key: "Enter",
      keyCode: 13,
      target: input
    };
    dispatch("keydown", immediateEnter);
    assert.equal(isImeKeyboardEvent(immediateEnter), false);
  });

  it("guards unmodified Escape on Safari and supports contentEditable descendants", () => {
    const richHost = new MockHTMLElement();
    richHost.isContentEditable = true;
    const richChild = new MockHTMLElement();
    richHost.children.push(richChild);

    mockNow = 6000;
    dispatch("compositionstart", { target: richHost });
    dispatch("compositionend", { target: richHost });
    mockNow = 6008;
    const safariEscape = {
      isComposing: false,
      key: "Escape",
      keyCode: 27,
      target: richChild
    };
    dispatch("keydown", safariEscape);
    assert.equal(isImeKeyboardEvent(safariEscape), true);

    // keyup resets the guard immediately
    dispatch("keyup", { target: richChild });
    mockNow = 6012;
    const secondEscape = {
      isComposing: false,
      key: "Escape",
      keyCode: 27,
      target: richChild
    };
    dispatch("keydown", secondEscape);
    assert.equal(isImeKeyboardEvent(secondEscape), false);
  });
});
