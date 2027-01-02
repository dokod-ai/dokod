import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { proxy } from "valtio/vanilla";
import {
  attachHiddenMediaPauseGuard,
  type PauseableMediaElementLike,
} from "../../../../../../packages/file-viewer/src/react/mediaVisibilityPause.ts";
import type {
  AttachmentSidebarPayload,
  SidebarAttachmentResolver,
} from "../contract";

// Minimal DOM environment so React 19 `createRoot` + `act` can mount and re-render
// a single persistent AttachmentPreviewPanel instance with real effects and Valtio subscriptions.
class FakeNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly childNodes: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  ownerDocument: FakeDocument | null = null;
  #text = "";

  constructor(nodeType: number, nodeName: string, ownerDocument: FakeDocument | null) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }

  get previousSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null;
  }

  get nodeValue(): string | null {
    return this.nodeType === 3 || this.nodeType === 8 ? this.#text : null;
  }

  set nodeValue(value: string | null) {
    this.#text = value ?? "";
  }

  get textContent(): string {
    if (this.nodeType === 3 || this.nodeType === 8) return this.#text;
    return this.childNodes.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    if (this.nodeType === 3 || this.nodeType === 8) {
      this.#text = value;
      return;
    }
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes.length = 0;
    if (value && this.ownerDocument) {
      this.appendChild(this.ownerDocument.createTextNode(value));
    }
  }

  appendChild<T extends FakeNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends FakeNode>(child: T, ref: FakeNode | null): T {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    child.parentNode = this;
    if (idx === -1) {
      this.childNodes.push(child);
    } else {
      this.childNodes.splice(idx, 0, child);
    }
    return child;
  }

  removeChild<T extends FakeNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  contains(other: FakeNode | null): boolean {
    let cur: FakeNode | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeElement extends FakeNode {
  readonly tagName: string;
  readonly namespaceURI: string;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  readonly listeners = new Map<string, Set<EventListener>>();

  constructor(tag: string, ownerDocument: FakeDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, tag.toUpperCase(), ownerDocument);
    this.tagName = tag.toUpperCase();
    this.namespaceURI = namespaceURI;
  }

  get className(): string {
    return this.attributes.get("class") ?? "";
  }

  set className(value: string) {
    this.attributes.set("class", String(value ?? ""));
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node instanceof FakeElement);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  setAttributeNS(_ns: string | null, name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(): boolean {
    return true;
  }

  focus(): void {}
  blur(): void {}
}

class FakeDocument extends FakeNode {
  readonly defaultView: typeof globalThis;
  readonly documentElement: FakeElement;
  readonly body: FakeElement;
  readonly head: FakeElement;
  readonly activeElement: FakeElement | null = null;
  readonly listeners = new Map<string, Set<EventListener>>();

  constructor(view: typeof globalThis) {
    super(9, "#document", null);
    this.defaultView = view;
    this.documentElement = new FakeElement("html", this);
    this.head = new FakeElement("head", this);
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  createElementNS(ns: string, tag: string): FakeElement {
    return new FakeElement(tag, this, ns);
  }

  createTextNode(text: string): FakeNode {
    const node = new FakeNode(3, "#text", this);
    node.nodeValue = String(text);
    return node;
  }

  createComment(data: string): FakeNode {
    const node = new FakeNode(8, "#comment", this);
    node.nodeValue = String(data);
    return node;
  }

  getElementById(): FakeElement | null {
    return null;
  }

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }
}

const fakeDocument = new FakeDocument(globalThis);
const g = globalThis as Record<string, unknown>;
g.IS_REACT_ACT_ENVIRONMENT = true;
g.window = globalThis;
g.document = fakeDocument;
g.Node = FakeNode;
g.Element = FakeElement;
g.HTMLElement = FakeElement;
g.HTMLIFrameElement = class HTMLIFrameElement extends FakeElement {};
g.SVGElement = FakeElement;
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);
g.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const React = requireFromWorkbench("react") as typeof import("react");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");

interface FakeMediaController extends PauseableMediaElementLike {
  readonly playListeners: Set<() => void>;
  readonly getPauseCalls: () => number;
  readonly getPlayEventBlockedCount: () => number;
  setPlaying: () => void;
  dispatchPlay: () => void;
}

function createFakeMedia(): FakeMediaController {
  const playListeners = new Set<() => void>();
  let paused = false;
  let pauseCalls = 0;
  let playEventBlockedCount = 0;
  return {
    playListeners,
    get paused() {
      return paused;
    },
    getPauseCalls: () => pauseCalls,
    getPlayEventBlockedCount: () => playEventBlockedCount,
    setPlaying() {
      paused = false;
    },
    dispatchPlay() {
      paused = false;
      for (const listener of [...playListeners]) {
        listener();
      }
      if (paused) {
        playEventBlockedCount += 1;
      }
    },
    pause() {
      pauseCalls += 1;
      paused = true;
    },
    addEventListener(type, listener) {
      if (type === "play") playListeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === "play") playListeners.delete(listener);
    },
  };
}

interface ViewerLifecycleState {
  onImageError?: () => void;
  onStateChange?: (state: { readonly error: Error | null }) => void;
  mountCount: number;
  unmountCount: number;
  renderCount: number;
  lastProps: {
    readonly fileName: string;
    readonly mimeType?: string;
    readonly visible?: boolean;
    readonly url?: string;
  } | null;
  media: FakeMediaController;
}

let viewerLifecycle: ViewerLifecycleState = {
  mountCount: 0,
  unmountCount: 0,
  renderCount: 0,
  lastProps: null,
  media: createFakeMedia(),
};

function resetViewerLifecycle(): ViewerLifecycleState {
  viewerLifecycle = {
    mountCount: 0,
    unmountCount: 0,
    renderCount: 0,
    lastProps: null,
    media: createFakeMedia(),
  };
  return viewerLifecycle;
}

const serviceInstances = new Map<unknown, unknown>();
g.__testReact = React;
g.__testAttachHiddenMediaPauseGuard = attachHiddenMediaPauseGuard;
g.__testGetViewerLifecycle = () => viewerLifecycle;
g.__testGetService = (token: unknown) => {
  const found = serviceInstances.get(token);
  if (!found) throw new Error(`Missing stub service for token: ${String(token)}`);
  return found;
};

const DI_STUB_URL =
  "data:text/javascript,export function createDecorator(id){return Symbol.for('test-di:' + id);} export function useService(token){return globalThis.__testGetService(token);}";
const I18N_STUB_URL =
  "data:text/javascript,export async function ensureI18nNamespaces(){} export function t(key){return key;} export function useDokodI18n(){return {t, locale:'zh-CN'};} export function formatLocaleNumber(n){return String(n);} export function formatLocaleDateTime(v){return String(v ?? '');}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(){}, success(){}, info(){}, dismiss(){} };";
const QUICK_TOOLTIP_STUB_URL =
  "data:text/javascript,export function QuickTooltip({ children }){return children;}";
const DROPDOWN_STUB_URL =
  "data:text/javascript,export function DropdownMenu({ children }){return children;} export function DropdownMenuTrigger({ children }){return children;} export function DropdownMenuContent({ children }){return children;} export function DropdownMenuItem({ children }){return children;} export function DropdownMenuSeparator(){return null;}";
const FILE_VIEWER_REACT_STUB_URL =
  "data:text/javascript,export function FileViewer(props){const R = globalThis.__testReact; const state = globalThis.__testGetViewerLifecycle(); state.renderCount += 1; state.lastProps = { fileName: props.fileName, mimeType: props.mimeType, visible: props.visible, url: props.url }; state.onStateChange = props.onStateChange; R.useEffect(() => { state.mountCount += 1; return () => { state.unmountCount += 1; }; }, []); R.useEffect(() => globalThis.__testAttachHiddenMediaPauseGuard(state.media, props.visible ?? true), [props.visible]); return R.createElement('div', { 'data-file-viewer': props.fileName, 'data-visible': String(props.visible) });} export function ImageFilePreview(props){globalThis.__testGetViewerLifecycle().onImageError = props.onError; return globalThis.__testReact.createElement('div', { 'data-image-preview': 'true' });} export function postHtmlPreviewLocate(){} export function postHtmlPreviewPointerUp(){}";
const FILE_VIEWER_CORE_STUB_URL =
  "data:text/javascript,export function isWorkspaceHtmlFile(name, mimeType){return /\\.html?$/i.test(name || '') || /^text\\/html/i.test(mimeType || '');} export function isWorkspaceMarkdownFile(name){return /\\.md$/i.test(name || '');}";
const FILE_VIEWER_CATALOG_RUNTIME_STUB_URL =
  "data:text/javascript,export const defaultFileViewerCatalog = { supports(name, mimeType) { return ['application/pdf', 'text/plain', 'text/html'].includes(mimeType); } };";
const FILE_VIEWER_CATALOG_STUB_URL =
  "data:text/javascript,export function warmFileViewerForResource(){}";
const HTML_PREVIEW_STUB_URL =
  "data:text/javascript,export class HtmlPreviewError extends Error {} export const STANDALONE_HTML_CAPTURE_URL = 'https://capture.example.com'; export function peekHtmlPreviewEndpoint(){return { previewId: 'pv-1', origin: 'https://preview.example.com' };} export async function prepareStandaloneHtmlPreview(){return { previewId: 'pv-1', origin: 'https://preview.example.com' };} export async function resolveHtmlPreviewEndpoint(){return { previewId: 'pv-1', origin: 'https://preview.example.com' };} export function standaloneHtmlLogicalUrl(name, origin){return `${origin || ''}/${name}`;} export function validateHtmlPreviewTarget(){return null;}";
const TRANSFERS_STUB_URL =
  "data:text/javascript,export async function downloadFileContent(){return new Response('', { status: 200 });}";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export function onLocalReadCacheCleared(){return () => {};}";
const DRIVE_PRES_STUB_URL =
  "data:text/javascript,export function preloadDriveItemViewerDialog(){} export function DriveSaveAction(){return null}";
const WEBSITE_ANNOTATIONS_STUB_URL =
  "data:text/javascript,export function WebsiteAnnotationOverlay(){return null;} export function WebsiteAnnotationTools(){return null;}";
const IMAGE_ANNOTATION_STUB_URL =
  "data:text/javascript,export function ImageAnnotationOverlay(){return null;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/infra/di") {
      return { url: DI_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/QuickTooltip")) {
      return { url: QUICK_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/dropdown-menu") {
      return { url: DROPDOWN_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/file-viewer/react") {
      return { url: FILE_VIEWER_REACT_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/file-viewer/core") {
      return { url: FILE_VIEWER_CORE_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/fileViewerCatalogRuntime")) {
      return { url: FILE_VIEWER_CATALOG_RUNTIME_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/fileViewerCatalog")) {
      return { url: FILE_VIEWER_CATALOG_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/htmlPreview")) {
      return { url: HTML_PREVIEW_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/sdk/transfers") {
      return { url: TRANSFERS_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/localReadCache")) {
      return { url: LOCAL_CACHE_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../drive/presentation") {
      return { url: DRIVE_PRES_STUB_URL, shortCircuit: true };
    }
    if (specifier === "./WebsiteAnnotations") {
      return { url: WEBSITE_ANNOTATIONS_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/ImageAnnotationOverlay")) {
      return { url: IMAGE_ANNOTATION_STUB_URL, shortCircuit: true };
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
      if (parsed.pathname.endsWith(".css") || parsed.pathname.endsWith(".svg")) {
        return {
          format: "module",
          source: "export default '';",
          shortCircuit: true,
        };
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

const { IDriveItemViewer } = await import("../../drive/contract.ts");
const { IWebPreview, IWebsiteAnnotations } = await import("../contract.ts");
const { ICompanionSidebar } = await import("../../companion-sidebar/contract.ts");
const { CompanionSidebarService } = await import(
  "../../companion-sidebar/application/companionSidebarService.ts"
);
const {
  createInitialKeptPreviewPanelsState,
  discardKeptPanel,
  previewCacheKey,
  syncActiveKeptPanel,
} = await import("../../companion-sidebar/presentation/keptPreviewPanels.ts");
const { PreviewTabs } = await import("../application/previewTabs.ts");
const { WebPreviewService } = await import("../application/webPreviewService.ts");
const { AttachmentPreviewPanel } = await import("./AttachmentPreviewPanel.tsx");

function createTestResolver(entry: {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly url: string;
  readonly sizeBytes?: string;
}): SidebarAttachmentResolver {
  return {
    store: proxy({
      items: {
        [entry.id]: {
          status: "ready" as const,
          name: entry.name,
          mimeType: entry.mimeType,
          ...(entry.sizeBytes !== undefined ? { sizeBytes: entry.sizeBytes } : {}),
          url: entry.url,
          resourceId: `res:${entry.id}`,
        },
      },
      localPreviews: {},
    }),
    prepare: async () => undefined,
    peekContent: () => null,
    resolveDownload: async () => { throw new Error("Unexpected download"); },
    resolveContent: async () => ({
      url: entry.url,
      fileName: entry.name,
      mimeType: entry.mimeType,
      ...(entry.sizeBytes !== undefined ? { sizeBytes: entry.sizeBytes } : {}),
    }),
  };
}

function setupServices(webPreview: {
  attachmentResolverFor(bindingId: number): SidebarAttachmentResolver | null;
}) {
  const annotationsStore = proxy({
    phase: "detached" as "detached" | "connecting" | "ready" | "unavailable",
    mode: null as "element" | "rectangle" | null,
    canComment: false,
    attachableThreadIds: [] as string[],
    error: "",
    viewport: null,
    frame: null,
    markers: [],
    hover: null,
    capturing: null,
  });

  serviceInstances.clear();
  serviceInstances.set(IWebPreview, {
    tabs: new PreviewTabs(null, "").store,
    attachmentResolverFor: (bindingId: number) => webPreview.attachmentResolverFor(bindingId),
    driveItemResolverFor: () => null,
    citeImageUrl: () => false,
    describeTab: () => undefined,
    canQuoteIn: () => false,
    insertQuoteIn: () => false,
    canSaveExcerptToInbox: () => false,
    saveExcerptToInbox: () => false,
  });
  serviceInstances.set(IDriveItemViewer, {
    openAttachment: () => undefined,
    openImageUrl: () => undefined,
    openDriveItem: () => undefined,
  });
  serviceInstances.set(IWebsiteAnnotations, {
    store: annotationsStore,
    close: () => undefined,
    toggle: () => undefined,
  });
  serviceInstances.set(ICompanionSidebar, { open: () => false });

  return { annotationsStore };
}

async function flushValtio(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function makePanelElement(attachment: AttachmentSidebarPayload, visible: boolean) {
  return React.createElement(AttachmentPreviewPanel, {
    scopeKey: "thread:1",
    attachment,
    visible,
    canGoBack: false,
    onBack: () => undefined,
    onClose: () => undefined,
  });
}

describe("AttachmentPreviewPanel persistent-instance visibility, media pause, and duplicate-binding retention", () => {

  it("keeps inner attachment viewer mounted across duplicate A -> B -> A and both back() presses without falling back to expired state", async () => {
    const lifecycle = resetViewerLifecycle();
    const sidebar = new CompanionSidebarService();
    const preview = new WebPreviewService("https://app.dokod.ai", sidebar, new PreviewTabs(null, ""));
    const resolverA = createTestResolver({
      id: "att-A",
      name: "design.pdf",
      mimeType: "application/pdf",
      url: "https://cdn.example.com/design.pdf",
    });
    const resolverB = createTestResolver({
      id: "att-B",
      name: "photo.png",
      mimeType: "image/png",
      url: "https://cdn.example.com/photo.png",
    });
    setupServices(preview);
    sidebar.setScope("thread:1");

    let keptState = createInitialKeptPreviewPanelsState(null, false);
    const syncKept = () => {
      const { scopeKey, open, content, canGoBack } = sidebar.store;
      if (!scopeKey || !content) return;
      keptState = syncActiveKeptPanel(
        keptState,
        {
          cacheKey: previewCacheKey(scopeKey, content),
          scopeKey,
          content,
          canGoBack,
        },
        open,
      );
    };
    sidebar.onContentDiscarded((discarded, discardedScopeKey) => {
      keptState = discardKeptPanel(keptState, discarded, discardedScopeKey, (candidateScopeKey) =>
        sidebar.findRetainedContent(candidateScopeKey, discarded),
      );
    });

    const container = fakeDocument.createElement("div");
    fakeDocument.body.appendChild(container);
    const root = createRoot(container as unknown as HTMLElement);

    try {
      // Open A1 -> mount panel A.
      preview.openAttachment({
        scopeKey: "thread:1",
        attachmentId: "att-A",
        name: "design.pdf",
        mimeType: "application/pdf",
        resolver: resolverA,
      });
      syncKept();
      const keptA1 = keptState.panels.find((p) => p.content.key === "att-A")!;
      const bindingA1 = (keptA1.content.payload as AttachmentSidebarPayload).bindingId;

      await React.act(async () => {
        root.render(makePanelElement(keptA1.content.payload as AttachmentSidebarPayload, true));
      });
      assert.equal(lifecycle.mountCount, 1);
      assert.equal(lifecycle.unmountCount, 0);

      // Open B, an image and so without a tab -> Open A2 (new bindingId for att-A).
      preview.openAttachment({
        scopeKey: "thread:1",
        attachmentId: "att-B",
        name: "photo.png",
        mimeType: "image/png",
        resolver: resolverB,
      });
      syncKept();
      preview.openAttachment({
        scopeKey: "thread:1",
        attachmentId: "att-A",
        name: "design.pdf",
        mimeType: "application/pdf",
        resolver: resolverA,
      });
      syncKept();
      const keptA2 = keptState.panels.find((p) => p.content.key === "att-A")!;
      const bindingA2 = (keptA2.content.payload as AttachmentSidebarPayload).bindingId;
      assert.notEqual(bindingA2, bindingA1);

      await React.act(async () => {
        root.render(makePanelElement(keptA2.content.payload as AttachmentSidebarPayload, true));
      });
      assert.equal(lifecycle.mountCount, 1);
      assert.equal(lifecycle.unmountCount, 0);

      // Back #1 (A2 -> B): bindingA2 is discarded; kept panel A MUST rebind to surviving bindingA1,
      // keeping the inner FileViewer mounted (zero unmount, zero expired fallback!).
      assert.equal(sidebar.back(), true);
      syncKept();
      assert.equal(preview.attachmentResolverFor(bindingA2), null);
      assert.equal(preview.attachmentResolverFor(bindingA1), resolverA);
      const keptAAfterBack1 = keptState.panels.find((p) => p.content.key === "att-A")!;
      assert.equal((keptAAfterBack1.content.payload as AttachmentSidebarPayload).bindingId, bindingA1);

      await React.act(async () => {
        root.render(
          makePanelElement(keptAAfterBack1.content.payload as AttachmentSidebarPayload, false),
        );
      });
      assert.equal(
        lifecycle.unmountCount,
        0,
        "Inner FileViewer must NOT unmount on first back() of duplicate attachment A -> B -> A",
      );
      assert.equal(lifecycle.mountCount, 1);
      assert.equal(container.textContent.includes("expiredError"), false);

      // Back #2 (B -> A1): panel A becomes visible again on the exact same viewer instance!
      assert.equal(sidebar.back(), true);
      syncKept();
      const keptAAfterBack2 = keptState.panels.find((p) => p.content.key === "att-A")!;
      await React.act(async () => {
        root.render(
          makePanelElement(keptAAfterBack2.content.payload as AttachmentSidebarPayload, true),
        );
      });
      assert.equal(lifecycle.mountCount, 1);
      assert.equal(lifecycle.unmountCount, 0);
      assert.equal(lifecycle.lastProps?.visible, true);
      assert.equal(lifecycle.lastProps?.fileName, "design.pdf");
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      fakeDocument.body.removeChild(container);
      preview.dispose();
      sidebar.dispose();
    }
  });

  it("shows the file size when a tab opens from prefetched attachment metadata alone", async () => {
    const file = { id: "att-cached", name: "report.pdf", mimeType: "application/pdf", url: "https://cdn.example.com/report.pdf", sizeBytes: "3072" };
    const resolver = {
      ...createTestResolver(file),
      store: proxy({ items: {}, localPreviews: {} }),
      peekContent: () => ({ ...file, fileName: file.name }),
    };
    setupServices({ attachmentResolverFor: () => resolver });
    const container = fakeDocument.createElement("div");
    const root = createRoot(container as unknown as HTMLElement);
    try {
      await React.act(async () => root.render(makePanelElement({
        bindingId: 1, attachmentId: file.id, name: file.name, mimeType: file.mimeType, logicalUrl: "", canCite: false,
      }, true)));
      assert.match(container.textContent, /3 KB/);
    } finally {
      await React.act(async () => root.unmount());
    }
  });

  it("keeps a shown file on its link after the link expires, renews it once on failure, then says the load failed", async () => {
    const lifecycle = resetViewerLifecycle();
    const url = "https://cdn.example.com/report.pdf";
    const resolver = createTestResolver({
      id: "att-pdf",
      name: "report.pdf",
      mimeType: "application/pdf",
      url,
    });
    const items = resolver.store.items as Record<string, unknown>;
    const ready = { ...resolver.store.items["att-pdf"]! };
    const prepared: boolean[] = [];
    setupServices({
      attachmentResolverFor: () => ({
        ...resolver,
        prepare: async (_id, options) => {
          prepared.push(Boolean(options?.forceRefresh));
          items["att-pdf"] = { ...ready };
        },
      }),
    });
    const attachment = {
      bindingId: 1,
      attachmentId: "att-pdf",
      name: "report.pdf",
      mimeType: "application/pdf",
      logicalUrl: "",
      canCite: false,
    };
    const container = fakeDocument.createElement("div");
    const root = createRoot(container as unknown as HTMLElement);
    try {
      await React.act(async () => root.render(makePanelElement(attachment, true)));
      await React.act(async () => {
        delete items["att-pdf"];
        await flushValtio();
      });
      assert.equal(lifecycle.mountCount, 1);
      assert.equal(lifecycle.unmountCount, 0);
      assert.equal(lifecycle.lastProps?.url, url);
      assert.deepEqual(prepared, []);

      await React.act(async () => {
        lifecycle.onStateChange?.({ error: new Error("Forbidden") });
        await flushValtio();
      });
      assert.deepEqual(prepared, [true]);
      assert.doesNotMatch(container.textContent, /attachment.loadFailedNotice/);

      await React.act(async () => {
        lifecycle.onStateChange?.({ error: new Error("Forbidden") });
        await flushValtio();
      });
      assert.deepEqual(prepared, [true]);
      assert.match(container.textContent, /attachment.loadFailedNotice/);
      assert.match(container.textContent, /attachment.reload/);
      assert.match(container.textContent, /attachment.downloadFile/);
    } finally {
      await React.act(async () => root.unmount());
    }
  });

});

it("stops loading after a failed preview import and retries the same TXT attachment in place", async (context) => {
  const { createWebPreviewSidebarConfigs } = await import("./sidebarConfigs.tsx");
  const noop = () => {};
  const { configs } = createWebPreviewSidebarConfigs({ annotations: { cancel: noop } });
  const config = configs.find(entry => entry.kind === "attachment")!;
  const file = { id: "att-txt", name: "qa-first.txt", mimeType: "text/plain", url: "https://cdn.example.com/qa-first.txt" };
  const resolver = createTestResolver(file);
  setupServices({ attachmentResolverFor: () => resolver });
  const opened: string[] = [];
  serviceInstances.set(IDriveItemViewer, {
    openAttachment: ({ attachmentId }: { attachmentId: string }) => opened.push(attachmentId),
  });
  const viewer = resetViewerLifecycle();
  const { window } = new JSDOM("<main></main>");
  const container = window.document.querySelector("main")!;
  const root = createRoot(container, { onCaughtError: noop });
  context.mock.method(console, "error", noop);
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let offline = true;
  const blocked = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (offline && specifier === "./AttachmentPreviewPanel") {
        throw new TypeError("Failed to fetch dynamically imported module");
      }
      return nextResolve(specifier, context);
    },
  });
  context.after(async () => {
    blocked.deregister();
    await React.act(async () => root.unmount());
    window.close();
  });

  await React.act(async () => root.render(config.render({
    scopeKey: "thread:1",
    content: {
      kind: config.kind, key: file.id,
      payload: { bindingId: 1, attachmentId: file.id, name: file.name, mimeType: file.mimeType },
    },
    visible: true, compact: false, maximized: false, canGoBack: false, overlay: false,
    toggleMaximized: noop, showHome: noop, back: noop, close: noop,
  })));
  await context.waitFor(async () => {
    await React.act(async () => context.mock.timers.runAll());
    assert.equal(container.querySelector('[role="alert"]')?.textContent, "common.chat.markdown.previewLoadFailed");
  });
  const retry = [...container.querySelectorAll<HTMLButtonElement>('[data-slot="error-state"] button')]
    .find(button => button.textContent === "common.actions.retry");
  assert.ok(retry);
  assert.equal(viewer.mountCount, 0);

  offline = false;
  await React.act(async () => retry.click());
  assert.equal(container.querySelector('[role="alert"]'), null);
  assert.equal(viewer.lastProps?.fileName, file.name);
  const preview = container.querySelector<HTMLButtonElement>(
    'button[aria-label="workspaces.preview.attachment.openGlobalPreview"]',
  );
  assert.ok(preview);
  await React.act(async () => preview.click());
  assert.deepEqual(opened, [file.id]);
});

it("prepares a cold Drive HTML tab on first intent and only reuses matching content once", async () => {
  const { preloadTabFile, peekPreparedTab, takePreparedTab } = await import("../application/previewTabPreload.ts");
  const { storeCachedFileContent, evictCachedFileContent } = await import("../../../shared/fileContentPreloadCache.ts");
  const preview = new WebPreviewService("https://app.dokod.ai", new CompanionSidebarService(), new PreviewTabs(null, ""));
  const tab = { kind: "drive-item" as const, id: "doc", name: "doc.html", mimeType: "text/html", annotationContext: null };
  const url = "https://files.example/doc.html";
  const source = "<p>first</p>";
  const item = {
    id: tab.id, name: tab.name, kind: "file", contentSourceType: "resource", contentType: tab.mimeType,
    state: "active", version: "1", size: String(source.length), previewable: true, parentId: "root",
    trashedRootId: "", createdAt: "", modifiedAt: "", path: "/doc.html",
  } as const;
  let ready = false;
  const drive = {
    async prefetchItemPreview() {
      await Promise.resolve();
      storeCachedFileContent({ url, bytes: new TextEncoder().encode(source) });
      ready = true;
    },
    peekItemPreview: () => ready ? { name: tab.name, mimeType: tab.mimeType, item, url, linkUrl: "", sizeBytes: item.size } : null,
  };
  const warm = () => preloadTabFile(preview, drive, tab, "assistant:1", new AbortController().signal);
  try {
    await warm();
    const first = peekPreparedTab(preview, url);
    assert.ok(first);
    assert.equal(takePreparedTab(preview, first.previewId, "changed", tab.name, false), undefined);
    await warm();
    const second = peekPreparedTab(preview, url);
    assert.ok(second);
    assert.ok(takePreparedTab(preview, second.previewId, source, tab.name, false));
    assert.equal(peekPreparedTab(preview, url), undefined);
    const leave = new AbortController();
    const pending = preloadTabFile(preview, drive, tab, "assistant:1", leave.signal);
    leave.abort();
    await pending;
    assert.equal(peekPreparedTab(preview, url), undefined);
  } finally {
    evictCachedFileContent(url);
    preview.dispose();
  }
});
