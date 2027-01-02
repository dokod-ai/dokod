import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";

const requireFromWeb = createRequire(
  new URL("../../../../../package.json", import.meta.url),
);
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
import type { CompanionSidebarContent } from "../contract";
import type {
  AttachmentSidebarPayload,
  ImageUrlSidebarPayload,
  PreviewTabFiles,
  WebsiteSidebarPayload,
} from "../../web-preview/contract";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export const formatLocaleDateTime = String;";
const HTML_PREVIEW_STUB_URL =
  "data:text/javascript,export function standaloneHtmlLogicalUrl(name, origin){return `${origin || ''}/${name}`;}";
const FILE_VIEWER_CORE_STUB_URL =
  "data:text/javascript,export function isWorkspaceHtmlFile(name){return /\\.html?$/i.test(name || '');}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/htmlPreview")) {
      return { url: HTML_PREVIEW_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/file-viewer/core") {
      return { url: FILE_VIEWER_CORE_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (
        parsed.pathname.endsWith(".ts") &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const source = readFileSync(filePath, "utf8");
        const transformed = esbuild.transformSync(source, {
          loader: "ts",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return {
          format: "module",
          source: transformed.code,
          shortCircuit: true,
        };
      }
    }
    return nextLoad(url, context);
  },
});

const { CompanionSidebarService } = await import(
  "./companionSidebarService.ts"
);
const { PreviewTabs } = await import("../../web-preview/application/previewTabs.ts");
const { WebPreviewService } = await import(
  "../../web-preview/application/webPreviewService.ts"
);

function createStubResolver(): PreviewTabFiles["resolver"] {
  return {
    store: proxy({ items: {}, localPreviews: {} }),
    prepare: async () => undefined,
    peekContent: () => null,
    prefetchContent: async () => null,
    resolveDownload: async () => { throw new Error("Unexpected download"); },
    resolveContent: async () => ({
      url: "https://cdn.example.com/file.pdf",
      fileName: "file.pdf",
      mimeType: "application/pdf",
    }),
  };
}

describe("CompanionSidebarService onContentDiscarded emissions", () => {
  it("emits onContentDiscarded on open(!wasOpen), showHome(), and back()", () => {
    const sidebar = new CompanionSidebarService();
    const discarded: Array<{
      readonly content: CompanionSidebarContent;
      readonly scopeKey?: string;
    }> = [];
    sidebar.onContentDiscarded((content, scopeKey) => {
      discarded.push({ content, scopeKey });
    });

    sidebar.setScope("thread:1");
    const c1 = { kind: "attachment", key: "a1", payload: { bindingId: 1 } };
    const c2 = { kind: "attachment", key: "a2", payload: { bindingId: 2 } };
    const c3 = { kind: "attachment", key: "a3", payload: { bindingId: 3 } };
    const c4 = { kind: "attachment", key: "a4", payload: { bindingId: 4 } };

    // Build stack: history=[c1, c2], active=c3
    sidebar.open("thread:1", c1);
    sidebar.open("thread:1", c2);
    sidebar.open("thread:1", c3);
    assert.equal(discarded.length, 0);

    // back(): discards c3, restores c2
    assert.equal(sidebar.back(), true);
    assert.deepEqual(
      discarded.map((d) => [d.scopeKey, d.content.key]),
      [["thread:1", "a3"]],
    );
    discarded.length = 0;

    // Collapse, then open c4 (!wasOpen branch): discards active c2 and history [c1]
    sidebar.close();
    sidebar.open("thread:1", c4);
    assert.deepEqual(
      discarded.map((d) => [d.scopeKey, d.content.key]),
      [
        ["thread:1", "a2"],
        ["thread:1", "a1"],
      ],
    );
    discarded.length = 0;

    // Open c3 on top of c4, then showHome(): discards active c3 and history [c4]
    sidebar.open("thread:1", c3);
    sidebar.showHome();
    assert.deepEqual(
      discarded.map((d) => [d.scopeKey, d.content.key]),
      [
        ["thread:1", "a3"],
        ["thread:1", "a4"],
      ],
    );

    sidebar.dispose();
  });

  it("reports findRetainedContent accurately across active content, back-history, suspended scopes, and dispose()", () => {
    const sidebar = new CompanionSidebarService();
    sidebar.setScope("thread:1");
    const a1 = { kind: "website", key: "https://a.example.com", payload: { n: 1 } };
    const b1 = { kind: "website", key: "https://b.example.com", payload: { n: 2 } };
    const a2 = { kind: "website", key: "https://a.example.com", payload: { n: 3 } };

    sidebar.open("thread:1", a1);
    sidebar.open("thread:1", b1);
    sidebar.open("thread:1", a2);

    // After back(), A2 is discarded while A1 is still retained in history.
    let retainedDuringFirstBack: CompanionSidebarContent | null = null;
    const unsub = sidebar.onContentDiscarded((content, scopeKey) => {
      if (scopeKey === "thread:1" && content.key === "https://a.example.com") {
        retainedDuringFirstBack = sidebar.findRetainedContent(scopeKey, content);
      }
    });
    assert.equal(sidebar.back(), true);
    assert.deepEqual(retainedDuringFirstBack, a1);
    unsub();

    // Switch scope so thread:1 becomes suspended: both active B and history A1 remain retained.
    sidebar.setScope("thread:2");
    assert.deepEqual(sidebar.findRetainedContent("thread:1", a1), a1);
    assert.deepEqual(sidebar.findRetainedContent("thread:1", b1), b1);

    // During dispose(), suspended scopes must already be cleared before onContentDiscarded runs.
    const retainedDuringDispose: Array<CompanionSidebarContent | null> = [];
    sidebar.onContentDiscarded((content, scopeKey) => {
      if (scopeKey) {
        retainedDuringDispose.push(sidebar.findRetainedContent(scopeKey, content));
      }
    });
    sidebar.dispose();
    assert.deepEqual(retainedDuringDispose, [null, null]);
  });
});

describe("CompanionSidebarService suspension", () => {
  it("keeps the content a temporary pane is hiding behind Back when something opens over it", () => {
    const service = new CompanionSidebarService();
    const website = { kind: "website", key: "site", payload: {} };
    const computer = { kind: "computer", key: "one", payload: {} };
    service.setScope("scope-a");
    service.open("scope-a", website);
    assert.equal(service.suspend("task-drawer"), true);
    assert.equal(service.store.open, false);

    service.open("scope-a", computer);
    assert.equal(service.store.content?.key, "one");
    assert.equal(service.store.canGoBack, true);
    assert.equal(service.back(), true);
    assert.equal(service.store.content?.key, "site");

    // Closed by the user, it is not kept.
    service.close();
    service.open("scope-a", computer);
    assert.equal(service.store.canGoBack, false);
    service.dispose();
  });
});

describe("WebPreviewService binding isolation and urlFrameVersions cleanup", () => {
  it("never expires active attachment binding when reopening same attachment and pressing back or evicting history", () => {
    const sidebar = new CompanionSidebarService();
    const preview = new WebPreviewService("https://app.dokod.ai", sidebar, new PreviewTabs(null, ""));
    const resolver = createStubResolver();
    sidebar.setScope("thread:1");

    // Open A (#1) -> B (#2) -> A (#3). B is an image: files that have a tab take each other's place.
    preview.openAttachment({
      scopeKey: "thread:1",
      attachmentId: "att-A",
      name: "A.pdf",
      resolver,
    });
    const bindingA1 = (
      sidebar.store.content?.payload as AttachmentSidebarPayload
    ).bindingId;

    preview.openAttachment({
      scopeKey: "thread:1",
      attachmentId: "att-B",
      name: "B.png",
      resolver,
    });
    const bindingB = (
      sidebar.store.content?.payload as AttachmentSidebarPayload
    ).bindingId;

    preview.openAttachment({
      scopeKey: "thread:1",
      attachmentId: "att-A",
      name: "A.pdf",
      resolver,
    });
    const bindingA2 = (
      sidebar.store.content?.payload as AttachmentSidebarPayload
    ).bindingId;

    assert.notEqual(bindingA1, bindingA2);
    assert.equal(preview.attachmentResolverFor(bindingA1), resolver);
    assert.equal(preview.attachmentResolverFor(bindingA2), resolver);

    // Press back from A (#3) -> B (#2): A (#3) is freed, B (#2) and older A (#1) remain valid!
    assert.equal(sidebar.back(), true);
    assert.equal(preview.attachmentResolverFor(bindingA2), null);
    assert.equal(preview.attachmentResolverFor(bindingB), resolver);
    assert.equal(preview.attachmentResolverFor(bindingA1), resolver);

    // Press back from B (#2) -> A (#1): B (#2) is freed, A (#1) is STILL valid (not expired!)
    assert.equal(sidebar.back(), true);
    assert.equal(preview.attachmentResolverFor(bindingB), null);
    assert.equal(preview.attachmentResolverFor(bindingA1), resolver);

    // Now test history depth eviction (>10): push 10 other items then reopen A (#next) so A (#1) is evicted.
    for (let i = 0; i < 10; i += 1) {
      preview.openAttachment({
        scopeKey: "thread:1",
        attachmentId: `att-extra-${i}`,
        name: `extra-${i}.png`,
        resolver,
      });
    }
    // Reopen att-A while A (#1) is at the bottom of history -> triggers eviction of A (#1)!
    preview.openAttachment({
      scopeKey: "thread:1",
      attachmentId: "att-A",
      name: "A.pdf",
      resolver,
    });
    const bindingA3 = (
      sidebar.store.content?.payload as AttachmentSidebarPayload
    ).bindingId;

    assert.equal(preview.attachmentResolverFor(bindingA1), null);
    assert.equal(
      preview.attachmentResolverFor(bindingA3),
      resolver,
      "Active attachment binding must survive eviction of older duplicate history entry",
    );

    // showHome cleans up active and remaining history bindings.
    sidebar.showHome();
    assert.equal(preview.attachmentResolverFor(bindingA3), null);

    preview.dispose();
    sidebar.dispose();
  });

  it("isolates duplicate image URL bindings and cleans up urlFrameVersions when all references are discarded", () => {
    const sidebar = new CompanionSidebarService();
    const preview = new WebPreviewService("https://app.dokod.ai", sidebar, new PreviewTabs(null, ""));
    const cited: string[] = [];
    sidebar.setScope("thread:1");

    // Duplicate website URL: W -> Img -> W
    assert.equal(preview.open("https://example.com/docs", "thread:1"), null);
    const firstFrameVersion = (
      sidebar.store.content?.payload as WebsiteSidebarPayload
    ).frameVersion;

    preview.openImageUrl({
      scopeKey: "thread:1",
      url: "https://cdn.example.com/a.png",
      name: "a.png",
      onCite: (target) => cited.push(target.name),
    });
    const imgBinding1 = (
      sidebar.store.content?.payload as ImageUrlSidebarPayload
    ).bindingId;

    assert.equal(preview.open("https://example.com/docs", "thread:1"), null);
    const reusedFrameVersion = (
      sidebar.store.content?.payload as WebsiteSidebarPayload
    ).frameVersion;
    assert.equal(reusedFrameVersion, firstFrameVersion);

    // Back discards top W (refCount 2 -> 1), then back discards Img -> bottom W still keeps same version
    assert.equal(sidebar.back(), true);
    assert.equal(preview.cite(), true);
    assert.deepEqual(cited, ["a.png"]);
    assert.equal(sidebar.back(), true);

    // Reopening W while already open replaces old W and keeps refCount = 1 with same version
    assert.equal(preview.open("https://example.com/docs", "thread:1"), null);
    assert.equal(
      (sidebar.store.content?.payload as WebsiteSidebarPayload).frameVersion,
      firstFrameVersion,
    );

    // Collapse and open a different URL -> !wasOpen discards W -> urlFrameVersions entry is deleted!
    sidebar.close();
    assert.equal(preview.open("https://example.com/other", "thread:1"), null);

    // Opening W again allocates a brand-new frameVersion proving the old urlFrameVersions entry was cleaned up.
    assert.equal(preview.open("https://example.com/docs", "thread:1"), null);
    const nextFrameVersion = (
      sidebar.store.content?.payload as WebsiteSidebarPayload
    ).frameVersion;
    assert.ok(nextFrameVersion > firstFrameVersion);

    // Verify old image binding was discarded and distinct from new image opens.
    preview.openImageUrl({
      scopeKey: "thread:1",
      url: "https://cdn.example.com/a.png",
      name: "a-new.png",
      onCite: (target) => cited.push(target.name),
    });
    const imgBinding2 = (
      sidebar.store.content?.payload as ImageUrlSidebarPayload
    ).bindingId;
    assert.notEqual(imgBinding2, imgBinding1);
    assert.equal(preview.cite(), true);
    assert.deepEqual(cited, ["a.png", "a-new.png"]);

    preview.dispose();
    // Calling reload() after dispose() must be a safe no-op.
    preview.reload();
    sidebar.dispose();
  });
});

describe("tabs of the opened files and pages", () => {
  function createStorage() {
    const items = new Map<string, string>();
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    };
  }

  function setup(storage = createStorage()) {
    const sidebar = new CompanionSidebarService();
    const preview = new WebPreviewService("https://app.dokod.ai", sidebar, new PreviewTabs(storage, "tabs"));
    const resolver = createStubResolver();
    preview.bindTabFiles({ resolver, citeIn: () => undefined });
    sidebar.setScope("assistant:1");
    const openFile = (attachmentId: string, name: string) =>
      preview.openAttachment({ scopeKey: sidebar.store.scopeKey!, attachmentId, name, resolver });
    const names = (scopeKey = "assistant:1") => (preview.tabs.scopes[scopeKey]?.tabs ?? []).map((tab) => tab.id);
    return { sidebar, preview, storage, openFile, names };
  }

  it("keeps one tab per file or page, none for images, and discards what is no longer on screen", () => {
    const { sidebar, preview, openFile, names } = setup();
    const discarded: string[] = [];
    sidebar.onContentDiscarded((content) => discarded.push(content.key));
    openFile("a", "a.pdf");
    preview.open("https://example.com/", "assistant:1");
    openFile("photo", "photo.png");
    openFile("a", "a.pdf");
    assert.deepEqual(names(), ["a", "https://example.com/"]);
    assert.deepEqual(discarded, ["a"]);
    preview.openTab("assistant:1", "website:https://example.com/");
    assert.equal(sidebar.store.content?.key, "https://example.com/");
  });

  it("fills a blank in place, reuses an existing file and never restores a blank", () => {
    const { preview, sidebar, openFile, names, storage } = setup();
    const scope = "assistant:1";
    openFile("a", "a.pdf");
    preview.newTab(scope);
    const blank = preview.tabs.scopes[scope]!.selected;
    assert.deepEqual(setup(storage).names(), ["a"]);
    openFile("b", "b.md");
    preview.openTab(scope, blank);
    preview.fillTab({ blankKey: blank, afterBrowser: "end" }, () => openFile("photo", "photo.png"));
    assert.deepEqual(names(), ["a", "photo", "b"]);
    assert.equal(sidebar.store.content?.key, "photo");

    preview.newTab(scope);
    const blankKey = preview.tabs.scopes[scope]!.selected;
    preview.fillTab({ blankKey, afterBrowser: "end" }, () => preview.openTab(scope, "attachment:a"));
    assert.deepEqual(names(), ["a", "photo", "b"]);
    assert.equal(sidebar.store.content?.key, "a");
  });

  it("moves to the neighbour when the shown tab closes and closes the sidebar after the last one", () => {
    const { sidebar, preview, openFile, names } = setup();
    openFile("a", "a.pdf");
    openFile("b", "b.md");
    openFile("c", "c.html");
    preview.openTab("assistant:1", "attachment:b");
    preview.closeTab("assistant:1", "attachment:a");
    assert.equal(sidebar.store.content?.key, "b");
    preview.closeTab("assistant:1", "attachment:b");
    assert.equal(sidebar.store.content?.key, "c");
    preview.closeTab("assistant:1", "attachment:c");
    assert.equal(sidebar.store.open, false);
    assert.deepEqual(names(), []);
  });

  it("remembers the tabs and the selected one per conversation across a page load", () => {
    const first = setup();
    first.openFile("a", "a.pdf");
    first.openFile("b", "b.md");
    first.preview.openTab("assistant:1", "attachment:a");
    first.sidebar.setScope("assistant:2");
    first.openFile("c", "c.md");

    const { sidebar, preview, names } = setup(first.storage);
    assert.deepEqual(names(), ["a", "b"]);
    assert.deepEqual(names("assistant:2"), ["c"]);
    assert.equal(sidebar.store.open, false);
    preview.toggleOpened("assistant:1");
    assert.equal(sidebar.store.content?.key, "a");
    preview.toggleOpened("assistant:1");
    assert.equal(sidebar.store.open, false);
  });

  it("returns to the browser tab shown last, and leaves one that is gone", () => {
    const { sidebar, preview, openFile } = setup();
    const page = (key: string) => ({ kind: "cloud-browser-tab", key, payload: {}, tabbed: true }) as never;
    openFile("a", "a.pdf");
    sidebar.open("assistant:1", page("tab-1"));
    preview.toggleOpened("assistant:1");
    preview.toggleOpened("assistant:1", { fallback: page("tab-1") });
    assert.equal(sidebar.store.content?.key, "tab-1");
    preview.toggleOpened("assistant:1");
    preview.toggleOpened("assistant:1", { fallback: page("tab-2") });
    assert.equal(sidebar.store.content?.key, "a");
  });

  it("stays closed when nothing was opened yet", () => {
    const { sidebar, preview } = setup();
    preview.toggleOpened("assistant:1");
    assert.equal(sidebar.store.open, false);
  });
});
