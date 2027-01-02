import { registerWorkbenchError } from "../../../../scripts/resolveWorkbenchError.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
for (const key of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLFormElement",
  "HTMLInputElement",
  "Element",
  "Node",
  "Event",
  "MouseEvent",
  "MutationObserver",
  "getComputedStyle",
] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
}
window.Element.prototype.getBoundingClientRect = function rect() {
  return { x: 100, y: 80, left: 100, top: 80, width: 600, height: 500, right: 700, bottom: 580 } as DOMRect;
};
const observers = new Set<{ target?: Element; fire(): void }>();
window.ResizeObserver = class {
  private readonly callback: () => void;
  constructor(callback: () => void) {
    this.callback = callback;
    observers.add(this);
  }
  target?: Element;
  observe(target: Element): void {
    this.target = target;
  }
  disconnect(): void {
    observers.delete(this);
  }
  fire(): void {
    this.callback();
  }
} as unknown as typeof ResizeObserver;
Object.assign(globalThis, {
  ResizeObserver: window.ResizeObserver,
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true,
});

/**
 * The chrome is not what these tests are about: the panel's job under test is
 * how it asks the shell for a page, so every ui-system part is a plain element.
 */
const UI_STUB = `const h = globalThis.__panelTestCreateElement;
const pass = (tag) => (props) => h(tag, { onClick: props.onClick, disabled: props.disabled, className: props.className, "aria-label": props["aria-label"] }, props.children ?? null);
export const Input = (props) => h("input", props);
export const BareIconButton = pass("button");
export const Badge = pass("mark");
export const Button = pass("button");
export const Dialog = pass("div");
export const DialogContent = pass("div");
export const DialogHeader = pass("header");
export const DialogTitle = pass("h2");
export const DialogDescription = pass("p");
export const DialogFooter = pass("footer");
export const toast = Object.assign(() => {}, { success: () => {}, error: () => {} });
export const Empty = (props) => h("section", { "data-slot": props["data-slot"] }, props.children);
export const EmptyHeader = pass("div");
export const EmptyMedia = pass("div");
export const EmptyTitle = pass("h2");
export const EmptyDescription = pass("p");
export const EmptyContent = pass("div");
export const Progress = (props) => h("progress", { value: props.value, max: 100, "data-value": props.value });
export const DropdownMenu = pass("div");
export const DropdownMenuTrigger = pass("span");
export const DropdownMenuContent = pass("div");
export const DropdownMenuItem = pass("div");
export const DropdownMenuSeparator = pass("hr");
export const OverflowTooltip = pass("span");
export const Tooltip = ({ children }) => children;
export const TooltipTrigger = ({ children }) => children;
export const TooltipContent = () => null;
export const QuickTooltip = pass("span");
const Icon = (props) => props["data-slot"] ? h("span", { "data-slot": props["data-slot"] }) : null;
export const ActivitySpinnerIcon = Icon;
export const AddIcon = Icon;
export const ArrowLeftIcon = Icon;
export const ArrowRightIcon = Icon;
export const CloseIcon = Icon;
export const CloudLinedIcon = Icon;
export const CollapseLinedIcon = Icon;
export const CopyIcon = Icon;
export const DownloadIcon = Icon;
export const FailedLinedIcon = Icon;
export const SuccessLinedIcon = Icon;
export const IncognitoLinedIcon = Icon;
export const LockFilledIcon = Icon;
export const MaximizeIcon = Icon;
export const MoreHorizontalIcon = Icon;
export const NavAgentsIcon = Icon;
export const OpenLinkLinedIcon = Icon;
export const RefreshIcon = Icon;
export const RestoreIcon = Icon;
export const SignInIcon = Icon;
export const SplitDockLinedIcon = Icon;
export const WarningLinedIcon = Icon;
export const WebIcon = Icon;
export const prefersReducedMotion = () => true;
export const playUiSound = () => {};
export const isImeKeyboardEvent = () => false;
export const preventImeSubmit = () => {};`;
const DI_STUB = `export const createDecorator = (id) => id;
export const useService = (id) => id === "drive-saves" ? globalThis.__panelTestSaves : id === "browser-sign-ins" ? globalThis.__panelTestSignIns : (id === "cloud-browser" ? globalThis.__panelTestCloud : globalThis.__panelTestSidebar);`;
const I18N_STUB = `const t = (key) => key === "workspaces.preview.desktopBrowserHandbackNotRespondingError"
  ? "This page isn’t responding. Reload it before handing control back to the Agent."
  : key;
export { t };
export const formatLocaleNumber = (value) => String(value);
export const formatLocaleDateTime = (value) => String(value);
export function useDokodI18n() { return { t, locale: "en" }; }`;

const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
) as typeof import("esbuild");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@dokod/ui-system/") && specifier !== "@dokod/ui-system/hover-timing") {
      return { url: `data:text/javascript,${encodeURIComponent(UI_STUB)}`, shortCircuit: true };
    }
    if (specifier === "@dokod/infra/di") {
      return { url: `data:text/javascript,${encodeURIComponent(DI_STUB)}`, shortCircuit: true };
    }
    if (specifier === "../../drive/contract") {
      const source = "export const IDriveSaves = 'drive-saves', IDriveItemViewer = 'drive-viewer', parseDriveItemMention = () => null;";
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
    }
    if (specifier === "../../web-preview/presentation/useOpenedTabs") {
      const source = "export const useOpenedTabs = () => ({ tabs: [], rows: new Map(), recent: null, selectNeighbor: () => false, switchToOpenPage: () => false });";
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
    }
    if (specifier === "../../agent/presentation/useWorkingThreads") {
      const source = `export const useWorkingThreads = () => (threadId) => threadId !== "idle-task";`;
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
    }
    if (specifier === "../../workbench-shell/presentation") {
      const source = "export const useWorkbenchShell = () => ({ setRightInspectorOpen() {} }); export const useWorkbenchDetailTrack = () => ({ companionSplitOpen: false });";
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
    }
    if (specifier === "../../../i18n") {
      return { url: `data:text/javascript,${encodeURIComponent(I18N_STUB)}`, shortCircuit: true };
    }
    if (specifier === "../../../shared/QuickTooltip") {
      return { url: `data:text/javascript,${encodeURIComponent(UI_STUB)}`, shortCircuit: true };
    }
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL).href;
      for (const path of [`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
        if (existsSync(fileURLToPath(path))) return { url: path, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:")) return nextLoad(url, context);
    const path = fileURLToPath(url);
    if (path.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    if (!/\.tsx?$/.test(path) || path.includes("/node_modules/")) return nextLoad(url, context);
    const { code } = esbuild.transformSync(readFileSync(path, "utf8"), {
      loader: path.endsWith(".tsx") ? "tsx" : "ts",
      jsx: "automatic",
      format: "esm",
      sourcefile: path,
    });
    return { format: "module", source: code, shortCircuit: true };
  },
});
registerWorkbenchError();

const { act, createElement } = await import("react");
globalThis.__panelTestCreateElement = createElement;
const { createRoot } = await import("react-dom/client");
const { DesktopBrowserPanel } = await import("./DesktopBrowserPanel.tsx");
const { openDesktopBrowserPanel } = await import("../application/openPanel.ts");
const { createDesktopBrowserSidebarContent } = await import("../contract.ts");
const { BrowserHandoffNotice } = await import("./BrowserHandoffNotice.tsx");
const { useHandedOverTabs } = await import("./useHandedOverTabs.ts");
const { DesktopBrowserOrb } = await import("./DesktopBrowserOrb.tsx");

/** The notices of a conversation that shows those of every Thread. */
function Notices({ sentRevision = 0 }: { sentRevision?: number }) {
  const scope = { threadId: "main", isRouter: true, visibleTaskThreadId: "visible-task" };
  return createElement(BrowserHandoffNotice, { tabs: useHandedOverTabs(), scope, sentRevision });
}

const { proxy } = await import("valtio/vanilla");
const signInStore = proxy<{ requests: Record<string, unknown> }>({ requests: {} });
Object.assign(globalThis, { __panelTestSaves: { store: proxy({}) }, __panelTestSignIns: { store: signInStore } });
const cloudStore = proxy<{ running: boolean; tabs: unknown[] }>({ running: false, tabs: [] });
const cloud = {
  store: cloudStore,
  readTabTask: async () => ({}),
  handBack: async (_tabId: string): Promise<string> => "",
  closed: [] as string[],
  closeTab: async (tabId: string): Promise<void> => void cloud.closed.push(tabId),
};
Object.assign(globalThis, { __panelTestCloud: cloud });

interface PanelState {
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly secure: boolean;
}

/**
 * The shell's half of the contract as the panel meets it: no page exists until
 * the panel has reported where it is, so a navigation asked for earlier than
 * that has nowhere to load and answers `false`.
 */
function shellBridge() {
  const listeners = new Set<(state: PanelState) => void>();
  let state: PanelState = { url: "", title: "", canGoBack: false, canGoForward: false, secure: true };
  let placed = false;
  const navigations: string[] = [];
  const boundsCalls: Array<{ x: number; y: number; width: number; height: number }> = [];
  const visibility: boolean[] = [];
  const menus: { commands: { id: string; label: string; enabled?: boolean; separatorBefore?: boolean }[]; anchor: unknown }[] = [];
  let menuChoice: string | null = null;
  let copied = 0;
  let reloaded = 0;
  const imports: Record<string, string>[] = [];
  const bridge = {
    setBounds: (rect: { x: number; y: number; width: number; height: number }) => {
      boundsCalls.push(rect);
      placed = rect.width > 0 && rect.height > 0;
    },
    setVisible: (visible: boolean) => {
      visibility.push(visible);
    },
    showMenu: async (
      commands: { id: string; label: string; enabled?: boolean; separatorBefore?: boolean }[],
      anchor: unknown,
    ) => {
      menus.push({ commands, anchor });
      return menuChoice;
    },
    onOpenRequested: () => () => {},
    state: async () => state,
    navigate: async (input: string) => {
      if (!placed) return false;
      navigations.push(input);
      state = { ...state, url: input };
      // The shell reports what the page shows on its own schedule — after the
      // command's answer, the way a real navigation reports once it starts.
      queueMicrotask(() => {
        for (const listener of listeners) listener(state);
      });
      return true;
    },
    back: async () => {},
    forward: async () => {},
    reload: async () => {
      reloaded += 1;
    },
    openExternal: async () => {},
    copyUrl: async () => {
      copied += 1;
    },
    openImport: async (strings: Record<string, string>) => {
      imports.push(strings);
      return true;
    },
    onState: (listener: (state: PanelState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    bridge,
    navigations,
    boundsCalls,
    visibility,
    menus,
    chooseMenu: (id: string | null) => {
      menuChoice = id;
    },
    copied: () => copied,
    reloaded: () => reloaded,
    imports,
  };
}

async function mount(openUrl: string | undefined, extraBridge: Record<string, unknown> = {}) {
  const shell = shellBridge();
  window.dokodDesktop = { browserPanel: { ...shell.bridge, ...extraBridge } } as never;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      createElement(DesktopBrowserPanel, {
        openUrl,
        visible: true,
        maximized: false,
        toggleMaximized: () => {},
        close: () => {},
      }),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return {
    ...shell,
    address: () =>
      (document.querySelector('[data-slot="desktop-browser-address"]') as HTMLInputElement | null)?.value,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
      delete (window as { dokodDesktop?: unknown }).dokodDesktop;
    },
  };
}

test("loads the requested page once the shell knows where the panel is", async () => {
  const panel = await mount("https://example.com/read");
  try {
    // The shell had no page when the request first arrived; the panel asks again
    // with the rectangle it reports, so the page still opens.
    assert.deepEqual(panel.navigations, ["https://example.com/read"]);
    assert.equal(panel.address(), "https://example.com/read");
  } finally {
    await panel.unmount();
  }
});

test("loads the page of a link clicked again after its tab closed, but not when the panel only moves", async () => {
  const shell = shellBridge();
  const listeners = new Set<(state: unknown) => void>();
  const onState = (listener: (state: never) => void) => {
    listeners.add(listener as never);
    return () => listeners.delete(listener as never);
  };
  window.dokodDesktop = { browserPanel: { ...shell.bridge, onState } } as never;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const rect = window.Element.prototype.getBoundingClientRect;
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  // Numbered like real clicks, so that later tests count on from here.
  const clicks: number[] = [];
  const render = async (click: number, visible = true) => {
    const openRequest = (clicks[click] ??= createDesktopBrowserSidebarContent("https://example.com/read").payload.request!);
    await act(async () => {
      root.render(createElement(DesktopBrowserPanel, {
        openUrl: "https://example.com/read", openRequest, visible, maximized: false, toggleMaximized: () => {}, close: () => {},
      }));
    });
    await settle();
  };
  const shows = async (url: string) => {
    await act(async () => {
      for (const listener of listeners) listener({ url, title: "", canGoBack: false, canGoForward: false, secure: true });
    });
  };
  try {
    await render(1);
    await shows("https://example.com/read");
    assert.equal(shell.navigations.length, 1);
    await render(2);
    assert.equal(shell.navigations.length, 1, "the page is on screen");

    await shows("");
    window.Element.prototype.getBoundingClientRect = function moved() {
      return { x: 100, y: 80, left: 100, top: 80, width: 640, height: 500, right: 740, bottom: 580 } as DOMRect;
    };
    await act(async () => {
      for (const observer of observers) observer.fire();
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    });
    assert.equal(shell.navigations.length, 1, "a closed tab stays closed");

    await render(3);
    assert.equal(shell.navigations.length, 2);
    await shows("");
    await render(3, false);
    await render(4);
    assert.equal(shell.navigations.length, 3, "a collapsed panel asks once as it opens");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
    window.Element.prototype.getBoundingClientRect = rect;
  }
});

test("a panel that leaves or unmounts does not hide the page of the one on screen", async () => {
  const shell = shellBridge();
  window.dokodDesktop = { browserPanel: { ...shell.bridge, setCovered: async () => {} } } as never;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  // Two conversations, each with the panel it keeps, in the order they were opened.
  const render = (...panels: [key: string, visible: boolean][]) => act(async () => {
    root.render(createElement("div", null, ...panels.map(([key, visible]) => createElement(DesktopBrowserPanel, {
      key, visible, maximized: false, toggleMaximized: () => {}, close: () => {},
    }))));
  });
  try {
    await render(["first", true]);
    await render(["first", false], ["second", true]);
    assert.equal(shell.visibility.at(-1), true);
    await render(["first", true], ["second", false]);
    assert.equal(shell.visibility.at(-1), true);
    await render(["first", true]);
    assert.equal(shell.visibility.at(-1), true);
    await render(["first", false]);
    assert.equal(shell.visibility.at(-1), false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
  }
});

test("opens the overflow menu in the shell without hiding the page", async () => {
  const panel = await mount("https://example.com/read");
  try {
    panel.chooseMenu("copy");
    const more = document.querySelector('button[aria-label="common.actions.more"]') as HTMLButtonElement;
    assert.ok(more, "the overflow button is rendered");
    await act(async () => {
      more.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(panel.menus.length, 1);
    const commands = panel.menus[0]!.commands;
    assert.deepEqual(
      commands.map((command) => command.id),
      ["copy", "external", "import"],
    );
    assert.equal(commands[2]!.separatorBefore, true);
    assert.equal(commands[0]!.enabled, true);
    assert.equal(panel.copied(), 1);
    // Hiding the native view is what used to blank the site; the menu never asks for it.
    assert.equal(
      panel.visibility.some((visible) => !visible),
      false,
    );
  } finally {
    await panel.unmount();
  }
});

test("remembers a request while the panel has no rectangle and loads it after", async () => {
  // A collapsed panel reports a zero-size stage, which the shell cannot put a
  // page in; the request must survive until the panel has somewhere to show it.
  window.Element.prototype.getBoundingClientRect = function rect() {
    return { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 } as DOMRect;
  };
  const shell = shellBridge();
  window.dokodDesktop = { browserPanel: shell.bridge } as never;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        createElement(DesktopBrowserPanel, {
          openUrl: "https://example.com/later",
          visible: true,
          maximized: false,
          toggleMaximized: () => {},
          close: () => {},
        }),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(shell.navigations, []);

    window.Element.prototype.getBoundingClientRect = function rect() {
      return {
        x: 100,
        y: 80,
        left: 100,
        top: 80,
        width: 600,
        height: 500,
        right: 700,
        bottom: 580,
      } as DOMRect;
    };
    await act(async () => {
      for (const observer of observers) observer.fire();
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    });
    assert.deepEqual(shell.navigations, ["https://example.com/later"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
    window.Element.prototype.getBoundingClientRect = function rect() {
      return { x: 100, y: 80, left: 100, top: 80, width: 600, height: 500, right: 700, bottom: 580 } as DOMRect;
    };
  }
});

test("gates geometry listeners on visible and coalesces resize bursts in a single rAF with rounded dedup", async () => {
  const shell = shellBridge();
  window.dokodDesktop = { browserPanel: shell.bridge } as never;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    // Collapsed panel attaches zero ResizeObservers and reports no bounds.
    await act(async () => {
      root.render(
        createElement(DesktopBrowserPanel, {
          openUrl: "https://example.com/geometry-perf",
          visible: false,
          maximized: false,
          toggleMaximized: () => {},
          close: () => {},
        }),
      );
    });
    assert.equal(observers.size, 0, "collapsed panel must detach ResizeObserver");
    assert.equal(shell.boundsCalls.length, 0, "collapsed panel must not report bounds");

    // Becoming visible attaches ResizeObserver and reports rounded bounds once.
    window.Element.prototype.getBoundingClientRect = function rect() {
      return { x: 100.2, y: 80.4, left: 100.2, top: 80.4, width: 600.1, height: 500.4, right: 700.3, bottom: 580.8 } as DOMRect;
    };
    await act(async () => {
      root.render(
        createElement(DesktopBrowserPanel, {
          openUrl: "https://example.com/geometry-perf",
          visible: true,
          maximized: false,
          toggleMaximized: () => {},
          close: () => {},
        }),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(
      Array.from(observers, (observer) => observer.target?.getAttribute("data-slot")).sort(),
      ["desktop-browser-stage", "desktop-browser-tabs"],
    );
    assert.deepEqual(shell.boundsCalls, [{ x: 100, y: 80, width: 600, height: 500 }]);
    assert.deepEqual(shell.navigations, ["https://example.com/geometry-perf"]);

    // Sub-pixel jitter + burst of ResizeObserver & window resize events dedups to zero extra setBounds calls.
    window.Element.prototype.getBoundingClientRect = function rect() {
      return { x: 100.4, y: 79.8, left: 100.4, top: 79.8, width: 599.7, height: 500.2, right: 700.1, bottom: 580.0 } as DOMRect;
    };
    await act(async () => {
      for (const observer of observers) observer.fire();
      window.dispatchEvent(new window.Event("resize"));
      for (const observer of observers) observer.fire();
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    });
    assert.equal(shell.boundsCalls.length, 1, "sub-pixel identical rounded bounds must be deduplicated");

    // Real resize burst coalesces ResizeObserver + window resize into a single setBounds call in one rAF.
    window.Element.prototype.getBoundingClientRect = function rect() {
      return { x: 100, y: 80, left: 100, top: 80, width: 720, height: 500, right: 820, bottom: 580 } as DOMRect;
    };
    await act(async () => {
      for (const observer of observers) observer.fire();
      window.dispatchEvent(new window.Event("resize"));
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    });
    assert.equal(shell.boundsCalls.length, 2, "burst should coalesce into a single setBounds call");
    assert.deepEqual(shell.boundsCalls[1], { x: 100, y: 80, width: 720, height: 500 });

    // Re-collapsing detaches ResizeObserver; re-expanding reports bounds once.
    await act(async () => {
      root.render(
        createElement(DesktopBrowserPanel, {
          openUrl: "https://example.com/geometry-perf",
          visible: false,
          maximized: false,
          toggleMaximized: () => {},
          close: () => {},
        }),
      );
    });
    assert.equal(observers.size, 0, "re-collapsing detaches ResizeObserver");
    await act(async () => {
      root.render(
        createElement(DesktopBrowserPanel, {
          openUrl: "https://example.com/geometry-perf",
          visible: true,
          maximized: false,
          toggleMaximized: () => {},
          close: () => {},
        }),
      );
    });
    assert.equal(shell.boundsCalls.length, 3, "reopening reports bounds once");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
    window.Element.prototype.getBoundingClientRect = function rect() {
      return { x: 100, y: 80, left: 100, top: 80, width: 600, height: 500, right: 700, bottom: 580 } as DOMRect;
    };
  }
});

test("shows persistent agent tabs, hides private ones that the client cannot open, and supports switching", async () => {
  const shell = shellBridge();
  type TabsSnap = {
    readonly tabs: readonly {
      readonly tabId: string;
      readonly url: string;
      readonly title: string;
      readonly canGoBack: boolean;
      readonly canGoForward: boolean;
      readonly secure: boolean;
      readonly partition: string;
      readonly isEphemeral: boolean;
      readonly createdBy: "user" | "agent";
      readonly ownerKind: "none" | "agent" | "human";
      readonly ownerLabel?: string;
      readonly active: boolean;
    }[];
    readonly activeTabId: string | null;
    readonly agentRunningCount: number;
  };
  const tabsListeners = new Set<(snap: TabsSnap) => void>();
  const snapshot: TabsSnap = {
    tabs: [
      {
        tabId: "tab-user",
        url: "http://localhost:14523/",
        title: "Local Dev",
        canGoBack: false,
        canGoForward: false,
        secure: false,
        partition: "persist:dokod-browser",
        isEphemeral: false,
        createdBy: "user",
        ownerKind: "none",
        active: false,
      },
      {
        tabId: "tab-agent-persistent",
        url: "https://example.com/",
        title: "Example Domain",
        canGoBack: false,
        canGoForward: false,
        secure: true,
        partition: "persist:dokod-browser",
        isEphemeral: false,
        createdBy: "agent",
        ownerKind: "agent",
        ownerLabel: "Agent (s1)",
        active: true,
      },
      {
        tabId: "tab-agent-ephemeral",
        url: "https://secret.example.org/",
        title: "Ephemeral Hidden",
        canGoBack: false,
        canGoForward: false,
        secure: true,
        partition: "dokod-browser-ephemeral-slot-0",
        isEphemeral: true,
        createdBy: "agent",
        ownerKind: "agent",
        ownerLabel: "Agent (s2)",
        active: false,
      },
    ],
    activeTabId: "tab-agent-persistent",
    agentRunningCount: 2,
  };
  const selected: string[] = [];
  const closed: string[] = [];
  const newTabs: (string | undefined)[] = [];

  window.dokodDesktop = {
    browserPanel: {
      ...shell.bridge,
      tabsState: async () => snapshot,
      onTabsState: (listener: (snap: TabsSnap) => void) => {
        tabsListeners.add(listener);
        return () => tabsListeners.delete(listener);
      },
      selectTab: async (tabId: string) => {
        selected.push(tabId);
        return true;
      },
      closeTab: async (tabId: string) => {
        closed.push(tabId);
        return true;
      },
      newTab: async (url?: string) => {
        newTabs.push(url);
        return "tab-new";
      },
    },
  } as never;

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        createElement(DesktopBrowserPanel, {
          openUrl: undefined,
          visible: true,
          maximized: false,
          toggleMaximized: () => {},
          close: () => {},
        }),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // This client does not say that it opens the private tabs of an Agent.
    const renderedTabs = [...document.querySelectorAll('[data-slot="desktop-browser-tab"]')];
    assert.deepEqual(
      renderedTabs.map((el) => el.getAttribute("data-tab-id")),
      ["tab-user", "tab-agent-persistent"],
    );

    // An address entered while an agent owns the active tab does not interrupt it.
    const address = document.querySelector('[data-slot="desktop-browser-address"]') as HTMLInputElement;
    const shownAddress = address.value;
    await act(async () => {
      address.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(address, "example.com");
      address.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(address.value, "example.com");
    await act(async () => {
      address.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(shell.navigations, []);
    assert.equal(address.value, shownAddress);

    // Clicking a link while an agent owns the active tab opens a new user tab rather than navigating the agent tab.
    await act(async () => {
      root.render(
        createElement(DesktopBrowserPanel, {
          openUrl: "http://localhost:14523/docs",
          visible: true,
          maximized: false,
          toggleMaximized: () => {},
          close: () => {},
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(newTabs, ["http://localhost:14523/docs"]);
    assert.deepEqual(shell.navigations, []);

    // Switching to another tab invokes selectTab.
    const userTabBtn = document.querySelector('[data-tab-id="tab-user"] button[role="tab"]') as HTMLButtonElement;
    await act(async () => {
      userTabBtn.click();
    });
    assert.deepEqual(selected, ["tab-user"]);

    // An Agent page stays open until the user chooses to close it.
    const closeBtn = document.querySelector(
      '[data-tab-id="tab-agent-persistent"] button[aria-label="workspaces.preview.desktopBrowserCloseTabAria"]',
    ) as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });
    assert.deepEqual(closed, []);
    const confirm = [...host.querySelectorAll("button")].find((button) => button.textContent === "workspaces.preview.desktopBrowserAgentClose");
    assert.ok(confirm);
    await act(async () => confirm.click());
    assert.deepEqual(closed, ["tab-agent-persistent"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
  }
});

test("opens a link in a tab of its own, and selects the tab that shows the page already", async () => {
  const tab = (tabId: string, url: string) => ({
    tabId, url, title: tabId, canGoBack: false, canGoForward: false, secure: true,
    partition: "persist:dokod-browser", isEphemeral: false, createdBy: "user", ownerKind: "none", active: false,
  });
  const open = async (url: string, tabs: ReturnType<typeof tab>[]) => {
    const selected: string[] = [];
    const newTabs: (string | undefined)[] = [];
    const panel = await mount(url, {
      tabsState: async () => ({ tabs, activeTabId: tabs[0]?.tabId ?? null, agentRunningCount: 0 }),
      onTabsState: () => () => {},
      selectTab: async (tabId: string) => Boolean(selected.push(tabId)),
      newTab: async (page?: string) => {
        newTabs.push(page);
        return "tab-new";
      },
    });
    await panel.unmount();
    return { selected, newTabs, navigations: panel.navigations };
  };
  const tabs = [tab("a", "https://a.example/"), tab("b", "https://b.example/")];
  assert.deepEqual(await open("https://b.example/", tabs), { selected: ["b"], newTabs: [], navigations: [] });
  assert.deepEqual(await open("https://c.example/", tabs), { selected: [], newTabs: ["https://c.example/"], navigations: [] });
  // An empty tab takes the page.
  assert.deepEqual(await open("https://c.example/", [tab("a", "about:blank")]), { selected: [], newTabs: [], navigations: ["https://c.example/"] });
});

test("keeps every link of quick clicks, and one tab for a page that still loads", async () => {
  const shell = shellBridge();
  // Like the client: a tab tells no address while its page loads.
  const tabs = [{
    tabId: "quick-a", url: "https://a.example/", title: "", canGoBack: false, canGoForward: false, secure: true,
    partition: "persist:dokod-browser", isEphemeral: false, createdBy: "user", ownerKind: "none", active: true,
  }];
  let activeTabId = "quick-a";
  const opened: (string | undefined)[] = [];
  window.dokodDesktop = {
    browserPanel: {
      ...shell.bridge,
      tabsState: async () => {
        const snapshot = { tabs: [...tabs], activeTabId, agentRunningCount: 0 };
        await new Promise((resolve) => setTimeout(resolve, 5));
        return snapshot;
      },
      onTabsState: () => () => {},
      selectTab: async (tabId: string) => {
        activeTabId = tabId;
        return true;
      },
      newTab: async (url?: string) => {
        opened.push(url);
        activeTabId = `quick-${opened.length}`;
        tabs.push({ ...tabs[0], tabId: activeTabId, url: "" });
        return activeTabId;
      },
    },
  } as never;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    for (const openUrl of ["https://c.example/", "https://d.example/", "https://a.example/", "https://c.example/"]) {
      await act(async () => {
        root.render(
          createElement(DesktopBrowserPanel, {
            openUrl, visible: true, maximized: false, toggleMaximized: () => {}, close: () => {},
          }),
        );
      });
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    assert.deepEqual(opened, ["https://c.example/", "https://d.example/"]);
    assert.equal(activeTabId, "quick-1");
    assert.deepEqual(shell.navigations, []);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
  }
});

test("opens every link that was clicked before the panel was there", async () => {
  const tabs = [browserTab({ url: "https://a.example/", title: "A" })];
  const opened: (string | undefined)[] = [];
  const extra = {
    tabsState: async () => ({ tabs, activeTabId: tabs[0]!.tabId, agentRunningCount: 0 }),
    onTabsState: () => () => {},
    newTab: async (url?: string) => `early-${opened.push(url)}`,
  };
  window.dokodDesktop = { browserPanel: { ...shellBridge().bridge, ...extra } } as never;
  let payload: { url?: string; request?: number } = {};
  const sidebar = {
    open: (_scopeKey: string, content: { payload: typeof payload }) => {
      payload = content.payload;
      return true;
    },
  } as never;
  assert.equal(openDesktopBrowserPanel(sidebar, "thread:1", "https://c.example/"), true);
  assert.equal(openDesktopBrowserPanel(sidebar, "thread:1", "https://d.example/"), true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        createElement(DesktopBrowserPanel, {
          openUrl: payload.url, openRequest: payload.request,
          visible: true, maximized: false, toggleMaximized: () => {}, close: () => {},
        }),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(opened, ["https://c.example/", "https://d.example/"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
  }
});

function handedOverTabs() {
  const tab = {
    canGoBack: false,
    canGoForward: false,
    secure: true,
    createdBy: "agent" as const,
    ownerKind: "human" as const,
    active: false,
  };
  const page = { ...tab, tabId: "page", url: "https://github.com/login", title: "Sign in", isEphemeral: false, partition: "main", handoffReason: "Sign in to GitHub" };
  const secret = { ...page, tabId: "secret", isEphemeral: true, partition: "slot-0" };
  const taken = { ...tab, tabId: "taken", url: "https://example.com/", title: "Taken", isEphemeral: false, partition: "main" };
  return { tabs: [page, secret, taken], activeTabId: "secret", agentRunningCount: 0 };
}

test("asks for help in the conversation until the tab stops waiting, and opens the panel on it", async () => {
  type Snapshot = ReturnType<typeof handedOverTabs>;
  let emitTabs: (snapshot: Snapshot) => void = () => {};
  let emitHandedBack: (event: { tabId: string; threadId?: string; notifyStatus?: string; tabClosed?: boolean }) => void = () => {};
  const calls: string[] = [];
  Object.assign(globalThis, {
    __panelTestSidebar: {
      store: { scopeKey: "thread:1" },
      open: (scopeKey: string, content: { kind: string }) => calls.push(`open ${scopeKey} ${content.kind}`),
    },
  });
  window.dokodDesktop = {
    browserPanel: {
      setBounds: () => {},
      tabsState: async () => handedOverTabs(),
      onTabsState: (listener: typeof emitTabs) => {
        emitTabs = listener;
        return () => {};
      },
      onControlHandedBack: (listener: typeof emitHandedBack) => {
        emitHandedBack = listener;
        return () => {};
      },
      selectTab: async (tabId: string) => {
        calls.push(`select ${tabId}`);
        return true;
      },
    },
  } as never;
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (sentRevision: number) =>
    act(async () => root.render(createElement(Notices, { sentRevision })));
  const notices = () => [...host.querySelectorAll('[data-slot="browser-handoff-notice"]')];
  try {
    await render(0);
    assert.equal(notices().length, 2);
    assert.match(notices()[0]!.textContent!, /Sign in to GitHub.*github\.com/);
    assert.doesNotMatch(notices()[0]!.textContent!, /privateTab/);
    assert.match(notices()[1]!.textContent!, /privateTab/);
    await act(async () => notices()[1]!.querySelector("button")!.click());
    assert.deepEqual(calls, ["select secret", "open thread:1 desktop-browser"]);

    await act(async () => emitTabs({ ...handedOverTabs(), tabs: [] }));
    assert.equal(host.textContent, "");

    await act(async () => emitHandedBack({ tabId: "secret", threadId: "task", notifyStatus: "continued" }));
    assert.equal(host.textContent, "");
    // The task on screen says so itself.
    await act(async () => emitHandedBack({ tabId: "secret", threadId: "visible-task", notifyStatus: "unavailable" }));
    assert.equal(host.textContent, "");
    await act(async () => emitHandedBack({ tabId: "secret", threadId: "task", notifyStatus: "unavailable" }));
    assert.equal(host.textContent, "agent.composer.browserHandoff.agentNotNotified");
    await render(1);
    assert.equal(host.textContent, "");

    await act(async () => emitHandedBack({ tabId: "secret", threadId: "task", notifyStatus: "not_continuable", tabClosed: false }));
    assert.equal(host.textContent, "");
    await act(async () => emitHandedBack({ tabId: "secret", threadId: "task", notifyStatus: "not_continuable", tabClosed: true }));
    assert.equal(host.textContent, "agent.composer.browserHandoff.privateTabClosed");
  } finally {
    await act(async () => root.unmount());
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
  }
});

test("shows the tabs of the cloud Browser next to its own, and asks for help in them too", async () => {
  const opened: { kind: string; payload: unknown }[] = [];
  Object.assign(globalThis, {
    __panelTestSidebar: {
      store: { scopeKey: "thread:1" },
      open: (_: string, content: (typeof opened)[number]) => opened.push(content),
    },
  });
  const cloudTab = (tabId: string, more: Record<string, unknown> = {}) => ({
    ...handedOverTabs().tabs[0]!,
    tabId,
    cloudContextId: "context-1",
    title: tabId,
    ownerKind: "agent",
    handoffReason: undefined,
    ...more,
  });
  cloudStore.tabs = [
    cloudTab("cloud"),
    cloudTab("private", { isEphemeral: true }),
    cloudTab("free", { isEphemeral: true, ownerKind: "none" }),
  ];
  const panel = await mount(undefined, { tabsState: async () => handedOverTabs(), closeTab: async () => true });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    const strip = [...document.querySelectorAll<HTMLElement>('[data-slot="desktop-browser-tab"]')];
    assert.deepEqual(strip.map((tab) => tab.dataset.tabId).filter((id) => ["cloud", "private", "free"].includes(id!)), ["cloud", "private"]);
    const tab = strip.find((entry) => entry.dataset.cloud)!;
    // It closes without being opened first.
    await act(async () => tab.querySelector<HTMLElement>('[aria-label="workspaces.preview.desktopBrowserCloseTabAria"]')!.click());
    assert.deepEqual([cloud.closed, opened], [[], []]);
    const confirm = [...document.querySelectorAll("button")].find((button) => button.textContent === "workspaces.preview.desktopBrowserAgentClose");
    assert.ok(confirm);
    await act(async () => confirm.click());
    assert.deepEqual([cloud.closed, opened], [["cloud"], []]);
    await act(async () => tab.querySelector<HTMLElement>('[role="tab"]')!.click());
    const content = { kind: "cloud-browser-tab", key: "cloud", payload: { tabId: "cloud", contextId: "context-1" }, tabbed: true };
    assert.deepEqual(opened, [content]);

    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
    cloudStore.tabs = [cloudTab("cloud", { ownerKind: "human", handoffReason: "Enter the code", threadId: "task" })];
    await act(async () => root.render(createElement(Notices)));
    assert.match(host.textContent!, /Enter the code/);
    await act(async () => host.querySelector("button")!.click());
    assert.deepEqual(opened[1], content);
  } finally {
    cloudStore.tabs = [];
    await act(async () => root.unmount());
    await panel.unmount();
  }
});

test("a tab says only whether an Agent works in it or it waits for the user", async () => {
  Object.assign(globalThis, { __panelTestSidebar: { store: { scopeKey: "thread:1" }, open: () => {} } });
  const tab = (tabId: string, more: Record<string, unknown> = {}) => ({
    ...handedOverTabs().tabs[0]!, tabId, cloudContextId: "context-1", isEphemeral: true, title: `Site – ${tabId}`,
    ownerKind: "agent", createdBy: "agent", handoffReason: undefined, pageCrashed: undefined, threadId: "task", ...more,
  });
  cloudStore.tabs = [
    tab("working"),
    tab("idle", { threadId: "idle-task" }),
    tab("sign-in"),
    tab("handed-over", { ownerKind: "human", handoffReason: "Enter the code" }),
    tab("signing-in", { ownerKind: "human" }),
    tab("taken-over", { ownerKind: "human" }),
  ];
  signInStore.requests = {
    request: { id: "request", tabId: "sign-in", local: false, state: "pending" },
    other: { id: "other", tabId: "signing-in", local: false, state: "pending" },
    elsewhere: { id: "elsewhere", tabId: "taken-over", local: true, state: "pending" },
  };
  const panel = await mount(undefined, { tabsState: async () => ({ tabs: [], activeTabId: null, agentRunningCount: 0 }) });
  try {
    const marks = [...document.querySelectorAll<HTMLElement>('[data-slot="desktop-browser-tab"]')].map((entry) => [
      entry.dataset.tabId,
      entry.querySelector('[data-slot="desktop-browser-tab-working"]') ? "working"
        : entry.querySelector('[data-slot="desktop-browser-tab-waiting"]') ? "waiting" : "",
      entry.querySelector('[role="tab"]')!.lastElementChild!.textContent,
    ]);
    assert.deepEqual(marks, [
      ["working", "working", "working"],
      ["idle", "", "idle"],
      ["sign-in", "waiting", "sign-in"],
      ["handed-over", "waiting", "handed-over"],
      ["signing-in", "waiting", "signing-in"],
      ["taken-over", "", "taken-over"],
    ]);
  } finally {
    cloudStore.tabs = [];
    signInStore.requests = {};
    await panel.unmount();
  }
});

test("the orb names a crash in the user's language and repeats what an Agent asks for", async () => {
  Object.assign(globalThis, { __panelTestSidebar: { store: { scopeKey: "thread:1" }, open: () => {} } });
  const waiting = { ...handedOverTabs().tabs[0]!, cloudContextId: "context-1" };
  cloudStore.tabs = [
    { ...waiting, tabId: "crashed", pageCrashed: true, handoffReason: "A sentence of the desktop app" },
    { ...waiting, tabId: "asked", handoffReason: "Enter the code" },
  ];
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(DesktopBrowserOrb)));
    await act(async () => host.querySelector("button")!.focus());
    const entry = (id: string) => document.querySelector(`[data-slot="desktop-browser-orb-item"][data-tab-id="${id}"]`)!.textContent!;
    assert.match(entry("crashed"), /agent\.composer\.browserHandoff\.pageCrashed/);
    assert.doesNotMatch(entry("crashed"), /A sentence of the desktop app/);
    assert.match(entry("asked"), /Enter the code/);
  } finally {
    cloudStore.tabs = [];
    await act(async () => root.unmount());
    host.remove();
  }
});

test("hands a tab back from the conversation", async () => {
  const handBack = (host: HTMLElement) =>
    act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "workspaces.preview.desktopBrowserHandbackAction")!
        .click(),
    );
  const notices = (host: HTMLElement) => host.querySelectorAll('[data-slot="browser-handoff-notice"]').length;
  const host = document.createElement("div");
  const root = createRoot(host);
  const help = { ...handedOverTabs().tabs[0]!, tabId: "cloud", cloudContextId: "context-1" };
  const answers: (string | Error)[] = [new Error("offline"), "page_not_responding", "not_notified"];
  const asked: string[] = [];
  cloud.handBack = async (tabId) => {
    asked.push(tabId);
    const answer = answers.shift()!;
    if (answer instanceof Error) throw answer;
    if (answer !== "page_not_responding") cloudStore.tabs = [];
    return answer;
  };
  cloudStore.tabs = [help];
  try {
    await act(async () => root.render(createElement(Notices)));
    await handBack(host);
    assert.match(host.textContent!, /cloudBrowser\.actionFailed/);
    await handBack(host);
    assert.match(host.querySelector('[role="alert"]')?.textContent ?? "", /Reload it before handing control back/);
    assert.equal(notices(host), 1);
    await handBack(host);
    assert.equal(host.textContent, "agent.composer.browserHandoff.agentNotNotified");
    assert.deepEqual(asked, ["cloud", "cloud", "cloud"]);

    const local: string[] = [];
    window.dokodDesktop = {
      browserPanel: {
        setBounds: () => {},
        tabsState: async () => ({ ...handedOverTabs(), tabs: [handedOverTabs().tabs[0]!] }),
        handback: async (tabId: string) => {
          local.push(tabId);
          return { ok: false, reason: "page_not_responding" };
        },
      },
    } as never;
    await act(async () => root.render(createElement(Notices, { key: "local" })));
    await handBack(host);
    assert.deepEqual(local, ["page"]);
    assert.match(host.querySelector('[role="alert"]')?.textContent ?? "", /Reload it before handing control back/);
  } finally {
    cloudStore.tabs = [];
    await act(async () => root.unmount());
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
  }
});

async function settle(ms = 60): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function withDialogBackdrop(during: () => Promise<void> | void, openFor?: number): Promise<void> {
  const backdrop = document.createElement("div");
  backdrop.dataset.slot = "dialog-overlay";
  // `act` holds renders back until it returns, so the change gets its own turn.
  try {
    document.body.appendChild(backdrop);
    await settle(0);
    await settle(openFor);
    await during();
  } finally {
    backdrop.remove();
    await settle(0);
    await settle(20);
  }
}

const pictureOnStage = () => document.querySelector('[data-slot="desktop-browser-snapshot"]');

/** A client that can step aside; `picture` is what its page looks like. */
function coveringShell(picture: () => Promise<Uint8Array | null>) {
  const covered: boolean[] = [];
  const pictureWhenCovered: boolean[] = [];
  const revoked: string[] = [];
  let urls = 0;
  Object.assign(URL, {
    createObjectURL: () => `blob:snapshot-${(urls += 1)}`,
    revokeObjectURL: (url: string) => revoked.push(url),
  });
  Object.assign(globalThis, {
    Image: class {
      src = "";
      async decode(): Promise<void> {}
    },
  });
  return {
    covered,
    pictureWhenCovered,
    revoked,
    created: () => urls,
    bridge: {
      setCovered: async (value: boolean) => {
        covered.push(value);
        if (value) pictureWhenCovered.push(pictureOnStage() !== null);
      },
      snapshot: picture,
    },
  };
}

test("leaves a picture of the page behind before it steps aside for a dialog", async () => {
  const shell = coveringShell(async () => new Uint8Array([1]));
  const panel = await mount("https://example.com/read", shell.bridge);
  try {
    await withDialogBackdrop(() => {
      assert.equal(shell.covered.at(-1), true);
      assert.deepEqual(shell.pictureWhenCovered, [true], "the picture is up before the page leaves");
    });
    assert.equal(shell.covered.at(-1), false);
    assert.ok(pictureOnStage(), "the picture stays until the page has painted again");
    await settle(250);
    assert.equal(pictureOnStage(), null);
    assert.equal(shell.revoked.length, shell.created());
    // The panel never counted as collapsed, so the page keeps its place.
    assert.deepEqual(panel.visibility, [true]);
  } finally {
    await panel.unmount();
  }
});

test("steps aside without a picture when there is none, it fails, or it takes too long", async () => {
  for (const picture of [
    async () => null,
    async () => Promise.reject(new Error("UnknownVizError")),
    () => new Promise<null>(() => {}),
  ]) {
    const shell = coveringShell(picture);
    const panel = await mount("https://example.com/read", shell.bridge);
    try {
      await withDialogBackdrop(() => {
        assert.equal(shell.covered.at(-1), true);
        assert.equal(pictureOnStage(), null);
      }, 250);
    } finally {
      await panel.unmount();
    }
  }
});

test("does not cover the page when the dialog closes before the picture is ready", async () => {
  let deliver: (bytes: Uint8Array) => void = () => {};
  const shell = coveringShell(() => new Promise((resolve) => (deliver = resolve)));
  const panel = await mount("https://example.com/read", shell.bridge);
  try {
    await withDialogBackdrop(() => assert.equal(shell.covered.includes(true), false));
    deliver(new Uint8Array([1]));
    await settle();
    assert.equal(shell.covered.includes(true), false);
    assert.equal(pictureOnStage(), null);
    assert.equal(shell.revoked.length, shell.created());
  } finally {
    await panel.unmount();
  }
});

test("hides the page under a dialog on a client that cannot move it aside", async () => {
  const panel = await mount("https://example.com/read");
  try {
    await withDialogBackdrop(() => assert.equal(panel.visibility.at(-1), false));
    assert.equal(panel.visibility.at(-1), true);
  } finally {
    await panel.unmount();
  }
});

const browserTab = (more: Record<string, unknown> = {}) => ({
  tabId: "tab-1",
  url: "",
  title: "",
  canGoBack: false,
  canGoForward: false,
  secure: true,
  partition: "persist:dokod-browser",
  isEphemeral: false,
  createdBy: "user",
  ownerKind: "none",
  active: true,
  ...more,
});
const file = {
  id: "download-1",
  tabId: "tab-1",
  url: "https://dokod.ai/download/mac",
  filename: "dokod.dmg",
  state: "saving",
  receivedBytes: 1024 ** 2,
  totalBytes: 4 * 1024 ** 2,
  secondsLeft: 8,
};

/** A panel with one tab, whose downloads the test changes. */
async function mountWithDownloads(tab: Record<string, unknown>, downloads: Record<string, unknown>[]) {
  const actions: string[][] = [];
  let report: (downloads: unknown) => void = () => {};
  const panel = await mount(undefined, {
    tabsState: async () => ({ tabs: [tab], activeTabId: "tab-1", agentRunningCount: 0 }),
    onTabsState: () => () => {},
    downloads: async () => downloads,
    onDownloads: (listener: typeof report) => {
      report = listener;
      return () => {};
    },
    downloadAction: async (...action: string[]) => {
      actions.push(action);
      return true;
    },
  });
  const shown = () => [...document.querySelectorAll('[data-slot="desktop-browser-download"]')];
  const press = (label: string) =>
    act(async () =>
      shown().flatMap((part) => [...part.querySelectorAll("button")]).find((button) => (button.getAttribute("aria-label") ?? button.textContent) === label)!.click(),
    );
  return { ...panel, actions, shown, press, report: (next: Record<string, unknown>[]) => act(async () => report(next)) };
}

test("the line of a saved file leaves after 10 seconds without the pointer on any line, a failed one stays", async (t) => {
  const page = browserTab({ url: "https://dokod.ai/", title: "dokod" });
  const failed = { ...file, id: "download-2", state: "failed" };
  const panel = await mountWithDownloads(page, [file, failed]);
  try {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const tick = (ms: number) => act(async () => t.mock.timers.tick(ms));
    const point = (type: string) =>
      act(async () => panel.shown()[1]!.dispatchEvent(new window.MouseEvent(type, { bubbles: true, relatedTarget: document.body })));
    await tick(20_000);
    await panel.report([{ ...file, state: "saved" }, failed]);
    await tick(9_000);
    await point("pointerover");
    await tick(20_000);
    await point("pointerout");
    await tick(9_000);
    assert.deepEqual(panel.actions, []);
    await tick(1_000);
    assert.deepEqual(panel.actions, [["download-1", "dismiss"]]);
  } finally {
    t.mock.timers.reset();
    await panel.unmount();
  }
});

test("a panel that is mounted again does not ask for its last link again, and a new click does", async () => {
  const shell = shellBridge();
  // The link gives a file, so the shell never reports a page.
  window.dokodDesktop = { browserPanel: { ...shell.bridge, onState: () => () => {}, state: async () => ({ url: "", title: "", canGoBack: false, canGoForward: false, secure: true }) } } as never;
  const open = async (openRequest: number) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(DesktopBrowserPanel, {
        openUrl: file.url, openRequest, visible: true, maximized: false, toggleMaximized: () => {}, close: () => {},
      }));
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await act(async () => root.unmount());
    host.remove();
  };
  try {
    await open(1001);
    await open(1001);
    assert.equal(shell.navigations.length, 1);
    await open(1002);
    assert.equal(shell.navigations.length, 2);
  } finally {
    delete (window as { dokodDesktop?: unknown }).dokodDesktop;
  }
});

test("shows forward button, loading bar/spinner with stop action, supports middle-click close, keyboard tab navigation, and address focus", async () => {
  const shell = shellBridge();
  let focusAddressListener: (() => void) | null = null;
  let stopped = 0;
  let forwarded = 0;
  const closed: string[] = [];
  const selected: string[] = [];
  const snapshot = {
    tabs: [
      {
        tabId: "tab-1",
        url: "https://one.example/",
        title: "One",
        canGoBack: true,
        canGoForward: true,
        secure: true,
        loading: true,
        partition: "persist:dokod-browser",
        isEphemeral: false,
        createdBy: "user" as const,
        ownerKind: "none" as const,
        active: true,
      },
      {
        tabId: "tab-2",
        url: "https://two.example/",
        title: "Two",
        canGoBack: false,
        canGoForward: false,
        secure: true,
        loading: false,
        partition: "persist:dokod-browser",
        isEphemeral: false,
        createdBy: "user" as const,
        ownerKind: "none" as const,
        active: false,
      },
    ],
    activeTabId: "tab-1",
    agentRunningCount: 0,
  };
  const panel = await mount(undefined, {
    tabsState: async () => snapshot,
    onTabsState: () => () => {},
    forward: async () => {
      forwarded += 1;
    },
    stop: async () => {
      stopped += 1;
    },
    selectTab: async (tabId: string) => {
      selected.push(tabId);
      return true;
    },
    closeTab: async (tabId: string) => {
      closed.push(tabId);
      return true;
    },
    newTab: async () => "tab-3",
    onFocusAddress: (listener: () => void) => {
      focusAddressListener = listener;
      return () => {
        focusAddressListener = null;
      };
    },
  });
  try {
    // Loading state shows both the tab spinner, toolbar loading bar, and stop button.
    assert.ok(document.querySelector('[data-slot="desktop-browser-tab-loading"]'));
    assert.ok(document.querySelector('[data-slot="desktop-browser-loading-bar"]'));
    const stopBtn = document.querySelector('button[aria-label="workspaces.preview.desktopBrowserStopLoading"]') as HTMLButtonElement;
    assert.ok(stopBtn);
    await act(async () => stopBtn.click());
    assert.equal(stopped, 1);

    // Forward button is shown when canGoForward is true.
    const forwardBtn = document.querySelector('button[aria-label="workspaces.preview.desktopBrowserPageForward"]') as HTMLButtonElement;
    assert.ok(forwardBtn);
    await act(async () => forwardBtn.click());
    assert.equal(forwarded, 1);

    // Shell focus-address event focuses the address input.
    const address = document.querySelector('[data-slot="desktop-browser-address"]') as HTMLInputElement;
    assert.notEqual(document.activeElement, address);
    await act(async () => focusAddressListener?.());
    assert.equal(document.activeElement, address);

    // ArrowRight on the first tab moves selection to the second tab (optimistically highlighted).
    const firstTabBtn = document.querySelector('[data-tab-id="tab-1"] button[role="tab"]') as HTMLButtonElement;
    await act(async () => {
      firstTabBtn.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    assert.deepEqual(selected, ["tab-2"]);
    assert.equal(
      document.querySelector('[data-tab-id="tab-2"] button[role="tab"]')?.getAttribute("aria-selected"),
      "true",
    );

    // Middle-click closes the tab.
    const secondTabEl = document.querySelector('[data-tab-id="tab-2"]') as HTMLElement;
    await act(async () => {
      secondTabEl.dispatchEvent(new window.MouseEvent("auxclick", { button: 1, bubbles: true }));
    });
    assert.deepEqual(closed, ["tab-2"]);

    // Shortcuts must NOT hijack focus sitting outside the browser panel (e.g., chat composer).
    const outside = document.createElement("textarea");
    document.body.appendChild(outside);
    outside.focus();
    await act(async () => {
      outside.dispatchEvent(new window.KeyboardEvent("keydown", { code: "KeyL", key: "l", metaKey: true, ctrlKey: true, bubbles: true }));
      outside.dispatchEvent(new window.KeyboardEvent("keydown", { code: "KeyW", key: "w", metaKey: true, ctrlKey: true, bubbles: true }));
    });
    assert.equal(document.activeElement, outside);
    assert.deepEqual(closed, ["tab-2"]);
    outside.remove();

    // Shortcuts DO fire when focus is inside the browser panel chrome.
    firstTabBtn.focus();
    await act(async () => {
      firstTabBtn.dispatchEvent(new window.KeyboardEvent("keydown", { code: "Tab", key: "Tab", ctrlKey: true, bubbles: true }));
    });
    assert.deepEqual(selected, ["tab-2", "tab-1"]);
  } finally {
    await panel.unmount();
  }
});
