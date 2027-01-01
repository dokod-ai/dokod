import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export const translateStatic=t; export function getDokodLocale(){return 'zh-CN';} export function useDokodI18n(){return {t, locale:'zh-CN'};}";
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
          define: { "import.meta.env.BASE_URL": '"/workbench/"' },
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

g.File = dom.window.File;
g.localStorage = dom.window.localStorage;
g.ClipboardEvent = class extends dom.window.Event {
  readonly clipboardData = null;
};
g.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
dom.window.matchMedia = ((query: string) => ({
  matches: false, media: query, addEventListener() {}, removeEventListener() {},
})) as unknown as typeof dom.window.matchMedia;

const React = requireFromWorkbench("react") as typeof import("react");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");
const { TooltipProvider } = (await import(
  "@dokod/ui-system/components/tooltip"
)) as typeof import("@dokod/ui-system/components/tooltip");

const { useSnapshot } = await import("valtio");
const { AgentPromptComposer } = await import("./PromptEditor.tsx");
const { DraftAttachmentStore } = await import("./draftAttachments.ts");
const { LONG_PASTE_MIN_CHARS } = await import("./pastedText.ts");

const long = (seed: string) => seed.repeat(Math.ceil(LONG_PASTE_MIN_CHARS / seed.length)).slice(0, LONG_PASTE_MIN_CHARS);

async function mountComposer(
  t: TestContext,
  options: {
    draft?: string;
    longPasteAsText?: boolean;
    upload?: (file: File) => Promise<string>;
  } = {},
) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const lifetime = new AbortController();
  const attachments = new DraftAttachmentStore(options.upload, lifetime.signal);
  let draft = options.draft ?? "";
  function Composer() {
    const [value, setValue] = React.useState(draft);
    return React.createElement(AgentPromptComposer, {
      value,
      onChange: (next: string) => {
        draft = next;
        setValue(next);
      },
      onSend: () => {},
      attachments: useSnapshot(attachments.store).attachments,
      onFiles: (files: File[]) => attachments.addFiles(files),
      onRemoveAttachment: (id: string) => attachments.remove(id),
      longPasteAsText: options.longPasteAsText,
    });
  }
  t.after(async () => {
    await React.act(async () => root.unmount());
    lifetime.abort();
    host.remove();
  });
  await React.act(async () => {
    root.render(React.createElement(TooltipProvider, null, React.createElement(Composer)));
  });
  const box = host.querySelector<HTMLElement>("[role='textbox']")!;
  const { editor } = box as unknown as { editor: import("@tiptap/core").Editor };
  await React.act(async () => {
    editor.commands.focus("end");
  });
  return {
    attachments,
    editor,
    draft: () => draft,
    items: () => attachments.store.attachments,
    restoreButtons: () =>
      [...host.querySelectorAll<HTMLButtonElement>("[data-composer-attachment-action]")],
    async paste(text: string, files: File[] = []) {
      const event = new dom.window.Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: { files, getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      await React.act(async () => {
        box.dispatchEvent(event);
      });
    },
    async restore(index = 0) {
      await React.act(async () => {
        this.restoreButtons()[index]!.click();
      });
    },
  };
}

describe("long paste in the composer", () => {
  it("turns a paste at the threshold into a text attachment holding the exact text", async (t) => {
    const composer = await mountComposer(t, { draft: "看下这份日志：" });
    const text = `${long("日志 line\n").trim().padEnd(LONG_PASTE_MIN_CHARS, "x")}\n`;
    await composer.paste(text);

    assert.equal(composer.draft(), "看下这份日志：");
    assert.equal(composer.items().length, 1);
    const [item] = composer.items();
    assert.equal(item!.name, "pasted-text.txt");
    assert.equal(item!.type, "file");
    assert.equal(item!.mimeType, "text/plain");
    const file = composer.attachments.localFile(item!.id)!;
    assert.equal(file.size, new TextEncoder().encode(text).byteLength);
  });

  it("leaves a shorter paste in the draft, not counting surrounding blanks", async (t) => {
    const composer = await mountComposer(t);
    await composer.paste(`  ${"a".repeat(LONG_PASTE_MIN_CHARS - 1)}  `);
    assert.equal(composer.items().length, 0);
    assert.equal(composer.draft().trim().length, LONG_PASTE_MIN_CHARS - 1);
  });

  it("gives every long paste its own name", async (t) => {
    const composer = await mountComposer(t);
    await composer.paste(long("a"));
    await composer.paste(long("b"));
    assert.deepEqual(composer.items().map((item) => item.name), ["pasted-text.txt", "pasted-text-2.txt"]);
  });

  it("puts the chosen paste back at the caret and drops only its attachment", async (t) => {
    const composer = await mountComposer(t, { draft: "前后" });
    await composer.paste(long("a"));
    await composer.paste(long("b"));
    await React.act(async () => {
      composer.editor.commands.setTextSelection(2);
    });
    await composer.restore(1);
    assert.equal(composer.draft(), `前${long("b")}后`);
    assert.deepEqual(composer.items().map((item) => item.name), ["pasted-text.txt"]);
  });

  it("restores Markdown exactly as pasting it into the draft would", async (t) => {
    const text = `# 标题\n\n- 一\n- 二\n\n${long("正文 ")}`;
    const direct = await mountComposer(t, { longPasteAsText: true });
    await direct.paste(text);
    const composer = await mountComposer(t);
    await composer.paste(text);
    assert.equal(composer.draft(), "");
    await composer.restore();
    assert.equal(composer.draft(), direct.draft());
    assert.ok(composer.draft().startsWith("# 标题"));
  });

  it("keeps the text restorable when the upload fails", async (t) => {
    const composer = await mountComposer(t, { upload: () => Promise.reject(new Error("offline")) });
    await composer.paste(long("a"));
    assert.equal(composer.items()[0]!.status, "failed");
    await composer.restore();
    assert.equal(composer.draft(), long("a"));
    assert.equal(composer.items().length, 0);
  });

  it("keeps code, thread references and known skills in the draft", async (t) => {
    const code = await mountComposer(t, { draft: "```\ncode\n```" });
    await React.act(async () => {
      code.editor.commands.setTextSelection(3);
    });
    await code.paste(long("x"));
    assert.equal(code.items().length, 0);
    assert.ok(code.draft().includes(long("x")));

    for (const reference of [
      "[@话题](mention://agent-session/7edeb96b-2e74-4ed2-a5db-b47bfd2ae966)",
      "/dokod-inline-html",
    ]) {
      const composer = await mountComposer(t);
      await composer.paste(`${reference} ${long("字")}`);
      assert.equal(composer.items().length, 0, reference);
      assert.ok(composer.draft().includes(long("字")), reference);
    }
  });

  it("keeps long pastes as text where the host asks for it", async (t) => {
    const composer = await mountComposer(t, { longPasteAsText: true });
    await composer.paste(long("a"));
    assert.equal(composer.items().length, 0);
    assert.equal(composer.draft(), long("a"));
  });

  it("offers restore only for pasted text, not for picked files", async (t) => {
    const composer = await mountComposer(t);
    await composer.paste("", [new File(["hello"], "pasted-text.txt", { type: "text/plain" })]);
    assert.equal(composer.items().length, 1);
    assert.equal(composer.restoreButtons().length, 0);
  });

  it("stays restorable after the draft moves to another attachment store", async (t) => {
    const composer = await mountComposer(t);
    await composer.paste(long("a"));
    const next = new DraftAttachmentStore(undefined, new AbortController().signal);
    await React.act(async () => {
      next.restore(composer.attachments.take());
    });
    assert.equal(next.store.attachments[0]!.pastedText, long("a"));
    const readded = new DraftAttachmentStore(undefined, new AbortController().signal);
    readded.addFiles([...next.take().files.values()]);
    assert.equal(readded.store.attachments[0]!.pastedText, long("a"));
  });
});
