import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const UI_TOOLTIP_STUB_URL =
  "data:text/javascript,export function QuickTooltip({ children }){ return children; } export function OverflowTooltip({ children }){ return children; }";
const UI_BUTTON_STUB_URL =
  "data:text/javascript,import React from 'react'; export function Button({ children, ...props }){ return React.createElement('button', props, children); }";
const UI_ROLLING_NUMBER_STUB_URL =
  "data:text/javascript,export function RollingNumber({ value }){ return String(value); }";
const UI_DROPDOWN_STUB_URL =
  "data:text/javascript,import React from 'react'; export function DropdownMenu({ children }){ return React.createElement(React.Fragment, null, children); } export function DropdownMenuTrigger({ children }){ return children; } export function DropdownMenuContent({ children, portalContainer }){ return React.createElement('div', { 'data-dropdown-content': 'true', 'data-portal-container': portalContainer ? 'custom' : 'default' }, children); } export function DropdownMenuItem({ children, onSelect, asChild, disabled, ...rest }){ if (asChild) return children; return React.createElement('button', { type: 'button', disabled, onClick: onSelect, ...rest }, children); } export function DropdownMenuRadioGroup({ children }){ return React.createElement('div', null, children); } export function DropdownMenuRadioItem({ children }){ return React.createElement('div', null, children); } export function DropdownMenuSub({ children }){ return React.createElement('div', null, children); } export function DropdownMenuSubContent({ children }){ return React.createElement('div', null, children); } export function DropdownMenuSubTrigger({ children }){ return React.createElement('div', null, children); }";
const UI_ICONS_STUB_URL =
  "data:text/javascript,import React from 'react'; const Icon = (props) => React.createElement('span', { 'data-icon': 'true', ...props }); export const AddIcon = Icon; export const AddLinedIcon = Icon; export const ArrowLeftIcon = Icon; export const ArrowRightIcon = Icon; export const DownloadIcon = Icon; export const FileLinedIcon = Icon; export const FolderIcon = Icon; export const GaugeLinedIcon = Icon; export const MaximizeIcon = Icon; export const MinusIcon = Icon; export const MoreHorizontalIcon = Icon; export const PauseIcon = Icon; export const PictureInPictureIcon = Icon; export const PlayIcon = Icon; export const RestoreIcon = Icon; export const ShrinkLabel = Icon; export const VolumeOffIcon = Icon; export const VolumeOnIcon = Icon; export const ZoomInIcon = Icon; export const ZoomOutIcon = Icon;";
const SDK_TRANSFERS_STUB_URL =
  "data:text/javascript,export async function downloadFileContent(){ throw new Error('unexpected downloadFileContent'); }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (specifier === "@dokod/ui-system/components/tooltip") {
      return { url: UI_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/button") {
      return { url: UI_BUTTON_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/rolling-number") {
      return { url: UI_ROLLING_NUMBER_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/dropdown-menu") {
      return { url: UI_DROPDOWN_STUB_URL, shortCircuit: true };
    }
    if (
      specifier === "@dokod/ui-system/icons/system-icons" ||
      specifier === "@dokod/ui-system/icons/linear-icons" ||
      specifier === "@dokod/ui-system/icons"
    ) {
      return { url: UI_ICONS_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/sdk/transfers") {
      return { url: SDK_TRANSFERS_STUB_URL, shortCircuit: true };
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
  url: "https://app.dokod.test/workbench/",
});
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.HTMLVideoElement = dom.window.HTMLVideoElement;
g.HTMLAudioElement = dom.window.HTMLAudioElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Event = dom.window.Event;
g.CustomEvent = dom.window.CustomEvent;
g.MouseEvent = dom.window.MouseEvent;
g.PointerEvent = dom.window.MouseEvent;
g.KeyboardEvent = dom.window.KeyboardEvent;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.MutationObserver = dom.window.MutationObserver;
g.AbortController = dom.window.AbortController;
g.AbortSignal = dom.window.AbortSignal;
g.IS_REACT_ACT_ENVIRONMENT = true;

// Wire Picture-in-Picture API onto JSDOM so @videojs/react exercises real PiP state transitions.
let currentPipElement: Element | null = null;
let nativePipRequests = 0;
let exitPipCalls = 0;
Object.defineProperty(dom.window.document, "pictureInPictureEnabled", {
  configurable: true,
  get: () => true,
});
Object.defineProperty(dom.window.document, "pictureInPictureElement", {
  configurable: true,
  get: () => currentPipElement,
});
Object.defineProperty(dom.window.document, "exitPictureInPicture", {
  configurable: true,
  value: async () => {
    exitPipCalls += 1;
    const prev = currentPipElement;
    currentPipElement = null;
    if (prev) {
      prev.dispatchEvent(new dom.window.Event("leavepictureinpicture"));
    }
  },
});
Object.defineProperty(dom.window.HTMLVideoElement.prototype, "requestPictureInPicture", {
  configurable: true,
  value: async function requestPictureInPicture(this: HTMLVideoElement) {
    nativePipRequests += 1;
    currentPipElement = this;
    this.dispatchEvent(new dom.window.Event("enterpictureinpicture"));
    return {};
  },
});

const React = requireFromWorkbench("react") as typeof import("react");
const { act } = React;
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");
const JSZip = (requireFromWorkbench("jszip") as { default?: typeof import("jszip") }).default ??
  (requireFromWorkbench("jszip") as typeof import("jszip"));

const { WorkspaceMediaPlayer } = await import(
  "../../../../packages/file-viewer/src/react/WorkspaceMediaPlayer.tsx"
);
const { WorkspaceFileViewer } = await import(
  "../../../../packages/file-viewer/src/react/WorkspaceFileViewer.tsx"
);
const { createDefaultWorkspaceFileViewerCatalog } = await import(
  "../../../../packages/file-viewer/src/presets/index.ts"
);
const {
  attachHiddenMediaPauseGuard,
  isActivePictureInPicture,
} = await import(
  "../../../../packages/file-viewer/src/core/mediaVisibilityPause.ts"
);
const { zhCNCommon } = await import("../i18n/locales/zh-CN.common.ts");

function installMockDocumentPictureInPicture() {
  const enterListeners = new Set<(event: Event) => void>();
  let activeWindow: (Window & { __simulateSystemClose?: () => void }) | null = null;
  const requests: Array<Record<string, unknown> | undefined> = [];

  const api = {
    get window() {
      return activeWindow;
    },
    addEventListener(type: string, listener: (event: Event) => void) {
      if (type === "enter") enterListeners.add(listener);
    },
    removeEventListener(type: string, listener: (event: Event) => void) {
      if (type === "enter") enterListeners.delete(listener);
    },
    async requestWindow(options?: Record<string, unknown>) {
      requests.push(options);
      const pipDom = new JSDOM("<!doctype html><html><head></head><body></body></html>", {
        url: "about:blank",
      });
      const pipWin = pipDom.window as unknown as Window & {
        __simulateSystemClose: () => void;
      };
      let isClosed = false;
      Object.defineProperty(pipWin, "closed", {
        configurable: true,
        get: () => isClosed,
      });
      const closeWindow = () => {
        if (isClosed) return;
        pipWin.dispatchEvent(new pipDom.window.Event("pagehide"));
        isClosed = true;
        if (activeWindow === pipWin) {
          activeWindow = null;
        }
      };
      pipWin.close = closeWindow;
      pipWin.__simulateSystemClose = closeWindow;
      activeWindow = pipWin;
      const enterEvent = new dom.window.Event("enter") as Event & { window?: Window };
      enterEvent.window = pipWin;
      for (const listener of enterListeners) {
        listener(enterEvent);
      }
      return pipWin;
    },
  };

  Object.defineProperty(dom.window, "documentPictureInPicture", {
    configurable: true,
    value: api,
  });

  return {
    api,
    requests,
    getActiveWindow: () => activeWindow,
    restore() {
      if (activeWindow && !activeWindow.closed) {
        activeWindow.close();
      }
      delete (dom.window as unknown as Record<string, unknown>).documentPictureInPicture;
    },
  };
}

function makeValidMovBytes(): ArrayBuffer {
  const bytes = new Uint8Array(16);
  // ISO BMFF / QuickTime `ftyp` box at offset 4.
  bytes[4] = 0x66; // f
  bytes[5] = 0x74; // t
  bytes[6] = 0x79; // y
  bytes[7] = 0x70; // p
  bytes[8] = 0x71; // q
  bytes[9] = 0x74; // t
  bytes[10] = 0x20;
  bytes[11] = 0x20;
  return bytes.buffer;
}

describe("WorkspaceMediaPlayer Picture-in-Picture localized overlay", () => {

  it("uses Document Picture-in-Picture when supported, syncs theme/styles, preserves playback state across return, and cleans up", async () => {
    currentPipElement = null;
    nativePipRequests = 0;
    exitPipCalls = 0;
    const mockDocPip = installMockDocumentPictureInPicture();

    document.documentElement.setAttribute("data-theme", "light");
    document.documentElement.setAttribute("lang", "zh-CN");
    document.documentElement.setAttribute("data-text-layout", "cjk");
    const themeStyle = document.createElement("style");
    themeStyle.textContent = ":root[data-theme='dark'] { --black-stationary: black; }";
    document.head.appendChild(themeStyle);

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          React.createElement(WorkspaceMediaPlayer, {
            kind: "video",
            src: "https://cdn.dokod.test/demo.mp4",
            fileName: "demo.mp4",
            labels: zhCNCommon.mediaPlayer,
          }),
        );
      });

      const initialVideo = host.querySelector<HTMLVideoElement>("video");
      assert.ok(initialVideo, "expected initial <video> element");

      let mockPaused = false;
      let mockTime = 9.5;
      let playCalls = 0;
      let pauseCalls = 0;
      Object.defineProperty(initialVideo, "paused", {
        configurable: true,
        get: () => mockPaused,
      });
      Object.defineProperty(initialVideo, "currentTime", {
        configurable: true,
        get: () => mockTime,
        set: (v: number) => {
          mockTime = v;
        },
      });
      initialVideo.play = async () => {
        playCalls += 1;
        mockPaused = false;
      };
      initialVideo.pause = () => {
        pauseCalls += 1;
        mockPaused = true;
      };

      const enterPipButton = host.querySelector<HTMLButtonElement>(
        `button[aria-label="${zhCNCommon.mediaPlayer.enterPictureInPicture}"]`,
      );
      assert.ok(enterPipButton, "expected localized Enter Picture-in-Picture menu button");

      await act(async () => {
        enterPipButton.click();
      });

      assert.equal(nativePipRequests, 0, "must NOT fall back to native video.requestPictureInPicture when Document PiP is supported");
      assert.equal(mockDocPip.requests.length, 1, "expected one documentPictureInPicture.requestWindow call");
      const pipWin = mockDocPip.getActiveWindow();
      assert.ok(pipWin, "expected active Document PiP window");

      // Theme, lang, title, and stylesheets are synced into the Document PiP document.
      assert.equal(pipWin.document.documentElement.getAttribute("data-theme"), "light");
      assert.equal(pipWin.document.documentElement.getAttribute("lang"), "zh-CN");
      assert.equal(pipWin.document.documentElement.getAttribute("data-text-layout"), "cjk");
      assert.equal(pipWin.document.title, "demo.mp4");
      assert.ok(
        pipWin.document.head.querySelector('style[data-dokod-doc-pip-base="true"]'),
        "expected Document PiP base stylesheet",
      );
      assert.ok(
        [...pipWin.document.head.querySelectorAll("style")].some((s) =>
          s.textContent?.includes("--black-stationary"),
        ),
        "expected opener stylesheet copied into Document PiP window",
      );

      // Live theme switches on opener mirror to the Document PiP document via MutationObserver.
      document.documentElement.setAttribute("data-theme", "dark");
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(pipWin.document.documentElement.getAttribute("data-theme"), "dark");

      // The EXACT same <video> element lives inside the Document PiP window with localized controls.
      const pipVideo = pipWin.document.body.querySelector<HTMLVideoElement>("video");
      assert.strictEqual(pipVideo, initialVideo, "Document PiP must relocate the exact <video> DOM node without remounting");
      assert.equal(
        pipVideo.hasAttribute("disablepictureinpicture"),
        true,
        "native video PiP must be disabled while Document PiP is active",
      );
      assert.equal(pipVideo.currentTime, 9.5, "playback position must be preserved");
      assert.equal(isActivePictureInPicture(pipVideo), true, "mediaVisibilityPause must recognize Document PiP");

      const pipExitButton = pipWin.document.body.querySelector<HTMLButtonElement>(
        `button[data-doc-pip-exit="true"][aria-label="${zhCNCommon.mediaPlayer.exitPictureInPicture}"]`,
      );
      assert.ok(pipExitButton, "expected localized 1-click Exit Picture-in-Picture button inside Document PiP window");

      const pipDropdown = pipWin.document.body.querySelector<HTMLElement>(
        '[data-dropdown-content="true"]',
      );
      assert.equal(
        pipDropdown?.getAttribute("data-portal-container"),
        "custom",
        "MediaMoreMenu must portal inside the Document PiP container",
      );

      // Main page renders localized opaque PiP placeholder overlay.
      const mainOverlay = host.querySelector<HTMLElement>('[data-pip-overlay="true"]');
      assert.ok(mainOverlay, "expected localized PiP placeholder overlay in main window");
      assert.ok(
        mainOverlay.textContent?.includes(zhCNCommon.mediaPlayer.playingInPictureInPicture),
      );
      assert.equal(host.querySelector("video"), null, "<video> should currently reside in Document PiP window");

      // Closing via floating window's Exit PiP button returns the same <video> seamlessly.
      await act(async () => {
        pipExitButton.click();
      });

      assert.equal(pipWin.closed, true, "Document PiP window must close on exit");
      assert.equal(host.querySelector('[data-pip-overlay="true"]'), null, "main overlay must clear on exit");
      assert.strictEqual(
        host.querySelector("video"),
        initialVideo,
        "returning from Document PiP must restore the exact same <video> node into main window",
      );
      assert.equal(initialVideo.hasAttribute("disablepictureinpicture"), false);
      assert.equal(initialVideo.currentTime, 9.5, "playback position must be preserved after return");
      assert.equal(pauseCalls, 0, "visible video must not be paused on return from Document PiP");

      // Observer must be disconnected after exit (theme change no longer touches closed pipDoc).
      document.documentElement.setAttribute("data-theme", "light");
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(pipWin.document.documentElement.getAttribute("data-theme"), "dark");

      // Re-enter Document PiP and test exiting from the main-window overlay button.
      const enterForMainExit = host.querySelector<HTMLButtonElement>(
        `button[aria-label="${zhCNCommon.mediaPlayer.enterPictureInPicture}"]`,
      );
      assert.ok(enterForMainExit);
      await act(async () => {
        enterForMainExit.click();
      });
      const pipWinMainExit = mockDocPip.getActiveWindow();
      assert.ok(pipWinMainExit);
      const mainOverlayExitButton = host.querySelector<HTMLButtonElement>(
        `[data-pip-overlay="true"] button[aria-label="${zhCNCommon.mediaPlayer.exitPictureInPicture}"]`,
      );
      assert.ok(mainOverlayExitButton, "expected localized Exit PiP button inside main-window overlay");
      await act(async () => {
        mainOverlayExitButton.click();
      });
      assert.equal(pipWinMainExit.closed, true, "clicking main-window overlay Exit PiP must close Document PiP");
      assert.strictEqual(host.querySelector("video"), initialVideo);
      assert.equal(host.querySelector('[data-pip-overlay="true"]'), null);

      // Re-enter Document PiP and test system close (`pagehide`) path!
      const reEnterButton = host.querySelector<HTMLButtonElement>(
        `button[aria-label="${zhCNCommon.mediaPlayer.enterPictureInPicture}"]`,
      );
      assert.ok(reEnterButton);
      await act(async () => {
        reEnterButton.click();
      });

      const pipWin2 = mockDocPip.getActiveWindow();
      assert.ok(pipWin2);
      assert.strictEqual(pipWin2.document.body.querySelector("video"), initialVideo);

      await act(async () => {
        pipWin2.__simulateSystemClose?.();
      });

      assert.equal(pipWin2.closed, true);
      assert.strictEqual(host.querySelector("video"), initialVideo, "system pagehide close must restore <video> to main page");
      assert.equal(host.querySelector('[data-pip-overlay="true"]'), null);

      // Re-enter Document PiP and verify unmount closes the floating window cleanly.
      const reEnterButton2 = host.querySelector<HTMLButtonElement>(
        `button[aria-label="${zhCNCommon.mediaPlayer.enterPictureInPicture}"]`,
      );
      assert.ok(reEnterButton2);
      await act(async () => {
        reEnterButton2.click();
      });
      const pipWin3 = mockDocPip.getActiveWindow();
      assert.ok(pipWin3);
      assert.equal(pipWin3.closed, false);

      await act(async () => {
        root.unmount();
      });
      assert.equal(pipWin3.closed, true, "unmounting player must close active Document PiP window");
      assert.equal(playCalls >= 0, true);
    } finally {
      await act(async () => {
        root.unmount();
      });
      mockDocPip.restore();
      themeStyle.remove();
      host.remove();
    }
  });

  it("keeps Document PiP video playing when hidden (visible=false), pauses non-PiP video, and pauses on PiP close while still hidden", async () => {
    const mockDocPip = installMockDocumentPictureInPicture();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          React.createElement(WorkspaceMediaPlayer, {
            kind: "video",
            src: "https://cdn.dokod.test/demo.mp4",
            fileName: "demo.mp4",
            labels: zhCNCommon.mediaPlayer,
            visible: true,
          }),
        );
      });

      const pipVideo = host.querySelector<HTMLVideoElement>("video");
      assert.ok(pipVideo);
      let pipPaused = false;
      let pipPauseCalls = 0;
      Object.defineProperty(pipVideo, "paused", {
        configurable: true,
        get: () => pipPaused,
      });
      pipVideo.pause = () => {
        pipPauseCalls += 1;
        pipPaused = true;
      };

      // Open Document PiP.
      const enterPipButton = host.querySelector<HTMLButtonElement>(
        `button[aria-label="${zhCNCommon.mediaPlayer.enterPictureInPicture}"]`,
      );
      assert.ok(enterPipButton);
      await act(async () => {
        enterPipButton.click();
      });
      const pipWin = mockDocPip.getActiveWindow();
      assert.ok(pipWin);

      // Hide panel (visible -> false): Document PiP video must KEEP playing!
      await act(async () => {
        root.render(
          React.createElement(WorkspaceMediaPlayer, {
            kind: "video",
            src: "https://cdn.dokod.test/demo.mp4",
            fileName: "demo.mp4",
            labels: zhCNCommon.mediaPlayer,
            visible: false,
          }),
        );
      });

      assert.equal(pipPauseCalls, 0, "Document PiP video must NOT be paused when panel becomes hidden");
      assert.equal(pipPaused, false);

      // A play event while in Document PiP and hidden must NOT be paused either.
      pipVideo.dispatchEvent(new pipWin.Event("play"));
      assert.equal(pipPauseCalls, 0);

      // Meanwhile a separate video still in the main document MUST pause when hidden.
      const otherVideo = document.createElement("video");
      document.body.appendChild(otherVideo);
      let otherPaused = false;
      let otherPauseCalls = 0;
      Object.defineProperty(otherVideo, "paused", {
        configurable: true,
        get: () => otherPaused,
      });
      otherVideo.pause = () => {
        otherPauseCalls += 1;
        otherPaused = true;
      };
      const otherCleanup = attachHiddenMediaPauseGuard(otherVideo, false);
      assert.equal(otherPauseCalls, 1, "non-PiP video in main document must still pause when hidden");
      otherCleanup?.();
      otherVideo.remove();

      // Closing the Document PiP window while visible is STILL false must pause the returned video!
      await act(async () => {
        pipWin.__simulateSystemClose?.();
        await Promise.resolve();
      });

      assert.equal(pipPaused, true, "closing Document PiP while hidden must pause the returned video");
      assert.ok(pipPauseCalls >= 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      mockDocPip.restore();
      host.remove();
    }
  });
});

describe("WorkspaceFileViewer archive & buffer media preview", () => {
  it("renders archive-embedded .mov via WorkspaceMediaPlayer with mediaLabels, onDownload, and revokes blob URL on unmount", async () => {
    const createdUrls: Array<{ readonly url: string; readonly type: string }> = [];
    const revokedUrls: string[] = [];
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    let seq = 0;
    URL.createObjectURL = ((blob: Blob) => {
      seq += 1;
      const url = `blob:https://app.dokod.test/archive-media-${seq}`;
      createdUrls.push({ url, type: blob.type });
      return url;
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = ((url: string) => {
      revokedUrls.push(url);
    }) as typeof URL.revokeObjectURL;

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let downloadCalls = 0;

    try {
      const zip = new JSZip();
      zip.file("clips/demo.mov", new Uint8Array(makeValidMovBytes()));
      const archiveBuffer = await zip.generateAsync({ type: "arraybuffer" });
      const catalog = createDefaultWorkspaceFileViewerCatalog();

      await act(async () => {
        root.render(
          React.createElement(WorkspaceFileViewer, {
            buffer: archiveBuffer,
            catalog,
            fileName: "bundle.zip",
            mediaLabels: zhCNCommon.mediaPlayer,
            onDownload: () => {
              downloadCalls += 1;
            },
            variant: "embedded",
          }),
        );
      });

      // Wait for async JSZip load.
      for (let i = 0; i < 10 && !host.querySelector('[role="treeitem"]'); i += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }

      const fileButtons = [...host.querySelectorAll<HTMLButtonElement>('[role="treeitem"]')];
      const movItem = fileButtons.find((btn) => btn.textContent?.includes("demo.mov"));
      assert.ok(movItem, "expected demo.mov entry inside archive tree");

      await act(async () => {
        movItem.click();
      });

      // Wait for entry extraction + catalog probe + blob URL effect.
      for (let i = 0; i < 20 && !host.querySelector('[data-media-player-root="true"]'); i += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }

      const playerRoot = host.querySelector('[data-media-player-root="true"]');
      const video = host.querySelector<HTMLVideoElement>("video");
      assert.ok(playerRoot, "archive .mov must render through WorkspaceMediaPlayer instead of native Flyfish <video controls>");
      assert.ok(video, "expected <video> inside WorkspaceMediaPlayer");
      assert.equal(createdUrls.length, 1, "expected exactly one blob URL created for buffer video");
      assert.equal(createdUrls[0]?.type, "video/quicktime", "blob MIME type must reflect .mov");
      assert.equal(video.getAttribute("src"), createdUrls[0]?.url);
      assert.ok(
        host.querySelector(`button[aria-label="${zhCNCommon.mediaPlayer.moreOptions}"]`),
        "archive video must receive localized mediaLabels",
      );

      const downloadButton = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.includes(zhCNCommon.mediaPlayer.download),
      );
      assert.ok(downloadButton, "archive video must forward onDownload with localized Download menu item");
      await act(async () => {
        downloadButton.click();
      });
      assert.equal(downloadCalls, 1, "clicking Download inside archive video must invoke forwarded onDownload");

      await act(async () => {
        root.unmount();
      });

      assert.deepEqual(
        revokedUrls,
        [createdUrls[0]?.url],
        "blob URL created for archive video must be revoked on unmount",
      );
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      host.remove();
    }
  });

  it("rejects corrupted .mov buffer via catalog probe without creating an object URL", async () => {
    let createdCount = 0;
    const originalCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = ((blob: Blob) => {
      createdCount += 1;
      return originalCreateObjectURL(blob);
    }) as typeof URL.createObjectURL;

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      const catalog = createDefaultWorkspaceFileViewerCatalog();
      const corruptBytes = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]).buffer;

      await act(async () => {
        root.render(
          React.createElement(WorkspaceFileViewer, {
            buffer: corruptBytes,
            catalog,
            fallback: React.createElement("div", { "data-fallback": "true" }, "fallback"),
            fileName: "corrupt.mov",
            mediaLabels: zhCNCommon.mediaPlayer,
            variant: "embedded",
          }),
        );
      });

      for (let i = 0; i < 10 && !host.querySelector('[data-fallback="true"]'); i += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }

      assert.ok(host.querySelector('[data-fallback="true"]'), "corrupt .mov buffer must render fallback");
      assert.equal(createdCount, 0, "corrupt .mov buffer must not allocate an object URL");
    } finally {
      await act(async () => {
        root.unmount();
      });
      URL.createObjectURL = originalCreateObjectURL;
      host.remove();
    }
  });
});

describe("mediaPlayer playingInPictureInPicture translations", () => {
});
