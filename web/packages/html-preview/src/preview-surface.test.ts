import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { parse } from "parse5";
import { HtmlPreviewDocumentService } from "./workspace-html-preview-document-service.ts";

const service = new HtmlPreviewDocumentService({
  async readText() { throw new Error("Unexpected read"); },
  async resolveUrl() { throw new Error("Unexpected URL"); },
  async resolveResource() { throw new Error("Unexpected resource"); },
});
const context = {
  sourceItemId: "a", sourceRevisionId: "r", sourceContextVersion: "v",
  baseItemId: "a", baseRevisionId: "r", baseContextVersion: "v", path: "SNAKE.html",
};
const signal = new AbortController().signal;
const dual = '<meta name="color-scheme" content="light dark">';
const prepare = (source: string) =>
  service.prepare(source, context, signal, { theme: "dark" });

function rootAttributes(html: string) {
  const root = parse(html).childNodes.find(node => node.nodeName === "html");
  assert.ok(root && "attrs" in root);
  return Object.fromEntries(root.attrs.map(({ name, value }) => [name, value]));
}

test("only authored stage and report roots receive their actual surface", async () => {
  for (const layout of ["stage", "report"]) {
    const source = '<html data-dokod-layout="' + layout + '">' + dual + "<main>demo</main>";
    const standalone = await prepare(source);
    const inline = await service.prepareInline(source, context, signal, { theme: "light", themeCss: "" });
    assert.equal(standalone.followTheme, true);
    assert.equal(rootAttributes(standalone.html)["data-dokod-surface"], "standalone");
    assert.equal(rootAttributes(standalone.html)["data-theme"], "dark");
    assert.equal(rootAttributes(inline.html)["data-dokod-surface"], "inline");
    assert.equal(rootAttributes(inline.html)["data-theme"], "light");
  }
});

test("file name, color scheme, unknown values and nested markers never opt a page in", async () => {
  for (const attrs of ["", ' data-dokod-layout="app"']) {
    const source = '<html data-theme="custom"' + attrs + '>' + dual + '<main data-dokod-layout="stage">app</main>';
    const root = rootAttributes((await prepare(source)).html);
    assert.equal(root["data-dokod-surface"], undefined);
    assert.equal(root["data-theme"], "custom");
    const inline = await service.prepareInline(source, context, signal, { theme: "light", themeCss: "" });
    assert.equal(rootAttributes(inline.html)["data-dokod-surface"], undefined);
  }
  const fixed = await prepare('<html data-dokod-layout="stage" data-theme="art"><meta name="color-scheme" content="light">');
  assert.equal(rootAttributes(fixed.html)["data-theme"], "art");
});

async function boot(source: string) {
  const { html, preview_id, followTheme } = await prepare(source);
  const root = rootAttributes(html);
  const listeners = new Map<string, (event?: unknown) => void>();
  const posted: unknown[] = [];
  const parent = { postMessage: (message: unknown) => posted.push(message) };
  const window = { parent, addEventListener: (name: string, fn: () => void) => listeners.set(name, fn) };
  const document = { documentElement: { setAttribute(key: string, value: string) { root[key] = value; } } };
  const script = html.match(/<script [^>]+>([\s\S]*?)<\/script>/u)?.[1];
  assert.ok(script);
  // tsx preserves function names through a helper outside the serialized bootstrap.
  vm.runInNewContext(script, { window, document, __name: (x: unknown) => x });
  listeners.get("DOMContentLoaded")!();
  const ready = posted.at(-1) as { kind: string; details: object };
  assert.equal(ready.kind, "ready");
  assert.equal("followTheme" in ready.details, false);
  return { preview_id, root, parent, listeners, followTheme };
}

test("standalone sites and fixed palettes never subscribe to appearance changes", async () => {
  for (const source of [
    '<html data-theme="art">' + dual,
    '<html data-dokod-layout="stage" data-theme="art"><meta name="color-scheme" content="dark">',
  ]) {
    const page = await boot(source);
    assert.equal(page.followTheme, false);
    assert.equal(page.listeners.has("message"), false);
    assert.equal(page.root["data-theme"], "art");
  }
});

test("a live appearance change is scoped to the opted-in document and its parent", async () => {
  const { root, preview_id, parent, listeners, followTheme } =
    await boot('<html data-dokod-layout="report">' + dual);
  assert.equal(followTheme, true);
  const data = { channel: "dokod:file-preview", version: 1, preview_id, kind: "theme", theme: "light" };
  for (const event of [
    { source: {}, data },
    { source: parent, data: { ...data, preview_id: "stale" } },
    { source: parent, data: { ...data, theme: "other" } },
    { source: parent, data: { ...data, channel: "other" } },
  ]) {
    listeners.get("message")!(event);
    assert.equal(root["data-theme"], "dark");
  }
  listeners.get("message")!({ source: parent, data });
  assert.equal(root["data-theme"], "light");
});
