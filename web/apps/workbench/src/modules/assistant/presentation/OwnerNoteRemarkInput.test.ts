import { registerWorkbenchError } from "../../../../scripts/resolveWorkbenchError.mjs";
import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
  url: "https://dokod.test/",
});
const prevGlobals = {
  window: globalThis.window,
  document: globalThis.document,
  Node: globalThis.Node,
  HTMLElement: globalThis.HTMLElement,
  HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
  Event: globalThis.Event,
  KeyboardEvent: globalThis.KeyboardEvent,
  IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
};
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
  Event: dom.window.Event,
  KeyboardEvent: dom.window.KeyboardEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
after(() => {
  Object.assign(globalThis, prevGlobals);
  dom.window.close();
});

const React = (await import("react")).default;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

const toastErrors: string[] = [];
(globalThis as Record<string, unknown>).__remarkToastErrors = toastErrors;
(globalThis as Record<string, unknown>).__remarkReact = React;

const TEXTAREA_STUB_URL =
  "data:text/javascript,export const Textarea = (props) => globalThis.__remarkReact.createElement('textarea', props);";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(msg) { globalThis.__remarkToastErrors.push(String(msg)); } };";
const UTILS_STUB_URL =
  "data:text/javascript,export function isImeKeyboardEvent(e) { return Boolean(e?.isComposing || e?.nativeEvent?.isComposing || e?.keyCode === 229); }";
const I18N_STUB_URL =
  "data:text/javascript,export function useDokodI18n() { return { t: (k) => k }; }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/ui-system/components/textarea") return { url: TEXTAREA_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/ui-system/components/sonner") return { url: SONNER_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/ui-system/utils") return { url: UTILS_STUB_URL, shortCircuit: true };
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") return { url: I18N_STUB_URL, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const raw = readFileSync(fileURLToPath(url), "utf8");
      const { code } = esbuild.transformSync(raw, {
        loader: "tsx",
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
registerWorkbenchError();

const { OwnerNoteRemarkInput } = await import("./OwnerNoteRemarkInput.tsx");

function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
}

describe("OwnerNoteRemarkInput", () => {
  it("cancels draft edits on Escape without triggering onSave on the synchronous blur, and commits on Cmd+Enter", async () => {
    const container = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(container);
    const saved: string[] = [];
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(OwnerNoteRemarkInput, {
            itemId: "note-1",
            savedBody: "Original",
            onSave: async (next) => {
              saved.push(next);
              return { ok: true };
            },
          }),
        );
      });

      const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
      await act(async () => {
        textarea.focus();
        setTextareaValue(textarea, "Abandoned edit");
      });
      assert.equal(textarea.value, "Abandoned edit");

      await act(async () => {
        textarea.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      assert.equal(textarea.value, "Original");
      assert.deepEqual(saved, []);

      // Plain Enter does not submit (allows multi-line notes); Cmd+Enter blurs and commits.
      await act(async () => {
        textarea.focus();
        setTextareaValue(textarea, "Line 1\nLine 2");
        textarea.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      assert.deepEqual(saved, []);

      await act(async () => {
        textarea.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
      });
      assert.deepEqual(saved, ["Line 1\nLine 2"]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("preserves in-progress draft when savedBody updates externally, and surfaces errors via toast if unmounted mid-save", async () => {
    toastErrors.length = 0;
    const container = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(container);
    let resolveSave!: (res: { ok: boolean; error?: string }) => void;
    const saved: string[] = [];
    const root = createRoot(container);
    const onSave = (next: string) => {
      saved.push(next);
      return new Promise<{ ok: boolean; error?: string }>((resolve) => {
        resolveSave = resolve;
      });
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(OwnerNoteRemarkInput, {
            itemId: "note-1",
            savedBody: "Initial",
            onSave,
          }),
        );
      });

      const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
      await act(async () => {
        textarea.focus();
        setTextareaValue(textarea, "Typing local remark");
      });
      assert.equal(textarea.value, "Typing local remark");

      // External update to savedBody must not clobber the dirty draft.
      await act(async () => {
        root.render(
          React.createElement(OwnerNoteRemarkInput, {
            itemId: "note-1",
            savedBody: "Updated elsewhere",
            onSave,
          }),
        );
      });
      assert.equal(textarea.value, "Typing local remark");

      // Blur triggers save, then drawer closes (unmount) before save rejects.
      await act(async () => {
        textarea.blur();
      });
      assert.deepEqual(saved, ["Typing local remark"]);

      await act(async () => {
        root.unmount();
      });
      await act(async () => {
        resolveSave({ ok: false, error: "Network failed" });
        await Promise.resolve();
      });
      assert.deepEqual(toastErrors, ["Network failed"]);
    } finally {
      container.remove();
    }
  });
});
