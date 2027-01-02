import { registerWorkbenchError } from "../../../../scripts/resolveWorkbenchError.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { RemoteTabOptions, RemoteTabState } from "@dokod/remote-tab";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event"] as const)
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** Plain elements in place of the ui-system: the panel's own behavior is what is tested here. */
const UI_STUB = `const h = globalThis.__cloudPanelTest.createElement;
const pass = (tag) => ({ children, "aria-label": label, "data-slot": slot, onClick, disabled }) => h(tag, { "aria-label": label, "data-slot": slot, onClick, disabled }, children);
export const toast = Object.assign(() => {}, { success() {}, error: (text) => globalThis.__cloudPanelTest.toasts.push(text) });
export const DropdownMenuSeparator = pass("hr");
export const Input = (props) => h("input", props);
export const BareIconButton = pass("button");
export const Button = pass("button");
export const Dialog = ({ children, onOpenChange }) => h("div", {}, children, h("button", { onClick: () => onOpenChange(false) }, "dismiss"));
export const DialogContent = pass("div");
export const DialogHeader = pass("header");
export const DialogTitle = pass("h2");
export const DialogDescription = pass("p");
export const DialogFooter = pass("footer");
export const Badge = pass("mark");
export const DropdownMenu = pass("div");
export const DropdownMenuTrigger = pass("div");
export const DropdownMenuContent = pass("div");
export const DropdownMenuItem = ({ children, onSelect, disabled }) => h("button", { "data-slot": "menu-item", onClick: onSelect, disabled }, children);
export const QuickTooltip = pass("span");
export const OverflowTooltip = pass("span");
export const Tooltip = ({ children }) => children;
export const TooltipTrigger = ({ children }) => children;
export const TooltipContent = () => null;
const Icon = () => null;
export { Icon as ActivitySpinnerIcon, Icon as AddIcon, Icon as ArrowLeftIcon, Icon as ArrowRightIcon, Icon as ChevronDownIcon, Icon as ChevronUpIcon, Icon as CloseIcon, Icon as CloudLinedIcon, Icon as CollapseLinedIcon, Icon as CopyIcon, Icon as DownloadIcon, Icon as FailedLinedIcon, Icon as IncognitoLinedIcon, Icon as InfoLinedIcon, Icon as LockFilledIcon, Icon as MaximizeIcon, Icon as MoreHorizontalIcon, Icon as NavAgentsIcon, Icon as OpenLinkLinedIcon, Icon as RefreshIcon, Icon as RestoreIcon, Icon as SignInIcon, Icon as SplitDockLinedIcon, Icon as SuccessLinedIcon, Icon as WarningLinedIcon, Icon as WebIcon };
export const prefersReducedMotion = () => true;
export const isImeKeyboardEvent = () => false;
export const preventImeSubmit = () => {};
export const useCopyFeedback = () => ({ copy: (text) => globalThis.__cloudPanelTest.copied.push(text) });`;
const STUBS: Record<string, string> = {
  "../../drive/presentation": `export const DriveSaveAction = ({ input }) => globalThis.__cloudPanelTest.createElement("button", { "data-save-key": input.key });`,
  "@dokod/infra/di": `export const createDecorator = (id) => id;
export const useService = (id) => globalThis.__cloudPanelTest.services[id];`,
  "../../../i18n": `const t = (key) => key.split(".").at(-1); export { t }; export const useDokodI18n = () => ({ t, locale: "en" });`,
  "../../../shared/errors": `export const errorMessage = (error) => error.message;`,
  "../../../shared/QuickTooltip": UI_STUB,
  "../../../shared/useCopyFeedback": UI_STUB,
  "../../../shared/useDocumentDarkTheme": `export const useDocumentDarkTheme = () => false;`,
  "../../agent/presentation/useWorkingThreads": `export const useWorkingThreads = () => () => true;`,
  "../../web-preview/presentation/useOpenedTabs": `export const useOpenedTabs = () => ({ tabs: [], row: null });`,
  "../../../shared/chat/agentArtwork": `export const normalizeAgentKey = (k) => k.trim().toLowerCase().replace(/[_\\s]+/g, "-");
export const resolveAgentArtwork = (k) => ({ url: "/artwork/" + normalizeAgentKey(k) + ".svg", displayName: k });`,
  "@dokod/remote-tab": `export const RemoteTab = globalThis.__cloudPanelTest.RemoteTab;`,
};
const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))("esbuild") as typeof import("esbuild");
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier] ?? (specifier.startsWith("@dokod/ui-system/") ? UI_STUB : undefined);
    if (stub) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    if (specifier.endsWith(".css")) return { url: "data:text/javascript,", shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL).href;
      for (const path of [`${base}.tsx`, `${base}.ts`]) if (existsSync(fileURLToPath(path))) return { url: path, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:") || !/\.tsx?$/.test(url) || url.includes("/node_modules/")) return nextLoad(url, context);
    const { code } = esbuild.transformSync(readFileSync(fileURLToPath(url), "utf8"), {
      loader: url.endsWith(".tsx") ? "tsx" : "ts",
      jsx: "automatic",
      format: "esm",
    });
    return { format: "module", source: code, shortCircuit: true };
  },
});
registerWorkbenchError();

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { proxy } = await import("valtio/vanilla");
const { BrowserViewError } = await import("@dokod/sdk/browser-live");

const nothing: RemoteTabState = {
  connection: "connecting",
  control: undefined,
  canControl: false,
  usable: false,
  taking: false,
  tabs: [],
  shown: "",
  switching: false,
  crashed: false,
  playing: false,
  stills: false,
  interactive: false,
  width: 0,
  height: 0,
};

/** Stands in for the picture and its connection, and writes down what the panel asks of it. */
class FakeRemoteTab {
  static views: FakeRemoteTab[] = [];
  readonly options: RemoteTabOptions;
  readonly calls: unknown[] = [];
  agentBadge: { readonly iconUrl: string } | null = null;
  state = nothing;
  refusal: Error | undefined;
  constructor(_: HTMLElement, options: RemoteTabOptions) {
    this.options = options;
    FakeRemoteTab.views.push(this);
  }
  report(patch: Partial<RemoteTabState>): Promise<void> {
    this.state = { ...this.state, ...patch };
    return act(async () => this.options.onChange(this.state));
  }
  async connect(resume = false): Promise<void> {
    this.calls.push(["connect", resume]);
  }
  act(command: unknown): void {
    this.calls.push(command);
  }
  async send(command: unknown): Promise<void> {
    this.calls.push(command);
    if (this.refusal) throw this.refusal;
  }
  async takeOver(): Promise<void> {
    this.calls.push("takeOver");
  }
  async show(id: string): Promise<void> {
    this.calls.push(["show", id]);
  }
  captureFrame(): string | null {
    this.calls.push("captureFrame");
    return "data:image/jpeg;base64,frozen";
  }
  setPoster(url: string | null): void {
    this.calls.push(["setPoster", Boolean(url)]);
  }
  setAgentBadge(badge: { readonly iconUrl: string } | null): void {
    this.agentBadge = badge;
  }
  toggleInfo(): void {
    this.calls.push("toggleInfo");
  }
  setMessages(): void {}
  focus(): void {}
  suspend(): void {
    this.calls.push("suspend");
  }
  dispose(): void {
    this.calls.push("dispose");
  }
}

const sidebarCalls: unknown[] = [];
const copied: string[] = [];
const toasts: string[] = [];
const closedTabs: string[] = [];
const closeIntents: unknown[] = [];
let closeFailure: Error | undefined;
const sidebarStore = { scopeKey: "thread:1", open: true };
const cloudStore = proxy<{ running: boolean; tabs: unknown[]; wantedTab?: string }>({ running: true, tabs: [] });
let refreshes = 0;
Object.assign(globalThis, {
  __cloudPanelTest: {
    createElement,
    copied,
    toasts,
    RemoteTab: FakeRemoteTab,
    services: {
      "cloud-browser": {
        store: cloudStore,
        readTabTask: async () => ({ taskThreadId: "parent", runId: "run", guidanceId: "first" }),
        stopTabTask: async (_tab: unknown, task: { taskThreadId: string }) => {
          sidebarCalls.push(["stop", task.taskThreadId]);
          return "stopped";
        },
        refresh: () => (refreshes += 1),
        closeTab: async (tabId: string, intent: unknown) => {
          closeIntents.push(intent);
          closedTabs.push(tabId);
          if (closeFailure) throw closeFailure;
        },
        wantControl: (tabId: string) => (cloudStore.wantedTab = tabId),
      },
      "browser-sign-ins": { store: proxy({ requests: {} }) },
      "companion-sidebar": {
        store: sidebarStore,
        open: (_: string, content: { kind: string; key: string }) => sidebarCalls.push([content.kind, content.key]),
        close: () => sidebarCalls.push("hide"),
        showHome: () => sidebarCalls.push("home"),
        update: () => true,
      },
    },
  },
});
const { CloudBrowserTabPanel } = await import("./CloudBrowserTabPanel.tsx");
const { cloudBrowserTab } = await import("../application/cloudBrowserTab.ts");
const { CloudLiveTabPool } = await import("../application/cloudLiveTabPool.ts");

const listed = (id: string, more: object = {}) =>
  cloudBrowserTab({
    id,
    contextId: "context-1",
    url: `https://${id}.example/`,
    title: id,
    createdBy: "agent",
    control: "agent",
    controlReason: "",
    handoffNote: "",
    private: false,
    crashed: false,
    ...more,
  });

async function mount(tabId: string, opened = true) {
  sidebarCalls.length = 0;
  closedTabs.length = 0;
  closeIntents.length = 0;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (tabId: string, visible = true) => act(async () =>
    root.render(
      createElement(CloudBrowserTabPanel, {
        payload: { tabId, contextId: "context-1" },
        visible,
        compact: false,
        maximized: false,
        canGoBack: false,
        toggleMaximized: () => {},
        back: () => {},
        close: () => sidebarCalls.push("close"),
      }),
    ),
  );
  await show(tabId, opened);
  const view = FakeRemoteTab.views.at(-1)!;
  return {
    view,
    show,
    text: (slot: string) => {
      const shown = host.querySelector(`[data-slot="${slot}"]`)?.cloneNode(true) as HTMLElement | undefined;
      for (const hidden of shown?.querySelectorAll("[hidden]") ?? []) hidden.remove();
      return shown?.textContent ?? "";
    },
    menu: () => [...host.querySelectorAll<HTMLButtonElement>('[data-slot="menu-item"]')].map((item) => [item.textContent, !item.disabled]),
    tabs: () => [...host.querySelectorAll<HTMLElement>('[data-slot="desktop-browser-tab"]')].map((tab) => tab.textContent),
    selected: () => host.querySelector('[aria-selected="true"]')?.textContent,
    hover: (tabId: string) =>
      act(async () => host.querySelector(`[data-tab-id="${tabId}"]`)!.dispatchEvent(new window.MouseEvent("pointerover", { bubbles: true }))),
    leaveWithinStrip: (tabId: string) =>
      act(async () =>
        host.querySelector(`[data-tab-id="${tabId}"]`)!.dispatchEvent(
          new window.MouseEvent("pointerout", { bubbles: true, relatedTarget: host.querySelector('[data-slot="desktop-browser-tabs"]') }),
        ),
      ),
    address: () => host.querySelector("input")!.value,
    closeTab: (tabId: string) =>
      act(async () => host.querySelector<HTMLElement>(`[data-tab-id="${tabId}"] [aria-label="desktopBrowserCloseTabAria"]`)!.click()),
    press: (name: string) =>
      act(async () => {
        const buttons = [...host.querySelectorAll("button")];
        const button = buttons.find((entry) => entry.textContent === name || entry.getAttribute("aria-label") === name);
        assert.ok(button, `no button ${name}`);
        button.click();
      }),
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const live = (id: string, mode: "default" | "agent" | "human", reason = "", note = ""): Partial<RemoteTabState> => ({
  connection: "live",
  reason: undefined,
  shown: id,
  tabs: [{ id, title: `${id} now`, url: `https://${id}.example/now` }],
  control: { mode, reason, note },
  canControl: true,
  usable: mode !== "agent",
});

test("recent downloads keep independent save actions until dismissed or expired", async (t) => {
  const panel = await mount("a");
  try {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const keys = () => [...document.querySelectorAll("[data-save-key]")].map((node) => node.getAttribute("data-save-key"));
    for (const key of ["one", "two", "three", "four"]) {
      await act(async () => panel.view.options.onDownload({
        name: "same.txt", state: "saved", completed: { key, blob: new Blob([key]) },
      }));
    }
    assert.deepEqual(keys(), ["two", "three", "four"]);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-slot="cloud-browser-download"] [aria-label="close"]')!.click());
    assert.deepEqual(keys(), ["three", "four"]);
    await act(async () => t.mock.timers.tick(60_000));
    assert.deepEqual(keys(), []);
  } finally {
    t.mock.timers.reset();
    await panel.unmount();
  }
});

test("lets the user take a tab over, and hand it back", async () => {
  cloudStore.tabs = [listed("one"), listed("two")];
  const panel = await mount("one");
  try {
    assert.deepEqual(panel.view.calls, [["connect", false]]);
    assert.equal(panel.text("cloud-browser-connection"), "");
    await panel.view.report(live("one", "agent"));
    assert.deepEqual(panel.tabs(), ["one now", "two"]);
    assert.equal(panel.address(), "https://one.example/now");
    assert.match(panel.text("browser-control-pill"), /desktopBrowserAgentHolding/);
    await panel.press("desktopBrowserTakeoverAction");

    await panel.view.report(live("one", "human", "agent_handoff", "Enter the code"));
    assert.match(panel.text("browser-control-pill"), /needsHelpEnter the code/);
    panel.view.refusal = new BrowserViewError("page_not_responding");
    await panel.press("desktopBrowserHandbackAction");
    assert.match(panel.text("browser-control-pill"), /desktopBrowserHandbackNotRespondingError/);
    await panel.press("close");
    assert.doesNotMatch(panel.text("browser-control-pill"), /desktopBrowserHandbackNotRespondingError/);
    panel.view.refusal = undefined;
    await panel.press("desktopBrowserHandbackAction");
    assert.deepEqual(panel.view.calls.slice(1), ["takeOver", { type: "handback" }, { type: "handback" }]);

    // A tab that the user opened themselves can come from an Agent as well.
    cloudStore.tabs = [listed("one", { createdBy: "user" }), listed("two")];
    await panel.view.report(live("one", "human"));
    assert.match(panel.text("browser-control-pill"), /desktopBrowserHumanTakeover/);
    await panel.press("desktopBrowserEndControlAria");
    assert.deepEqual(panel.view.calls.at(-1), { type: "end" });

    await panel.view.report(live("one", "default"));
    assert.equal(panel.text("browser-control-pill"), "");
    await panel.press("two");
    assert.deepEqual(sidebarCalls, [["cloud-browser-tab", "two"]]);
  } finally {
    await panel.unmount();
  }
  assert.equal(panel.view.calls.at(-1), "dispose");
});

test("takes the tab over by itself when the user asked for that before", async () => {
  cloudStore.tabs = [listed("one")];
  cloudStore.wantedTab = "one";
  const panel = await mount("one");
  try {
    assert.deepEqual(panel.view.calls, [["connect", false]]);
    await panel.view.report(live("one", "agent"));
    await panel.view.report(live("one", "human"));
    await panel.view.report(live("one", "agent"));
    assert.deepEqual(panel.view.calls.slice(1), ["takeOver"], "once");
  } finally {
    await panel.unmount();
  }
});

test("takes over the tab that the user asked for, not the one still on screen", async () => {
  cloudStore.tabs = [listed("one"), listed("two")];
  const panel = await mount("one");
  const takeovers = () => panel.view.calls.filter((call) => call === "takeOver").length;
  try {
    await panel.view.report(live("one", "agent"));
    await act(async () => void (cloudStore.wantedTab = "two"));
    await panel.show("two");
    await panel.view.report({ switching: true });
    assert.equal(takeovers(), 0);
    await panel.view.report({ ...live("two", "agent"), switching: false });
    assert.equal(takeovers(), 1);
    // The panel shows the tab already, and the Agent has it again.
    await panel.view.report(live("two", "human"));
    await panel.view.report(live("two", "agent"));
    assert.equal(takeovers(), 1);
    await act(async () => void (cloudStore.wantedTab = "two"));
    assert.equal(takeovers(), 2);
  } finally {
    await panel.unmount();
  }
});

test("wakes a paused Browser only when the user says so, and returns once it runs again", async () => {
  cloudStore.tabs = [listed("one")];
  cloudStore.running = true;
  const panel = await mount("one");
  try {
    const before = refreshes;
    await panel.view.report({ connection: "paused" });
    assert.equal(refreshes, before + 1);
    await act(async () => {
      cloudStore.tabs = [];
      cloudStore.running = false;
    });
    // The tab keeps its last title and address.
    assert.deepEqual([panel.tabs(), panel.address()], [["one"], "https://one.example/"]);
    assert.match(panel.text("cloud-browser-connection"), /pausedpausedAtresume/);
    assert.deepEqual(panel.view.calls, [["connect", false]]);
    await panel.press("resume");
    assert.deepEqual(panel.view.calls.at(-1), ["connect", true]);

    await act(async () => {
      cloudStore.running = true;
    });
    assert.deepEqual(panel.view.calls.slice(2), [["connect", false]]);
  } finally {
    await panel.unmount();
  }
});

test("an Agent tab only closes after confirmation, with its identity", async () => {
  cloudStore.tabs = [listed("one", { threadId: "thread-1" })];
  const panel = await mount("one");
  try {
    await panel.view.report(live("one", "agent"));
    await panel.press("desktopBrowserCloseTabAria");
    const closes = () => panel.view.calls.filter((call) => (call as { type?: string }).type === "close_tab");
    assert.equal(closes().length, 0);
    await panel.press("dismiss");
    assert.deepEqual(sidebarCalls, []);
    assert.equal(
      document.activeElement?.getAttribute("data-slot"),
      "desktop-browser-tab-close",
      "canceling close returns keyboard focus to the original tab close button",
    );
    await panel.press("desktopBrowserCloseTabAria");
    await panel.press("desktopBrowserAgentHide");
    assert.deepEqual(sidebarCalls, ["hide"]);
    await panel.press("desktopBrowserCloseTabAria");
    await panel.press("stopTask");
    assert.deepEqual(sidebarCalls, ["hide", ["stop", "parent"]]);
    assert.equal(closes().length, 0);
    await panel.press("desktopBrowserCloseTabAria");
    await panel.press("desktopBrowserAgentClose");
    assert.deepEqual(closes(), [
      { type: "close_tab", tab_id: "one", thread_id: "thread-1", run_id: "run", guidance_id: "first" },
    ]);
  } finally {
    await panel.unmount();
  }
});

test("restores keyboard focus to the remaining selected tab if a confirming Agent tab disappears", async () => {
  cloudStore.tabs = [listed("one", { threadId: "thread-1" }), listed("two")];
  const panel = await mount("one");
  try {
    await panel.view.report(live("one", "agent"));
    await panel.press("desktopBrowserCloseTabAria");
    await panel.view.report({
      ...live("two", "human"),
      tabs: [{ id: "two", title: "two", url: "https://two.example/" }],
    });
    await act(async () => {
      cloudStore.tabs = [listed("two", { control: "human", createdBy: "user" })];
    });
    await panel.show("two");
    assert.equal(
      document.activeElement?.getAttribute("role"),
      "tab",
      "passive dismissal returns focus to a remaining tab instead of dropping to body",
    );
    assert.equal(document.activeElement?.getAttribute("aria-selected"), "true");
  } finally {
    await panel.unmount();
  }
});

test("goes to the tab next to one that the user closed, but stays at one that closed by itself", async () => {
  cloudStore.tabs = [listed("one"), listed("two")];
  const closed: Partial<RemoteTabState> = { ...nothing, connection: "ended", reason: { kind: "tab-closed" }, shown: "two" };
  for (const byUser of [false, true]) {
    const panel = await mount("two");
    try {
      await panel.view.report(live("two", "default"));
      if (byUser) await panel.closeTab("two");
      await panel.view.report(closed);
      assert.deepEqual(sidebarCalls, byUser ? [["cloud-browser-tab", "one"]] : []);
      if (!byUser) assert.equal(panel.text("cloud-browser-connection"), "tabClosedtabClosedDetail");
    } finally {
      await panel.unmount();
    }
  }
});

test("lets the user put away a tab that closed by itself", async () => {
  for (const others of [[listed("one")], []]) {
    cloudStore.tabs = [...others, listed("two")];
    const panel = await mount("two");
    try {
      await panel.view.report(live("two", "default"));
      await panel.view.report({ ...nothing, connection: "ended", reason: { kind: "tab-closed" }, shown: "two" });
      await act(async () => (cloudStore.tabs = others));
      const before = panel.view.calls.length;
      await panel.closeTab("two");
      assert.deepEqual(sidebarCalls, others.length ? [["cloud-browser-tab", "one"]] : ["home"]);
      assert.deepEqual([panel.view.calls.length, closedTabs], [before, []], "nothing is left to close in the Browser");
    } finally {
      await panel.unmount();
    }
  }
});

test("closes a tab that has no connection, and stays when it is not the one on screen", async () => {
  cloudStore.tabs = [listed("one", { control: "default" }), listed("two", { control: "default" })];
  const panel = await mount("two");
  try {
    // The tab on screen still connects.
    await panel.closeTab("two");
    assert.deepEqual([closedTabs, sidebarCalls], [["two"], [["cloud-browser-tab", "one"]]]);

    sidebarCalls.length = 0;
    await panel.view.report(live("two", "default"));
    closeFailure = new Error("offline");
    await panel.closeTab("one");
    assert.deepEqual([closedTabs, sidebarCalls, toasts], [["two", "one"], [], ["offline"]]);
    assert.ok(!panel.view.calls.some((call) => (call as { type?: string }).type === "close_tab"));
  } finally {
    closeFailure = undefined;
    await panel.unmount();
  }
});

test("closing a background Agent tab confirms and sends its owner without opening that page", async () => {
  cloudStore.tabs = [listed("one", { threadId: "thread-1" }), listed("two")];
  const panel = await mount("two");
  try {
    await panel.view.report(live("two", "default"));
    await panel.closeTab("one");
    assert.deepEqual(closedTabs, []);
    await panel.press("desktopBrowserAgentClose");
    assert.deepEqual(closedTabs, ["one"]);
    assert.deepEqual(closeIntents, [{ threadId: "thread-1", runId: "run", guidanceId: "first" }]);
    assert.deepEqual(sidebarCalls, []);
  } finally {
    await panel.unmount();
  }
});

test("puts a tab of a paused Browser away without waking it", async () => {
  cloudStore.tabs = [listed("one")];
  const panel = await mount("one");
  try {
    await panel.view.report({ connection: "paused" });
    await act(async () => void Object.assign(cloudStore, { tabs: [], running: false }));
    await panel.closeTab("one");
    assert.deepEqual([sidebarCalls, closedTabs, panel.view.calls], [["home"], [], [["connect", false]]]);
  } finally {
    cloudStore.running = true;
    await panel.unmount();
  }
});

test("leaves the sidebar closed when a tab that the user closed goes after it", async () => {
  cloudStore.tabs = [listed("one"), listed("two")];
  const panel = await mount("two");
  try {
    await panel.view.report(live("two", "default"));
    await panel.closeTab("two");
    sidebarStore.open = false;
    await panel.view.report({ ...nothing, connection: "ended", reason: { kind: "tab-closed" }, shown: "two" });
    assert.deepEqual(sidebarCalls, []);
  } finally {
    sidebarStore.open = true;
    await panel.unmount();
  }
});

test("lets go of the connection as soon as the sidebar closes, and takes it up again when it opens within the fade", async () => {
  cloudStore.tabs = [listed("one"), listed("two")];
  const panel = await mount("one");
  try {
    await panel.view.report(live("one", "agent"));
    await panel.show("one", false);
    assert.deepEqual(panel.view.calls.slice(-3), ["captureFrame", ["setPoster", true], "suspend"]);
    // The fade shows the panel as it was, not that its connection is gone.
    await panel.view.report({ connection: "connecting", usable: false });
    assert.equal(panel.text("cloud-browser-connection"), "");
    assert.match(panel.text("browser-control-pill"), /desktopBrowserAgentHolding/);
    await panel.show("one");
    assert.deepEqual(panel.view.calls.at(-1), ["connect", false]);
    assert.match(panel.text("cloud-browser-connection"), /connecting/);
  } finally {
    await panel.unmount();
  }
});

test("stops an unavailable tab from trying again after the sidebar closed", async () => {
  cloudStore.tabs = [listed("one")];
  const panel = await mount("one");
  try {
    await panel.view.report({ connection: "unavailable" });
    await panel.show("one", false);
    assert.equal(panel.view.calls.at(-1), "suspend");
    await panel.show("one");
    assert.deepEqual(panel.view.calls.at(-1), ["connect", false]);
  } finally {
    await panel.unmount();
  }
});

test("does not connect when it finishes loading after the sidebar closed", async () => {
  cloudStore.tabs = [listed("one")];
  const { length } = FakeRemoteTab.views;
  const panel = await mount("one", false);
  try {
    assert.equal(FakeRemoteTab.views.length, length);
    await panel.show("one");
    assert.equal(FakeRemoteTab.views.length, length + 1);
    assert.deepEqual(FakeRemoteTab.views.at(-1)!.calls, [["connect", false]]);
  } finally {
    await panel.unmount();
  }
});

test("gives up the preload of a hovered tab as soon as the sidebar closes", async (t) => {
  const pool = new CloudLiveTabPool({ hoverDelayMs: 50, preloadLeaveTtlMs: 50 });
  const prevService = globalThis.__cloudPanelTest.services["cloud-browser"];
  globalThis.__cloudPanelTest.services["cloud-browser"] = { ...prevService, livePool: pool };
  cloudStore.tabs = [listed("one"), listed("two", { contextId: "context-2" })];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const panel = await mount("one");
  try {
    await panel.hover("two");
    await panel.show("one", false);
    const { length } = FakeRemoteTab.views;
    t.mock.timers.tick(1_000);
    assert.equal(FakeRemoteTab.views.length, length);
  } finally {
    await panel.unmount();
    t.mock.timers.reset();
    pool.dispose();
    globalThis.__cloudPanelTest.services["cloud-browser"] = prevService;
  }
});

test("follows a popup in the same view", async () => {
  cloudStore.tabs = [listed("one"), listed("popup")];
  const panel = await mount("one");
  try {
    const both = [
      { id: "one", title: "one", url: "https://one.example/" },
      { id: "popup", title: "popup", url: "https://popup.example/" },
    ];
    await panel.view.report({ ...live("popup", "default"), tabs: both });
    assert.equal(panel.selected(), "popup");
    await panel.press("one");
    assert.deepEqual(panel.view.calls.at(-1), ["show", "one"]);
    assert.deepEqual(sidebarCalls, []);
  } finally {
    await panel.unmount();
  }
});

test("reuses the panel chrome and active Context connection via show() when switching sibling cloud tabs", async () => {
  cloudStore.tabs = [listed("one"), listed("two")];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (tabId: string) =>
    act(async () =>
      root.render(
        createElement(CloudBrowserTabPanel, {
          payload: { tabId, contextId: "context-1" },
          visible: true,
          compact: false,
          maximized: false,
          canGoBack: false,
          toggleMaximized: () => {},
          back: () => {},
          close: () => {},
        }),
      ),
    );
  try {
    await render("one");
    const firstView = FakeRemoteTab.views.at(-1)!;
    const stripBefore = host.querySelector('[data-slot="desktop-browser-tabs"]');
    await firstView.report(live("one", "human"));

    // Switching to another tab in the same Context reuses the live connection via show("two").
    await render("two");
    const currentView = FakeRemoteTab.views.at(-1)!;
    assert.equal(currentView, firstView);
    assert.ok(firstView.calls.some((entry) => Array.isArray(entry) && entry[0] === "show" && entry[1] === "two"));
    assert.equal(host.querySelector('[data-slot="desktop-browser-tabs"]'), stripBefore);
    await firstView.report(live("two", "human"));
    assert.equal(host.querySelector('[aria-selected="true"]')?.textContent, "two now");
  } finally {
    await act(async () => root.unmount());
  }
});

test("gives up the preload of a hovered tab when the pointer moves off it or the panel goes away under it", async (t) => {
  const pool = new CloudLiveTabPool({ hoverDelayMs: 50, preloadLeaveTtlMs: 50 });
  const prevService = globalThis.__cloudPanelTest.services["cloud-browser"];
  globalThis.__cloudPanelTest.services["cloud-browser"] = { ...prevService, livePool: pool };
  cloudStore.tabs = [listed("one"), listed("two", { contextId: "context-2" })];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const hover = async () => {
    const panel = await mount("one");
    await panel.hover("two");
    return panel;
  };

  try {
    // Files and pages stand in the same strip, so the pointer may leave the tab without leaving the strip.
    const moved = await hover();
    await moved.leaveWithinStrip("two");
    t.mock.timers.tick(1_000);
    assert.equal(FakeRemoteTab.views.at(-1), moved.view);
    await moved.unmount();

    // Before the preload begins.
    const early = await hover();
    await early.unmount();
    const { length } = FakeRemoteTab.views;
    t.mock.timers.tick(1_000);
    assert.equal(FakeRemoteTab.views.length, length);

    // While it is already under way.
    const late = await hover();
    t.mock.timers.tick(50);
    const preload = FakeRemoteTab.views.at(-1)!;
    assert.notEqual(preload, late.view);
    assert.equal(pool.hasPreload, true);
    await late.unmount();
    t.mock.timers.tick(50);
    assert.equal(pool.hasPreload, false);
    assert.equal(preload.calls.at(-1), "dispose");
  } finally {
    t.mock.timers.reset();
    pool.dispose();
    globalThis.__cloudPanelTest.services["cloud-browser"] = prevService;
  }
});

test("keeps frozen poster visible during reconnect and never reconnects a paused tab on visibilitychange", async () => {
  cloudStore.tabs = [listed("one")];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(CloudBrowserTabPanel, {
        payload: { tabId: "one", contextId: "context-1" },
        visible: true,
        compact: false,
        maximized: false,
        canGoBack: false,
        toggleMaximized: () => {},
        back: () => {},
        close: () => {},
      }),
    ),
  );
  const view = FakeRemoteTab.views.at(-1)!;
  try {
    // Connecting with a frozen poster renders a non-opaque floating pill instead of an opaque wall.
    await view.report({ connection: "connecting", hasPoster: true });
    const notice = host.querySelector('[data-slot="cloud-browser-connection"]');
    assert.equal(notice?.getAttribute("data-poster-overlay"), "true");

    // Visibility changes while paused must neither suspend nor spuriously reconnect.
    await view.report({ connection: "paused", hasPoster: false });
    const callsBefore = view.calls.length;
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    await act(async () => {
      document.dispatchEvent(new window.Event("visibilitychange"));
    });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => {
      document.dispatchEvent(new window.Event("visibilitychange"));
    });
    assert.equal(view.calls.length, callsBefore);
  } finally {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => root.unmount());
  }
});
