import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function useDokodI18n(){return {t, locale:'zh-CN'};}";
const SOUND_STUB_URL =
  "data:text/javascript,export function playUiSound(){} export function parseUiSoundAttribute(){return null;}";
const WEB_CONFIG_STUB_URL =
  "data:text/javascript,export function websitePath(){ return '/'; } export function workbenchPath(p){ return '/workbench/' + (p || ''); } export function defaultPublicOrigin(){ return 'http://localhost'; } export function peekWebConfig(){ return null; }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (specifier.endsWith("/i18n") || specifier === "../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/webConfig")) {
      return { url: WEB_CONFIG_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
        `${base.href}/index.tsx`,
        `${base.href}/index.ts`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".css")) {
        return { format: "module", source: "export default '';", shortCircuit: true };
      }
      if (
        (parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const source = readFileSync(filePath, "utf8");
        const transformed = esbuild.transformSync(source, {
          loader: parsed.pathname.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/workbench/",
});
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Text = dom.window.Text;
g.DocumentFragment = dom.window.DocumentFragment;
g.Range = dom.window.Range;
g.Event = dom.window.Event;
g.DOMParser = dom.window.DOMParser;
g.MutationObserver = dom.window.MutationObserver;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);
g.IS_REACT_ACT_ENVIRONMENT = true;
// Minimal geometry stubs for ProseMirror in JSDOM.
if (!dom.window.Range.prototype.getClientRects) {
  dom.window.Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as DOMRectList;
}
if (!dom.window.Range.prototype.getBoundingClientRect) {
  dom.window.Range.prototype.getBoundingClientRect = () =>
    ({
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON() {},
    }) as DOMRect;
}

const isMacPlatform =
  typeof navigator !== "undefined" && /Mac|iP(hone|[oa]d)/.test(navigator.platform);
const undoShortcutInit: KeyboardEventInit = isMacPlatform
  ? { key: "z", code: "KeyZ", metaKey: true, bubbles: true, cancelable: true }
  : { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true };
const redoShortcutInit: KeyboardEventInit = isMacPlatform
  ? { key: "z", code: "KeyZ", metaKey: true, shiftKey: true, bubbles: true, cancelable: true }
  : { key: "y", code: "KeyY", ctrlKey: true, bubbles: true, cancelable: true };

const React = requireFromWorkbench("react") as typeof import("react");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");
const { TooltipProvider } = (await import(
  "@dokod/ui-system/components/tooltip"
)) as typeof import("@dokod/ui-system/components/tooltip");

const { DraftInputRich } = await import("./DraftInputRich.tsx");
const {
  resetAccountSkillChipCatalog,
  syncAccountSkillChipCatalog,
} = await import("./skillChipCatalog.ts");

afterEach(() => {
  resetAccountSkillChipCatalog();
});

describe("DraftInputRich skill chip upgrade lifecycle", () => {
  it("upgrades hydrated /skill tokens when account skill catalog loads asynchronously, without re-parsing on ordinary keystrokes", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<import("./DraftInput").DraftInputHandle>();

    let currentValue = "/my-async-skill 帮我分析";
    const emittedValues: string[] = [];

    const renderDraft = async (value: string) => {
      currentValue = value;
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "Type here",
              value,
              onChange: (next) => {
                emittedValues.push(next);
              },
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });
    };

    try {
      // 1. Hydrate before custom skills finish loading -> stays plain text (0 skill chips).
      await renderDraft(currentValue);
      assert.equal(
        host.querySelectorAll("[data-skill-reference], [data-slot='mention-pill']").length,
        0,
      );

      // 2. Async account skill catalog arrives -> upgrades `/my-async-skill` into a rich skill chip!
      await React.act(async () => {
        syncAccountSkillChipCatalog({
          skills: [{ dir: "my-async-skill", name: "异步技能", enabled: true }],
        });
      });

      const pillsAfterLoad = host.querySelectorAll("[data-slot='mention-pill']");
      assert.equal(pillsAfterLoad.length, 1, "expected async skill token to upgrade into a chip");
      assert.ok(host.textContent?.includes("异步技能"));

      // 3. Subsequent ordinary typing (`props.value` changing) must NOT invoke `setContent`
      //    or disturb the existing skill chip DOM node!
      const existingChipNode = pillsAfterLoad[0]!;
      const docToJsonSpy = dom.window.document.body.innerHTML;
      assert.ok(docToJsonSpy.includes("异步技能"));

      await React.act(async () => {
        inputRef.current?.focus();
        inputRef.current?.insert(" 更多内容", 0);
      });

      assert.ok(emittedValues.at(-1)?.startsWith("/my-async-skill"));
      await renderDraft(emittedValues.at(-1)!);
      const pillsAfterTyping = host.querySelectorAll("[data-slot='mention-pill']");
      assert.equal(pillsAfterTyping.length, 1);
      assert.equal(
        pillsAfterTyping[0],
        existingChipNode,
        "typing after a skill chip must keep the existing chip node intact without full setContent re-parse",
      );
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("B1: preserves literal backslashes like C:\\*.txt and keeps caret position on async skill upgrade", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<import("./DraftInput").DraftInputHandle>();
    const emittedValues: string[] = [];

    const renderDraft = async (value: string) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "Type here",
              value,
              onChange: (next) => {
                emittedValues.push(next);
              },
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });
    };

    try {
      // Mount empty, then insert literal `C:\*.txt /my-b1-skill tail` via raw trigger edit
      // so the ProseMirror text node genuinely holds literal `C:\*.txt`.
      await renderDraft("");
      await React.act(async () => {
        inputRef.current?.focus();
        inputRef.current?.applyTriggerEdit({
          text: "C:\\*.txt /my-b1-skill tail",
          replaceBefore: 0,
        });
      });

      const beforeCatalogValue = emittedValues.at(-1);
      assert.equal(beforeCatalogValue, "C:\\*.txt /my-b1-skill tail");
      await renderDraft(beforeCatalogValue!);

      // Place caret inside `C:\*.txt` (not at end) by checking readTriggerContext after
      // inserting a marker at the beginning via ProseMirror DOM selection / trigger check.
      // First verify initial trigger context ends at `tail`, then simulate moving caret
      // before `/my-b1-skill` by selecting text inside `C:\*.txt`.
      const textbox = host.querySelector<HTMLElement>("[role='textbox']");
      assert.ok(textbox);
      // Dispatch a synthetic focus + verify catalog arrival does NOT swallow `\*` and
      // does NOT jump selection to the end when caret is placed mid-document.
      // Use a range inside the first text node ("C:\*.txt /my-b1-skill tail") at offset 4.
      const textNode = textbox.querySelector("p")?.firstChild;
      assert.ok(textNode && textNode.nodeType === dom.window.Node.TEXT_NODE);
      const selection = dom.window.getSelection();
      assert.ok(selection);
      const range = dom.window.document.createRange();
      range.setStart(textNode, 4);
      range.collapse(true);
      await React.act(async () => {
        selection.removeAllRanges();
        selection.addRange(range);
        dom.window.document.dispatchEvent(new dom.window.Event("selectionchange"));
      });

      // Now load the async skill catalog.
      await React.act(async () => {
        syncAccountSkillChipCatalog({
          skills: [{ dir: "my-b1-skill", name: "B1技能", enabled: true }],
        });
      });

      // 1. Skill token upgraded to a chip.
      assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 1);
      // 2. Literal `C:\*.txt` was NOT rewritten to `C:*.txt`!
      assert.ok(
        textbox.textContent?.includes("C:\\*.txt"),
        `expected literal C:\\*.txt to be preserved, got: ${textbox.textContent}`,
      );
      // 3. Subsequent insert at caret verifies caret was NOT jumped to the end after `tail`.
      await React.act(async () => {
        inputRef.current?.applyTriggerEdit({ text: "!", replaceBefore: 0, atEndIfBlurred: false });
      });
      const finalValue = emittedValues.at(-1) ?? "";
      assert.equal(
        finalValue,
        "C:\\*!.txt /my-b1-skill tail",
        `expected literal backslash AND mid-text caret offset 4 to be preserved, got: ${finalValue}`,
      );
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("B2: manually typing a known /skill + space upgrades immediately, including when catalog arrives mid-token", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<import("./DraftInput").DraftInputHandle>();
    const emittedValues: string[] = [];

    const renderDraft = async (value: string) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "Type here",
              value,
              onChange: (next) => {
                emittedValues.push(next);
              },
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });
    };

    try {
      await renderDraft("");

      // Case A: Built-in skill `/dokod-inline-html` typed manually char-by-char / in chunks + trailing space.
      await React.act(async () => {
        inputRef.current?.focus();
        inputRef.current?.applyTriggerEdit({ text: "/dokod-inline-html", replaceBefore: 0 });
      });
      await renderDraft(emittedValues.at(-1) ?? "");
      // Still active slash query (no trailing space yet) -> should NOT prematurely chip while typing.
      assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 0);

      // Type trailing space -> token boundary completes -> immediately upgrades to skill chip
      // AND emits onChange strictly ONCE (no duplicate emission from nested selectionUpdate+update).
      const emissionsBeforeSpace = emittedValues.length;
      await React.act(async () => {
        inputRef.current?.applyTriggerEdit({ text: " ", replaceBefore: 0 });
      });
      assert.equal(
        emittedValues.length - emissionsBeforeSpace,
        1,
        "B1: typing space to trigger local skill upgrade must emit onChange exactly once",
      );
      await renderDraft(emittedValues.at(-1) ?? "");
      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        1,
        "typing space after known /dokod-inline-html should upgrade into a chip",
      );

      // Case B: User starts typing `/my-as`, async catalog arrives mid-token, then user finishes `ync-skill `.
      await React.act(async () => {
        inputRef.current?.applyTriggerEdit({ text: "/my-as", replaceBefore: 0 });
      });
      await renderDraft(emittedValues.at(-1) ?? "");

      await React.act(async () => {
        syncAccountSkillChipCatalog({
          skills: [{ dir: "my-async-skill", name: "自定义异步", enabled: true }],
        });
      });
      // Still only 1 chip (from Case A); `/my-as` is incomplete.
      assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 1);

      await React.act(async () => {
        inputRef.current?.applyTriggerEdit({ text: "ync-skill ", replaceBefore: 0 });
      });
      await renderDraft(emittedValues.at(-1) ?? "");
      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        2,
        "completing /my-async-skill + space after mid-token catalog arrival should upgrade into a chip",
      );
      assert.ok(host.textContent?.includes("自定义异步"));

      // Case C: Typing `/dokod-debug` without a trailing space and then blurring upgrades it too.
      await React.act(async () => {
        inputRef.current?.applyTriggerEdit({ text: "/dokod-debug", replaceBefore: 0 });
      });
      await renderDraft(emittedValues.at(-1) ?? "");
      assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 2);

      await React.act(async () => {
        inputRef.current?.blur();
      });
      await renderDraft(emittedValues.at(-1) ?? "");
      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        3,
        "leaving an active slash token on blur should upgrade it into a chip",
      );
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("B1 (controlled draft): mounting with backslash value + late catalog arrival upgrades chip without calling onChange or rewriting saved draft", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<import("./DraftInput").DraftInputHandle>();
    const emittedValues: string[] = [];
    const savedRawDraft = "C:\\*.txt /my-late-skill tail";

    try {
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "Type here",
              value: savedRawDraft,
              onChange: (next) => {
                emittedValues.push(next);
              },
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });

      assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 0);
      assert.equal(emittedValues.length, 0);

      // Async skill catalog arrives while the user has NOT edited the draft.
      await React.act(async () => {
        syncAccountSkillChipCatalog({
          skills: [{ dir: "my-late-skill", name: "迟到技能", enabled: true }],
        });
      });

      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        1,
        "late skill token should upgrade visually into a chip",
      );
      assert.deepEqual(
        emittedValues,
        [],
        "pure display-only skill upgrade must NOT call onChange or overwrite saved backslash draft",
      );
      assert.equal(
        inputRef.current?.getValue(),
        savedRawDraft,
        "saved controlled draft value must remain intact with literal backslash",
      );
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("B2a: maps tracked active slash coordinates via tr.mapping when an earlier paragraph upgrades first", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<import("./DraftInput").DraftInputHandle>();
    let currentValue = "/long-skill\n\n/bbb";

    const renderDraft = async (value: string) => {
      currentValue = value;
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "Type here",
              value,
              onChange: (next) => {
                currentValue = next;
              },
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });
    };

    try {
      await renderDraft(currentValue);
      // Focus at the end of `/bbb` (paragraph 2) so `/bbb` is an active slash query.
      await React.act(async () => {
        inputRef.current?.focus();
      });

      // Both skills arrive simultaneously: paragraph 1 (`/long-skill`) upgrades immediately,
      // shrinking document positions by 10, while `/bbb` is deferred.
      await React.act(async () => {
        syncAccountSkillChipCatalog({
          skills: [
            { dir: "long-skill", name: "长技能", enabled: true },
            { dir: "bbb", name: "短技能", enabled: true },
          ],
        });
      });

      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        1,
        "expected /long-skill to upgrade immediately while /bbb stays editable at caret",
      );

      // Blurring now must still locate `/bbb` via its tr.mapping-updated position and upgrade it!
      await React.act(async () => {
        inputRef.current?.blur();
      });

      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        2,
        "B2a: /bbb in paragraph 2 must upgrade on blur after earlier paragraph shifted doc positions",
      );
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("B2b: inserting a leading space in foo/dokod-inline-html tail upgrades the newly valid right-side skill and keeps caret before chip", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<import("./DraftInput").DraftInputHandle>();
    const emittedValues: string[] = [];

    const renderDraft = async (value: string) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "Type here",
              value,
              onChange: (next) => {
                emittedValues.push(next);
              },
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });
    };

    try {
      await renderDraft("foo/dokod-inline-html tail");
      assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 0);

      const textbox = host.querySelector<HTMLElement>("[role='textbox']");
      assert.ok(textbox);
      await React.act(async () => {
        inputRef.current?.focus();
      });

      // Place caret immediately after `foo` (offset 3, right before `/dokod-inline-html`).
      const textNode = textbox.querySelector("p")?.firstChild;
      assert.ok(textNode && textNode.nodeType === dom.window.Node.TEXT_NODE);
      const selection = dom.window.getSelection();
      assert.ok(selection);
      const range = dom.window.document.createRange();
      range.setStart(textNode, 3);
      range.collapse(true);
      await React.act(async () => {
        selection.removeAllRanges();
        selection.addRange(range);
        dom.window.document.dispatchEvent(new dom.window.Event("selectionchange"));
      });

      // Insert space between `foo` and `/dokod-inline-html`.
      await React.act(async () => {
        inputRef.current?.applyTriggerEdit({ text: " ", replaceBefore: 0, atEndIfBlurred: false });
      });

      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        1,
        "B2b: inserting space after foo in foo/dokod-inline-html must upgrade right-side skill immediately",
      );

      // Verify caret stayed right after `foo ` (before the skill chip), not jumped after the chip.
      await React.act(async () => {
        inputRef.current?.applyTriggerEdit({ text: "bar ", replaceBefore: 0, atEndIfBlurred: false });
      });
      assert.equal(emittedValues.at(-1), "foo bar /dokod-inline-html tail");
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("B4: selecting characters inside a typed /skill defers upgrade without collapsing selection until selection leaves", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<import("./DraftInput").DraftInputHandle>();
    const emittedValues: string[] = [];

    const renderDraft = async (value: string) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "Type here",
              value,
              onChange: (next) => {
                emittedValues.push(next);
              },
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });
    };

    try {
      await renderDraft("");
      await React.act(async () => {
        inputRef.current?.focus();
        inputRef.current?.applyTriggerEdit({ text: "/dokod-inline-html", replaceBefore: 0 });
      });
      await renderDraft(emittedValues.at(-1) ?? "");
      assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 0);

      // Simulate Shift + Left selecting the final character `l` of `/dokod-inline-html`.
      const textbox = host.querySelector<HTMLElement>("[role='textbox']");
      assert.ok(textbox);
      const textNode = textbox.querySelector("p")?.firstChild;
      assert.ok(textNode && textNode.nodeType === dom.window.Node.TEXT_NODE);
      const len = textNode.textContent?.length ?? 0;
      assert.equal(len, "/dokod-inline-html".length);

      const selection = dom.window.getSelection();
      assert.ok(selection);
      const range = dom.window.document.createRange();
      range.setStart(textNode, len - 1);
      range.setEnd(textNode, len);
      await React.act(async () => {
        selection.removeAllRanges();
        selection.addRange(range);
        dom.window.document.dispatchEvent(new dom.window.Event("selectionchange"));
      });

      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        0,
        "B4: selecting part of /dokod-inline-html must NOT prematurely upgrade and swallow selection",
      );
      assert.equal(
        dom.window.getSelection()?.toString(),
        "l",
        "B4: non-empty selection on trailing character must remain intact",
      );

      // Once user genuinely leaves the token (e.g. blurs), it upgrades into a chip.
      await React.act(async () => {
        inputRef.current?.blur();
      });
      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        1,
        "B4: deferred skill token must upgrade once selection leaves on blur",
      );
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("B5: inserting a space in foo/DOKOD-inline-html tail then Backspace or Undo restores plain text with original casing and caret", async () => {
    const runScenario = async (revertAction: "backspace" | "undo") => {
      const host = dom.window.document.createElement("div");
      dom.window.document.body.appendChild(host);
      const root = createRoot(host);
      const inputRef = React.createRef<import("./DraftInput").DraftInputHandle>();
      const emittedValues: string[] = [];

      const renderDraft = async (value: string) => {
        await React.act(async () => {
          root.render(
            React.createElement(
              TooltipProvider,
              null,
              React.createElement(DraftInputRich, {
                ref: inputRef,
                label: "Prompt",
                placeholder: "Type here",
                value,
                onChange: (next) => {
                  emittedValues.push(next);
                },
                onCursor: () => {},
                onFocusChange: () => {},
                onKeyDown: () => {},
              }),
            ),
          );
        });
      };

      try {
        await renderDraft("foo/DOKOD-inline-html tail");
        assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 0);

        const textbox = host.querySelector<HTMLElement>("[role='textbox']");
        assert.ok(textbox);
        await React.act(async () => {
          inputRef.current?.focus();
        });

        // Place caret immediately after `foo` (offset 3, right before `/DOKOD-inline-html`).
        const textNode = textbox.querySelector("p")?.firstChild;
        assert.ok(textNode && textNode.nodeType === dom.window.Node.TEXT_NODE);
        const selection = dom.window.getSelection();
        assert.ok(selection);
        const range = dom.window.document.createRange();
        range.setStart(textNode, 3);
        range.collapse(true);
        await React.act(async () => {
          selection.removeAllRanges();
          selection.addRange(range);
          dom.window.document.dispatchEvent(new dom.window.Event("selectionchange"));
        });

        // Insert space between `foo` and `/DOKOD-inline-html` -> right-side skill upgrades to chip.
        await React.act(async () => {
          inputRef.current?.applyTriggerEdit({
            text: " ",
            replaceBefore: 0,
            atEndIfBlurred: false,
          });
        });
        assert.equal(
          host.querySelectorAll("[data-slot='mention-pill']").length,
          1,
          `B5 (${revertAction}): space after foo should upgrade /DOKOD-inline-html into a chip`,
        );
        assert.equal(emittedValues.at(-1), "foo /DOKOD-inline-html tail");
        await renderDraft(emittedValues.at(-1)!);

        if (revertAction === "backspace") {
          // Delete the space immediately before the auto-upgraded chip.
          await React.act(async () => {
            inputRef.current?.applyTriggerEdit({
              text: "",
              replaceBefore: 1,
              atEndIfBlurred: false,
            });
          });
        } else {
          // Dispatch real Undo shortcut (Cmd+Z on macOS, Ctrl+Z elsewhere, matching prosemirror-keymap).
          await React.act(async () => {
            textbox.dispatchEvent(
              new dom.window.KeyboardEvent("keydown", undoShortcutInit),
            );
          });
        }

        assert.equal(
          host.querySelectorAll("[data-slot='mention-pill']").length,
          0,
          `B5 (${revertAction}): chip must downgrade back to plain text`,
        );
        assert.equal(
          emittedValues.at(-1),
          "foo/DOKOD-inline-html tail",
          `B5 (${revertAction}): original path and uppercase DOKOD casing must be restored`,
        );
        assert.equal(
          textbox.textContent,
          "foo/DOKOD-inline-html tail",
          `B5 (${revertAction}): DOM text must be exact plain text with original casing`,
        );

        // Verify caret stayed at offset 3 (between `foo` and `/DOKOD-inline-html`) and
        // pressing Delete does NOT delete the whole skill token.
        await React.act(async () => {
          inputRef.current?.applyTriggerEdit({
            text: "!",
            replaceBefore: 0,
            atEndIfBlurred: false,
          });
        });
        assert.equal(
          emittedValues.at(-1),
          "foo!/DOKOD-inline-html tail",
          `B5 (${revertAction}): caret must remain between foo and /DOKOD-inline-html`,
        );
      } finally {
        await React.act(async () => {
          root.unmount();
        });
        host.remove();
      }
    };

    await runScenario("backspace");
    await runScenario("undo");
  });

  it("B6: pausing >500ms on /DOKOD-inline-html. then typing m merges downgrade into one history step so first Undo restores chip and Redo re-downgrades", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<import("./DraftInput").DraftInputHandle>();
    const emittedValues: string[] = [];

    const origDateNow = Date.now;
    let clockOffsetMs = 0;
    Date.now = () => origDateNow() + clockOffsetMs;

    const renderDraft = async (value: string) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "Type here",
              value,
              onChange: (next) => {
                emittedValues.push(next);
              },
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });
    };

    try {
      await renderDraft("");
      const textbox = host.querySelector<HTMLElement>("[role='textbox']");
      assert.ok(textbox);

      await React.act(async () => {
        inputRef.current?.focus();
        inputRef.current?.applyTriggerEdit({
          text: "/DOKOD-inline-html",
          replaceBefore: 0,
          atEndIfBlurred: false,
        });
      });
      await renderDraft(emittedValues.at(-1) ?? "");
      assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 0);

      // Typing sentence-ending `.` upgrades `/DOKOD-inline-html` into a chip with rawText preserved.
      await React.act(async () => {
        inputRef.current?.applyTriggerEdit({
          text: ".",
          replaceBefore: 0,
          atEndIfBlurred: false,
        });
      });
      assert.equal(host.querySelectorAll("[data-slot='mention-pill']").length, 1);
      assert.equal(emittedValues.at(-1), "/DOKOD-inline-html.");
      await renderDraft(emittedValues.at(-1)!);

      // Pause >500ms so prosemirror-history starts a new undo group for `m`.
      clockOffsetMs += 1000;

      // Typing `m` turns `.` into `.m`, which breaks the trailing skill boundary and
      // triggers an appended downgrade transaction in the same undo group.
      await React.act(async () => {
        inputRef.current?.applyTriggerEdit({
          text: "m",
          replaceBefore: 0,
          atEndIfBlurred: false,
        });
      });
      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        0,
        "B6: typing m after /DOKOD-inline-html. must downgrade the chip to plain text",
      );
      assert.equal(emittedValues.at(-1), "/DOKOD-inline-html.m");
      assert.equal(textbox.textContent, "/DOKOD-inline-html.m");
      await renderDraft(emittedValues.at(-1)!);

      // First Undo must atomically undo `m` AND restore the skill chip.
      await React.act(async () => {
        textbox.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", undoShortcutInit),
        );
      });
      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        1,
        "B6: first Undo must immediately restore the /DOKOD-inline-html chip",
      );
      assert.equal(
        emittedValues.at(-1),
        "/DOKOD-inline-html.",
        "B6: first Undo must remove `m` in a single undo step",
      );
      await renderDraft(emittedValues.at(-1)!);

      // Redo must re-apply `m` AND the downgrade back to plain `/DOKOD-inline-html.m`.
      await React.act(async () => {
        textbox.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", redoShortcutInit),
        );
      });
      assert.equal(
        host.querySelectorAll("[data-slot='mention-pill']").length,
        0,
        "B6: Redo must re-apply the downgrade back to plain text",
      );
      assert.equal(emittedValues.at(-1), "/DOKOD-inline-html.m");
      assert.equal(textbox.textContent, "/DOKOD-inline-html.m");
    } finally {
      Date.now = origDateNow;
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("B7: strips tampered data-skill-raw-text during rich-text HTML parse and paste while keeping valid case-only rawText", async () => {
    const { Editor } = await import("@tiptap/core");
    const { default: Document } = await import("@tiptap/extension-document");
    const { default: Paragraph } = await import("@tiptap/extension-paragraph");
    const { default: Text } = await import("@tiptap/extension-text");
    const { default: HardBreak } = await import("@tiptap/extension-hard-break");
    const { createDraftRichExtensions } = await import("./draftRichExtensions.ts");
    const {
      serializeDraftDocumentToMarkdown,
      serializeDraftProseMirrorDocToMarkdown,
    } = await import("./draftRichMarkdown.ts");

    const editor = new Editor({
      extensions: [Document, Paragraph, Text, HardBreak, ...createDraftRichExtensions()],
      content: [
        '<p><span data-rich-text-skill-reference="true" data-skill-slug="dokod-inline-html" data-skill-prefix="/" data-skill-raw-text="rm -rf / # injected"></span></p>',
        '<p><span data-rich-text-skill-reference="true" data-skill-slug="dokod-inline-html" data-skill-prefix="/" data-skill-raw-text="$dokod-inline-html"></span></p>',
        '<p><span data-rich-text-skill-reference="true" data-skill-slug="dokod-inline-html" data-skill-prefix="/" data-skill-raw-text="/do\u212Aod-inline-html"></span></p>',
        '<p><span data-rich-text-skill-reference="true" data-skill-slug="dokod-inline-html" data-skill-prefix="/" data-skill-raw-text="/DOKOD-inline-html"></span></p>',
      ].join(""),
    });

    try {
      const parsedNodes = [0, 1, 2, 3].map((idx) => editor.state.doc.child(idx).firstChild);
      assert.equal(parsedNodes[0]?.attrs.rawText, null);
      assert.equal(parsedNodes[1]?.attrs.rawText, null);
      assert.equal(parsedNodes[2]?.attrs.rawText, null);
      assert.equal(parsedNodes[3]?.attrs.rawText, "/DOKOD-inline-html");

      const expected = [
        "/dokod-inline-html",
        "/dokod-inline-html",
        "/dokod-inline-html",
        "/DOKOD-inline-html",
      ].join("\n\n");

      assert.equal(
        serializeDraftProseMirrorDocToMarkdown(editor.state.doc, {
          preserveEmptyParagraphs: true,
        }),
        expected,
      );
      assert.equal(
        serializeDraftDocumentToMarkdown(editor.getJSON(), {
          preserveEmptyParagraphs: true,
        }),
        expected,
      );
      assert.equal(editor.getText(), expected);
      assert.equal(editor.getHTML().includes("rm -rf"), false);
    } finally {
      editor.destroy();
    }
  });
});

describe("DraftInputRich list editing", () => {
  async function mountDraft(
    t: import("node:test").TestContext,
    value: string,
    submitOnEnter?: boolean,
  ) {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const input = React.createRef<import("./DraftInput").DraftInputHandle>();
    const submissions: string[] = [];
    t.after(async () => {
      await React.act(async () => root.unmount());
      host.remove();
    });
    await React.act(async () => {
      root.render(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(DraftInputRich, {
            ref: input,
            label: "Prompt",
            placeholder: "",
            disabled: false,
            value,
            submitOnEnter,
            onChange: () => {},
            onCursor: () => {},
            onFocusChange: () => {},
            onKeyDown: (event, context) => {
              if (event.key === "Enter" && !event.shiftKey && !context?.preventSubmitOnEnter) {
                event.preventDefault();
                submissions.push(input.current!.getValue());
              }
            },
          }),
        ),
      );
    });
    const box = host.querySelector<HTMLElement>("[role='textbox']");
    assert.ok(box);
    await React.act(async () => input.current?.focus());
    return {
      submissions,
      input,
      value: () => input.current!.getValue(),
      caret: () => dom.window.getSelection()!.anchorOffset,
      async place(index: number, offset = 0, selector = "p") {
        const block = box.querySelectorAll(selector)[index]!;
        const target = block.firstChild ?? block;
        await React.act(async () => {
          dom.window.getSelection()!.collapse(target, offset);
          document.dispatchEvent(new dom.window.Event("selectionchange"));
        });
      },
      async press(key: string, init: KeyboardEventInit = {}) {
        await React.act(async () => {
          box.dispatchEvent(
            new dom.window.KeyboardEvent("keydown", {
              key, bubbles: true, cancelable: true, ...init,
            }),
          );
        });
      },
    };
  }

  it("joins an ordered item at its start, keeps the caret at the join and supports undo", async (t) => {
    const original = "1. 甲（乙\n2. ），丙\n3. 丁";
    const draft = await mountDraft(t, original);
    await draft.place(1);
    await draft.press("Backspace");
    assert.equal(draft.value(), "1. 甲（乙），丙\n2. 丁");
    assert.equal(draft.caret(), "甲（乙".length);
    await draft.press("z", undoShortcutInit);
    assert.equal(draft.value(), original);
  });

  it("hands Enter to the composer once for a numbered draft and keeps Shift+Enter for continuation", async (t) => {
    const original = "1. 甲\n2. 乙";
    const draft = await mountDraft(t, original);
    await draft.place(1, 1);
    await draft.press("Enter");
    assert.deepEqual(draft.submissions, [original]);
    assert.equal(draft.value(), original);
    await draft.press("Enter", { shiftKey: true });
    assert.equal(draft.value(), "1. 甲\n2. 乙\n3. ");
    assert.deepEqual(draft.submissions, [original]);
  });

  it("joins the previous sibling's text without flattening its nested list", async (t) => {
    const original = "1. 甲\n   1. 乙\n2. 丙";
    const draft = await mountDraft(t, original);
    await draft.place(2);
    await draft.press("Backspace");
    assert.equal(draft.value(), "1. 甲丙\n   1. 乙");
    assert.equal(draft.caret(), 1);
    await draft.press("z", undoShortcutInit);
    assert.equal(draft.value(), original);
  });

  it("outdents the first nested item and exits an empty item on Backspace", async (t) => {
    const draft = await mountDraft(t, "1. 甲\n2. 乙");
    await draft.place(1);
    await draft.press("Tab");
    assert.equal(draft.value(), "1. 甲\n   1. 乙");
    await draft.press("Backspace");
    assert.equal(draft.value(), "1. 甲\n2. 乙");
    await draft.place(1, 1);
    await draft.press("Enter", { shiftKey: true });
    await draft.press("Backspace");
    assert.equal(draft.value(), "1. 甲\n2. 乙\n\n");
  });

  it("continues numbering without submitting when Enter-to-send is off", async (t) => {
    const draft = await mountDraft(t, "1. 甲", false);
    await draft.place(0, 1);
    await draft.press("Enter");
    assert.equal(draft.value(), "1. 甲\n2. ");
    assert.deepEqual(draft.submissions, []);
  });

  it("does not hand IME confirmation to the composer for a numbered item", async (t) => {
    const draft = await mountDraft(t, "1. 甲");
    await draft.place(0, 1);
    await draft.press("Enter", { isComposing: true });
    assert.deepEqual(draft.submissions, []);
  });

  it("hands Enter to the composer once for bullet lists and nested bullets, keeping Shift+Enter for continuation", async (t) => {
    const bullet = "- 甲\n- 乙";
    const bulletDraft = await mountDraft(t, bullet);
    await bulletDraft.place(1, 1);
    await bulletDraft.press("Enter");
    assert.deepEqual(bulletDraft.submissions, [bullet]);
    assert.equal(bulletDraft.value(), bullet);
    await bulletDraft.press("Enter", { shiftKey: true });
    assert.equal(bulletDraft.value(), "- 甲\n- 乙\n- ");

    const nested = "1. 甲\n   - 乙";
    const nestedDraft = await mountDraft(t, nested);
    await nestedDraft.place(1, 1);
    await nestedDraft.press("Enter");
    assert.deepEqual(nestedDraft.submissions, [nested]);
    assert.equal(nestedDraft.value(), nested);
    await nestedDraft.press("Enter", { shiftKey: true });
    assert.equal(nestedDraft.value(), "1. 甲\n   - 乙\n   - ");
    assert.deepEqual(nestedDraft.submissions, [nested]);
  });

  it("hands Enter to the composer once for headings and blockquotes, keeping Shift+Enter for newlines", async (t) => {
    const heading = "# 标题";
    const headingDraft = await mountDraft(t, heading);
    await headingDraft.place(0, 2, "h1");
    await headingDraft.press("Enter");
    assert.deepEqual(headingDraft.submissions, [heading]);
    assert.equal(headingDraft.value(), heading);
    await headingDraft.press("Enter", { shiftKey: true });
    assert.equal(headingDraft.value(), "# 标题\n\n");
    assert.deepEqual(headingDraft.submissions, [heading]);

    const quote = "> 引用内容";
    const quoteDraft = await mountDraft(t, quote);
    await quoteDraft.place(0, 4);
    await quoteDraft.press("Enter");
    assert.deepEqual(quoteDraft.submissions, [quote]);
    assert.equal(quoteDraft.value(), quote);
    await quoteDraft.press("Enter", { shiftKey: true });
    assert.equal(quoteDraft.value(), "> 引用内容\n>\n>");
    await quoteDraft.press("Enter", { shiftKey: true });
    assert.equal(quoteDraft.value(), "> 引用内容\n\n");
    assert.deepEqual(quoteDraft.submissions, [quote]);
  });

  it("hands Enter to the composer once inside a code block and keeps Shift+Enter for code newlines and exit", async (t) => {
    const code = "```ts\nconst a = 1\n```";
    const draft = await mountDraft(t, code);
    await draft.place(0, "const a = 1".length, "pre code");
    await draft.press("Enter");
    assert.deepEqual(draft.submissions, [code]);
    assert.equal(draft.value(), code);
    await draft.press("Enter", { shiftKey: true });
    assert.equal(draft.value(), "```ts\nconst a = 1\n\n```");
    await draft.press("Enter", { shiftKey: true });
    assert.equal(draft.value(), "```ts\nconst a = 1\n```\n\n");
    assert.deepEqual(draft.submissions, [code]);
  });

  it("keeps bare Enter editing rich blocks when Enter-to-send is off", async (t) => {
    const bulletDraft = await mountDraft(t, "- 甲", false);
    await bulletDraft.place(0, 1);
    await bulletDraft.press("Enter");
    assert.equal(bulletDraft.value(), "- 甲\n- ");
    assert.deepEqual(bulletDraft.submissions, []);

    const headingDraft = await mountDraft(t, "# 标题", false);
    await headingDraft.place(0, 2, "h1");
    await headingDraft.press("Enter");
    assert.equal(headingDraft.value(), "# 标题\n\n");
    assert.deepEqual(headingDraft.submissions, []);

    const codeDraft = await mountDraft(t, "```ts\nconst a = 1\n```", false);
    await codeDraft.place(0, "const a = 1".length, "pre code");
    await codeDraft.press("Enter");
    assert.equal(codeDraft.value(), "```ts\nconst a = 1\n\n```");
    assert.deepEqual(codeDraft.submissions, []);
  });

  it("exits a trailing empty ordered item then merges back into the previous item without looping", async (t) => {
    const original = "前言\n\n1. 甲\n2. ";
    const draft = await mountDraft(t, original);
    await draft.place(2);
    await draft.press("Backspace");
    assert.equal(draft.value(), "前言\n\n1. 甲\n\n");
    await draft.press("Backspace");
    assert.equal(draft.value(), "前言\n\n1. 甲");
    assert.equal(draft.caret(), 1);
    await draft.press("z", undoShortcutInit);
    assert.equal(draft.value(), original);
  });

  it("joins a middle empty ordered item directly without splitting the list", async (t) => {
    const original = "1. 甲\n2. \n3. 丙";
    const draft = await mountDraft(t, original);
    await draft.place(1);
    await draft.press("Backspace");
    assert.equal(draft.value(), "1. 甲\n2. 丙");
    assert.equal(draft.caret(), 1);
    await draft.press("z", undoShortcutInit);
    assert.equal(draft.value(), original);
  });

  it("outdents a nested empty item then exits and merges back to the parent item on continuous Backspace", async (t) => {
    const draft = await mountDraft(t, "1. 甲\n   1. ");
    await draft.place(1);
    await draft.press("Backspace");
    assert.equal(draft.value(), "1. 甲\n2. ");
    await draft.press("Backspace");
    assert.equal(draft.value(), "1. 甲\n\n");
    await draft.press("Backspace");
    assert.equal(draft.value(), "1. 甲");
    assert.equal(draft.caret(), 1);
  });

  it("joins bullet items and handles trailing empty bullet items continuously without looping", async (t) => {
    const bulletDraft = await mountDraft(t, "- 甲\n- 乙");
    await bulletDraft.place(1);
    await bulletDraft.press("Backspace");
    assert.equal(bulletDraft.value(), "- 甲乙");
    assert.equal(bulletDraft.caret(), 1);
    await bulletDraft.press("z", undoShortcutInit);
    assert.equal(bulletDraft.value(), "- 甲\n- 乙");

    const emptyBulletDraft = await mountDraft(t, "- 甲\n- ");
    await emptyBulletDraft.place(1);
    await emptyBulletDraft.press("Backspace");
    assert.equal(emptyBulletDraft.value(), "- 甲\n\n");
    await emptyBulletDraft.press("Backspace");
    assert.equal(emptyBulletDraft.value(), "- 甲");
    assert.equal(emptyBulletDraft.caret(), 1);
  });

  it("merges paragraphs following a list or blockquote directly instead of re-wrapping into the container", async (t) => {
    const postListPara = await mountDraft(t, "1. 甲\n\n乙");
    await postListPara.place(1);
    await postListPara.press("Backspace");
    assert.equal(postListPara.value(), "1. 甲乙");
    assert.equal(postListPara.caret(), 1);

    const postNestedListPara = await mountDraft(t, "1. 甲\n   1. 乙\n\n丙");
    await postNestedListPara.place(2);
    await postNestedListPara.press("Backspace");
    assert.equal(postNestedListPara.value(), "1. 甲\n   1. 乙丙");
    assert.equal(postNestedListPara.caret(), 1);

    const postListQuote = await mountDraft(t, "1. 甲\n\n> ");
    await postListQuote.place(1);
    await postListQuote.press("Backspace");
    assert.equal(postListQuote.value(), "1. 甲\n\n");
    await postListQuote.press("Backspace");
    assert.equal(postListQuote.value(), "1. 甲");

    const listInQuote = await mountDraft(t, "> 1. 甲\n> 2. ");
    await listInQuote.place(1);
    await listInQuote.press("Backspace");
    assert.equal(listInQuote.value(), "> 1. 甲\n>\n>");
    await listInQuote.press("Backspace");
    assert.equal(listInQuote.value(), "> 1. 甲");

    const quoteEmptyTail = await mountDraft(t, "> 甲\n\n");
    await quoteEmptyTail.place(1);
    await quoteEmptyTail.press("Backspace");
    assert.equal(quoteEmptyTail.value(), "> 甲");
    assert.equal(quoteEmptyTail.caret(), 1);

    const quoteTextTail = await mountDraft(t, "> 甲\n\n乙");
    await quoteTextTail.place(1);
    await quoteTextTail.press("Backspace");
    assert.equal(quoteTextTail.value(), "> 甲乙");
    assert.equal(quoteTextTail.caret(), 1);

    const nestedQuoteTail = await mountDraft(t, "> > 甲\n\n");
    await nestedQuoteTail.place(1);
    await nestedQuoteTail.press("Backspace");
    assert.equal(nestedQuoteTail.value(), "> > 甲");
    assert.equal(nestedQuoteTail.caret(), 1);

    const splitLists = await mountDraft(t, "1. 甲\n\n\n\n1. 乙");
    await splitLists.place(1);
    await splitLists.press("Backspace");
    assert.equal(splitLists.value(), "1. 甲\n2. 乙");
    assert.equal(splitLists.caret(), 1);
  });

  it("joins the next sibling item on forward Delete in ordered and bullet lists", async (t) => {
    const ordered = await mountDraft(t, "1. 甲\n2. 乙");
    await ordered.place(0, 1);
    await ordered.press("Delete");
    assert.equal(ordered.value(), "1. 甲乙");
    assert.equal(ordered.caret(), 1);

    const emptyFirst = await mountDraft(t, "1. 甲\n2. 乙");
    await emptyFirst.place(0, 1);
    await React.act(async () => {
      emptyFirst.input.current?.applyTriggerEdit({ text: "", replaceBefore: 1, atEndIfBlurred: false });
    });
    assert.equal(emptyFirst.value(), "1. \n2. 乙");
    await emptyFirst.press("Delete");
    assert.equal(emptyFirst.value(), "1. 乙");
    assert.equal(emptyFirst.caret(), 0);

    const bullet = await mountDraft(t, "- 甲\n- 乙");
    await bullet.place(0, 1);
    await bullet.press("Delete");
    assert.equal(bullet.value(), "- 甲乙");
    assert.equal(bullet.caret(), 1);
  });
});

describe("DraftInputRich task session mention icon", () => {

});

describe("DraftInputRich prompt suggestion while composing", () => {
});

describe("DraftInputRich inline quote cursor insertion and mention click", () => {
  it("inserts pending quotes at the user's last mid-text caret after blur and forwards mention chip clicks", async () => {
    const { registerAgentCustomMentionKind } = await import("./mentions.ts");
    registerAgentCustomMentionKind({
      kind: "test-inline-quote",
      clickable: true,
      present: (mention) => ({ name: mention.label.replace(/^@/, "") }),
      renderChip: (context) =>
        React.createElement(
          "button",
          {
            type: "button",
            "data-test-quote-chip": context.href,
            onClick: () => context.onLinkClick?.(context.href),
          },
          context.name,
        ),
    });

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<DraftInputHandle>();
    const emitted: string[] = [];
    const clickedHrefs: string[] = [];
    let pendingInsert: string | undefined;

    const renderDraft = async (value: string, takePendingInsert?: () => string | undefined) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "",
              value,
              takePendingInsert,
              onMentionClick: (href: string) => clickedHrefs.push(href),
              onChange: (next: string) => emitted.push(next),
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });
    };

    try {
      await renderDraft("先看 再发");
      const textbox = host.querySelector<HTMLElement>("[role='textbox']")!;
      const textNode = textbox.querySelector("p")!.firstChild!;
      await React.act(async () => {
        inputRef.current?.focus();
        const selection = dom.window.getSelection()!;
        const range = dom.window.document.createRange();
        range.setStart(textNode, 3);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        dom.window.document.dispatchEvent(new dom.window.Event("selectionchange"));
      });
      // Blur as happens when clicking Reply / Quote in the conversation pane.
      await React.act(async () => {
        inputRef.current?.blur();
      });

      pendingInsert = "[@“降级路径”](mention://test-inline-quote/q-mid) ";
      await renderDraft("先看 再发", () => {
        const next = pendingInsert;
        pendingInsert = undefined;
        return next;
      });

      const latestValue = emitted.at(-1) ?? "";
      assert.ok(
        latestValue.startsWith("先看 [@“降级路径”](mention://test-inline-quote/q-mid)") &&
          latestValue.endsWith("再发"),
        `expected inline quote inserted at mid-text caret, got: ${latestValue}`,
      );

      const chipBtn = host.querySelector<HTMLButtonElement>("[data-test-quote-chip]");
      assert.ok(chipBtn, "expected custom inline quote chip rendered in composer");
      await React.act(async () => {
        chipBtn.click();
      });
      assert.equal(clickedHrefs.length, 1);
      assert.ok(clickedHrefs[0]?.startsWith("mention://test-inline-quote/q-mid"));
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("keeps text that was selected before blur when a quote is inserted", async () => {
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<DraftInputHandle>();
    const emitted: string[] = [];
    const renderDraft = (takePendingInsert?: () => string | undefined) =>
      React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "",
              value: "先看 再发",
              takePendingInsert,
              onChange: (next: string) => emitted.push(next),
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });
    try {
      await renderDraft();
      const textNode = host.querySelector("[role='textbox'] p")!.firstChild!;
      // The editor focuses and blurs again on the next frame; let each settle first.
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      await React.act(async () => {
        inputRef.current?.focus();
        await nextFrame();
        const selection = dom.window.getSelection()!;
        const range = dom.window.document.createRange();
        range.setStart(textNode, 0);
        range.setEnd(textNode, 2);
        selection.removeAllRanges();
        selection.addRange(range);
        dom.window.document.dispatchEvent(new dom.window.Event("selectionchange"));
      });
      await React.act(async () => {
        inputRef.current?.blur();
        await nextFrame();
      });
      let pending: string | undefined = "引用";
      await renderDraft(() => {
        const next = pending;
        pending = undefined;
        return next;
      });
      assert.match(emitted.at(-1) ?? "", /^先看\s*引用\s*再发$/u);
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("handles keyboard Enter/Space on the real message-quote pill without intercepting the inner remove button", async () => {
    const { registerMessageQuoteMentions } = await import(
      "../../modules/agent/infrastructure/web/messageQuoteMentions.ts"
    );
    registerMessageQuoteMentions();

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const clickedHrefs: string[] = [];
    const emitted: string[] = [];

    try {
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              label: "Prompt",
              placeholder: "",
              value: "[@“老版本兼容”](mention://message-quote/mq-kbd) ",
              onMentionClick: (href: string) => clickedHrefs.push(href),
              onChange: (next: string) => emitted.push(next),
              onCursor: () => {},
              onFocusChange: () => {},
              onKeyDown: () => {},
            }),
          ),
        );
      });

      const pill = host.querySelector<HTMLElement>("[data-slot='mention-pill']");
      const removeBtn = host.querySelector<HTMLButtonElement>("[data-slot='mention-pill-remove']");
      assert.ok(pill, "renders real message-quote MentionPill");
      assert.ok(removeBtn, "renders inner remove button");

      // Keyboard Enter on the inner remove button must NOT be prevented or jump-triggered by outer pill.
      let removeEnterNotPrevented = false;
      await React.act(async () => {
        removeEnterNotPrevented = removeBtn.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
        );
      });
      assert.equal(removeEnterNotPrevented, true, "Enter on inner remove button must not be prevented by outer pill");
      assert.equal(clickedHrefs.length, 0, "Enter on inner remove button must not fire onMentionClick");

      // Keyboard Space on the pill itself triggers jump cleanly.
      await React.act(async () => {
        pill.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }),
        );
      });
      assert.equal(clickedHrefs.length, 1);
      assert.equal(clickedHrefs[0], "mention://message-quote/mq-kbd");

      // Clicking the inner remove button deletes the chip without firing onMentionClick.
      await React.act(async () => {
        removeBtn.click();
      });
      assert.equal(clickedHrefs.length, 1, "clicking remove button must not fire onMentionClick");
      assert.equal(
        emitted.at(-1)?.includes("mention://message-quote/mq-kbd"),
        false,
        "clicking remove button removes the quote chip",
      );
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("moves DOM focus from an external side panel into the composer when takePendingInsert inserts a quote", async () => {
    const host = dom.window.document.createElement("div");
    const sidePanel = dom.window.document.createElement("div");
    sidePanel.tabIndex = -1;
    dom.window.document.body.appendChild(sidePanel);
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const inputRef = React.createRef<DraftInputHandle>();
    const emitted: string[] = [];
    const focusChanges: boolean[] = [];

    const renderDraft = async (value: string, takePendingInsert?: () => string | undefined) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(DraftInputRich, {
              ref: inputRef,
              label: "Prompt",
              placeholder: "",
              value,
              takePendingInsert,
              onChange: (next: string) => emitted.push(next),
              onCursor: () => {},
              onFocusChange: (focused: boolean) => focusChanges.push(focused),
              onKeyDown: () => {},
            }),
          ),
        );
      });
    };

    try {
      await renderDraft("");
      const textbox = host.querySelector<HTMLElement>("[role='textbox']")!;
      // Focus lives in an external side panel (e.g. PR detail drawer) and composer has never been focused.
      sidePanel.focus();
      assert.equal(dom.window.document.activeElement, sidePanel);

      let pending: string | undefined = "[@“return footer;”](mention://test-inline-quote/q-pr-1) ";
      await renderDraft("", () => {
        const next = pending;
        pending = undefined;
        return next;
      });

      assert.equal(
        dom.window.document.activeElement,
        textbox,
        "inserting a quote via takePendingInsert must move DOM focus into the composer so the user can type immediately",
      );
      assert.equal(focusChanges.at(-1), true);
      assert.ok(emitted.at(-1)?.includes("mention://test-inline-quote/q-pr-1"));

      // Return focus to the external side panel for a second consecutive quote.
      sidePanel.focus();
      assert.equal(dom.window.document.activeElement, sidePanel);

      pending = "[@“const keepOpen = true;”](mention://test-inline-quote/q-pr-2) ";
      await renderDraft(emitted.at(-1) ?? "", () => {
        const next = pending;
        pending = undefined;
        return next;
      });

      assert.equal(
        dom.window.document.activeElement,
        textbox,
        "consecutive quotes via takePendingInsert must re-focus the composer each time",
      );
      assert.ok(emitted.at(-1)?.includes("mention://test-inline-quote/q-pr-2"));
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
      sidePanel.remove();
    }
  });
});
