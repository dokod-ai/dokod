import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { DokodPort } from "../ports/dokodPort";

const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))("esbuild") as typeof import("esbuild");
const { JSDOM } = createRequire(new URL("../../../../package.json", import.meta.url))("jsdom") as typeof import("jsdom");
const REACT_URL = import.meta.resolve("react");

const STUBS: Record<string, string> = {
  "@dokod/infra/di": "export const createDecorator=id=>id,createServiceIdentifier=id=>id,useService=()=>({});",
  "@dokod/ui-system/sound": "export const playUiSound=()=>{};",
  "@dokod/sdk": "export const MAX_BATCH_RESOLVE_ATTACHMENTS=100,dokodRequestTimeoutMs=10000,planLimitOf=()=>null,planRefusalOf=()=>null,isDokodErrorReason=()=>true; export class DokodClientError extends Error {} export class DokodServerError extends Error {} export class DriveLinkValidationError extends Error {} export class UploadVerificationError extends Error {} export const downloadFileContent=async()=>new ArrayBuffer(0);",
};
const SUFFIX_STUBS: Array<[string, string]> = [
  ["/i18n", "export const t=k=>k,useDokodI18n=()=>({t,locale:'en'}),formatLocaleDateTime=v=>String(v??''),ensureI18nNamespaces=async()=>{};"],
  ["/drive/presentation", "export const preloadDriveItemViewerDialog=()=>{},DriveSaveAction=()=>null;"],
  ["/ConversationMessages", `import { cloneElement } from '${REACT_URL}'; export const ConversationImageContextMenu=({children,attachmentId})=>cloneElement(children,{'data-save-id':attachmentId});`],
  ["/ChatMarkdown", `import React from '${REACT_URL}'; export const AgentMarkdownArtifactContext=React.createContext(null),AgentMarkdownMediaPreviewContext=React.createContext(null),AgentMessageMarkdown=()=>null,usePreviewMediaRef=()=>null;`],
  ["/ReplyQuote", "export const LeadingMessageQuotes=()=>null,ReplyQuote=()=>null;"],
  ["/AutomationUserBubble", "export const AutomationUserBubble=()=>null;"],
];
const moduleUrl = (code: string) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in STUBS) return moduleUrl(STUBS[specifier]!);
    const suffix = SUFFIX_STUBS.find(([end]) => specifier.endsWith(end));
    if (suffix) return moduleUrl(suffix[1]);
    if (/\.(css|svg)$/.test(specifier)) return moduleUrl("export default '';");
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}.tsx`, `${base.href}/index.ts`, `${base.href}/index.tsx`]) {
        if (existsSync(fileURLToPath(candidate))) return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && /\.tsx?$/.test(new URL(url).pathname) && !url.includes("/node_modules/")) {
      const filePath = fileURLToPath(url);
      const { code } = esbuild.transformSync(readFileSync(filePath, "utf8"), {
        loader: filePath.endsWith(".tsx") ? "tsx" : "ts", format: "esm", jsx: "automatic", sourcefile: filePath, target: "es2022",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@dokod/ui-system/components/tooltip");
const { HistoricalAttachmentService } = await import("../application/historicalAttachmentService.ts");
const { HistoricalUserInput } = await import("./HistoricalUserInput.tsx");

async function withImage(
  run: (page: {
    remount: () => Promise<void>;
    finishDecode: () => Promise<void>;
    signed: () => number;
    shownUrl: () => string | undefined;
    retryButton: () => HTMLButtonElement | null;
    settle: (event: "error" | "load") => Promise<void>;
    click: (button: HTMLButtonElement) => Promise<void>;
  }) => Promise<void>,
  preview?: string,
) {
  const dom = new JSDOM("<!doctype html><div id='root'></div>", { url: "https://workbench.example/" });
  const decoded = Promise.withResolvers<void>();
  function PendingImage() {
    const image = new dom.window.Image();
    image.decode = () => decoded.promise;
    return image;
  }
  const globals = { Image: PendingImage, window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(globals).map((key) => [key, (globalThis as Record<string, unknown>)[key]]));
  Object.assign(globalThis, globals);
  let signed = 0;
  const service = new HistoricalAttachmentService({
    attachment: async (id: string) => ({
      id, name: "shot.png", mimeType: "image/png", downloadUrl: `https://cdn.test/${id}?sign=${++signed}`,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    }),
  } as unknown as Pick<DokodPort, "attachment" | "batchResolveAttachments">);
  const container = dom.window.document.getElementById("root")!;
  const image = () => container.querySelector("img");
  const root = createRoot(container);
  const act = (work: () => void) => React.act(async () => {
    work();
    await service.settled();
  });
  try {
    if (preview) service.setLocalPreview("image-1", preview);
    const render = () => root.render(React.createElement(TooltipProvider, null, React.createElement(HistoricalUserInput, {
      service,
      message: { role: "user", input: { content: [{ type: "image", attachmentId: "image-1", name: "shot.png", mimeType: "image/png" }] } },
    } as unknown as React.ComponentProps<typeof HistoricalUserInput>)));
    await act(render);
    await run({
      remount: async () => {
        await act(() => root.render(null));
        await act(render);
      },
      finishDecode: async () => { await act(() => decoded.resolve()); },
      signed: () => signed,
      shownUrl: () => image()?.src,
      retryButton: () => container.querySelector<HTMLButtonElement>(".dokod-historical-image-retry"),
      settle: (event) => {
        const target = image();
        assert.ok(target, `no image to ${event}`);
        return act(() => target.dispatchEvent(new dom.window.Event(event)));
      },
      click: (button) => act(() => button.click()),
    });
  } finally {
    await React.act(async () => root.unmount());
    service.dispose();
    dom.window.close();
    Object.assign(globalThis, previous);
  }
}

it("an image that keeps failing is re-signed once, then waits for the user", () =>
  withImage(async ({ signed, shownUrl, retryButton, settle, click }) => {
    assert.equal(shownUrl(), "https://cdn.test/image-1?sign=1");
    await settle("error");
    assert.equal(shownUrl(), "https://cdn.test/image-1?sign=2");
    await settle("error");
    assert.equal(shownUrl(), undefined);
    assert.equal(signed(), 2);

    assert.equal(retryButton()?.dataset.saveId, "image-1");
    await click(retryButton()!);
    assert.equal(shownUrl(), "https://cdn.test/image-1?sign=3");
    await settle("load");
    assert.equal(retryButton(), null);
  }));

it("an image recovered by a fresh link can be re-signed again on a later failure", () =>
  withImage(async ({ shownUrl, retryButton, settle }) => {
    for (const sign of [2, 3]) {
      await settle("error");
      assert.equal(shownUrl(), `https://cdn.test/image-1?sign=${sign}`);
      await settle("load");
      assert.equal(retryButton(), null);
    }
  }));

it("keeps the local image across remounts and revokes it once the displayed server image loads", async (t) => {
  const revoke = t.mock.method(URL, "revokeObjectURL", () => {});
  const local = "blob:local-shot";
  await withImage(async ({ shownUrl, remount, finishDecode, settle }) => {
    assert.equal(shownUrl(), local);
    await settle("load");
    await remount();
    assert.equal(shownUrl(), local);
    await finishDecode();
    assert.equal(shownUrl(), "https://cdn.test/image-1?sign=1");
    assert.equal(revoke.mock.callCount(), 0);
    await settle("load");
    assert.deepEqual(revoke.mock.calls.map(call => call.arguments), [[local]]);
    await settle("load");
  }, local);
  assert.equal(revoke.mock.callCount(), 1);
});

it("bounds outstanding previews and revokes each URL once across replacement, expiry and disposal", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const revoke = t.mock.method(URL, "revokeObjectURL", () => {});
  const service = new HistoricalAttachmentService({} as Pick<DokodPort, "attachment" | "batchResolveAttachments">);
  const urls = Array.from({ length: 100 }, (_, i) => `blob:shot-${i}`);
  urls.forEach((url, i) => service.setLocalPreview(String(i), url));
  assert.equal(Object.keys(service.store.localPreviews).length, 30);
  assert.equal(revoke.mock.callCount(), 70);
  service.setLocalPreview("99", "blob:replacement");
  assert.equal(revoke.mock.callCount(), 71);
  setTimeout(() => service.releaseLocalPreview("98"), 600_000);
  t.mock.timers.tick(600_000);
  assert.deepEqual(service.store.localPreviews, {});
  service.setLocalPreview("100", "blob:last");
  service.dispose();
  t.mock.timers.tick(600_000);
  const revoked = revoke.mock.calls.map(call => call.arguments[0]);
  assert.deepEqual(revoked.sort(), [...urls, "blob:replacement", "blob:last"].sort());
});
