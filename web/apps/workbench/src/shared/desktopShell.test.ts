import assert from "node:assert/strict";
import { test } from "node:test";
import { onDesktopSettingsOpenRequested } from "./desktopShell.ts";

test("a desktop request to open settings reaches the listener, and subscribing without that bridge does nothing", () => {
  const prev = globalThis.window;
  const use = (value: unknown) => Object.defineProperty(globalThis, "window", { configurable: true, value });
  try {
    let opened = 0;
    const hear = () => { opened += 1; };
    for (const value of [
      undefined,
      {},
      { dokodDesktop: {} },
      { dokodDesktop: { settings: {} } },
      { dokodDesktop: { settings: { onOpenRequested: "no" } } },
    ]) {
      use(value);
      onDesktopSettingsOpenRequested(hear)();
    }
    assert.equal(opened, 0);

    const listeners = new Set<() => void>();
    use({
      dokodDesktop: {
        settings: {
          onOpenRequested(listener: () => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      },
    });
    const stop = onDesktopSettingsOpenRequested(hear);
    assert.equal(listeners.size, 1);
    for (const listener of listeners) listener();
    assert.equal(opened, 1);
    stop();
    assert.equal(listeners.size, 0);
  } finally {
    use(prev);
  }
});
