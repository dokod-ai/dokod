import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

/**
 * The chat side of the computer drawer, assembled from the real sidebar, host,
 * panel, catalog and Markdown link. Only the network and the Agent workbench are faked.
 */
const harness = `
  import { createRoot } from "react-dom/client";
  import { flushSync } from "react-dom";
  import { MemoryRouter, useLocation } from "react-router";
  import { proxy } from "valtio";
  import { InstantiationContext, InstantiationService, ServiceRegistry } from "@dokod/infra/di";
  import { TooltipProvider } from "@dokod/ui-system/components/tooltip";
  import { setDokodLocale } from "../../../i18n";
  import { AgentMessageMarkdown } from "../../../shared/chat/ChatMarkdown";
  import { OpenComputerStatusContext } from "../../../shared/openComputerStatusContext";
  import { WorkbenchShellProvider } from "../../workbench-shell/presentation";
  import { CompanionSidebarService } from "../../companion-sidebar/application/companionSidebarService";
  import { CompanionSidebarHost } from "../../companion-sidebar/presentation";
  import { ICompanionSidebar, defineSidebarContentConfig } from "../../companion-sidebar/contract";
  import { ComposerAskAssistantContext } from "../../agent/presentation/composerAskAssistantContext";
  import { IAgentWorkbench } from "../../agent/contract";
  import { IRouterMigrationService } from "../../assistant/contract";
  import { DiskPressureBanner } from "../../assistant/presentation/DiskPressureBanner";
  import { IComputerDirectory } from "../../computer-directory/contract";
  import { WorkspaceService } from "../application/workspaceService";
  import { IWorkspaceCatalog, createComputerSidebarContent } from "../contract";
  import { createComputerSidebarConfig } from "./sidebarConfig";

  const computer = (computerId, name, extra) => ({
    computerId, name, kind: "cloud", platform: "linux", status: "ready", cpuCount: 2, memoryMib: 4096,
    diskMib: 20480, diskResizable: true, createdAt: "2026-01-01T00:00:00Z", defaultDirectory: "/workspace", ...extra,
  });
  const calls = window.calls = [];
  const directoryStore = proxy({
    directory: { phase: "ready", synced: true, refreshing: false, error: "", staleIds: {},
      computers: [computer("one", "Alpha"), computer("two", "Beta", { status: "paused" })] },
    listed: { revision: 0, metrics: {} },
    activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
  });
  const drop = (id) => {
    directoryStore.directory.computers = directoryStore.directory.computers.filter((item) => item.computerId !== id);
  };
  const directory = {
    store: directoryStore,
    find: (id) => directoryStore.directory.computers.find((item) => item.computerId === id),
    accept() {}, prepareRemove() {},
    refreshComputer: async (id) => { calls.push("get:" + id); return directory.find(id) ?? null; },
    remove: async (id) => { drop(id); return true; },
  };
  const read = (name, value) => async (id) => { calls.push(name + ":" + id); return value(id); };
  const port = new Proxy({
    metrics: read("metrics", () => ({
      available: true, stale: false, observationOrigin: "live",
      observation: { sampledAt: Date.now(), cpuUsedPct: 12, cpuCount: 2, memUsed: 1 << 30, memTotal: 4 * 2 ** 30, diskUsed: 9 * 2 ** 30, diskTotal: 20 * 2 ** 30 },
    })),
    tasks: read("tasks", (id) => ({ items: [{ id: "task-" + id, title: "Task on " + id, status: "open", runState: "completed", createdAt: "2026-01-02T00:00:00Z" }], nextCursor: "" })),
  }, { get: (known, name) => known[name] ?? (() => { calls.push("unexpected:" + String(name)); return new Promise(() => {}); }) });
  const catalog = window.catalog = new WorkspaceService(directory, port, {});
  const sidebar = window.sidebar = new CompanionSidebarService();
  sidebar.setScope("assistant:main");
  const workbench = {
    store: proxy({ threadsById: {} }),
    view: { store: proxy({ showRouterThreads: false }) },
    taskProgress: { store: proxy({ sections: { active: { loaded: true, ids: [], error: "", cursor: "" } } }), activate() {} },
    management: { store: proxy({ directory: { catalog: [] }, agentsByComputer: {} }) },
    closeTaskDrawer() {}, navigate: (surface) => { calls.push("navigate:" + surface); },
    prefetchThread() { return Promise.resolve(); }, openById: (id) => { calls.push("open:" + id); },
  };
  const migration = {
    candidatesForComputerDeletion: () => [],
    inspectComputerOwnership: async () => ({ status: "unaffected" }),
    deleteComputerWithDisposition: async ({ computerId }) => { drop(computerId); return { ok: true }; },
  };
  const registry = new ServiceRegistry();
  registry.registerInstance(ICompanionSidebar, sidebar);
  registry.registerInstance(IWorkspaceCatalog, catalog);
  registry.registerInstance(IComputerDirectory, directory);
  registry.registerInstance(IAgentWorkbench, workbench);
  registry.registerInstance(IRouterMigrationService, migration);
  const container = new InstantiationService(registry.makeCollection());
  const website = defineSidebarContentConfig({ kind: "website", label: () => "Website", render: () => <p data-website>Website</p> });
  const configs = [website, createComputerSidebarConfig(sidebar)];
  const home = { label: () => "Home", render: () => null };
  const Path = () => { const { pathname, search } = useLocation(); window.path = pathname + search; return null; };
  window.onAssistantPage = true;
  window.cleaned = [];
  window.openStatus = (id, opener) => window.onAssistantPage &&
    sidebar.open("assistant:main", createComputerSidebarContent(id), { opener });
  window.openWebsite = () => sidebar.open("assistant:main", { kind: "website", key: "site", payload: {} });
  window.drop = drop;
  window.setFreeDisk = (diskAvail) => {
    directoryStore.listed.metrics = { one: { available: true, stale: false, observationOrigin: "live", observation: {
      sampledAt: Date.now(), cpuUsedPct: 12, cpuCount: 2, memUsed: 1, memTotal: 2, diskUsed: 20 * 2 ** 30 - diskAvail, diskTotal: 20 * 2 ** 30, diskAvail,
    } } };
  };
  window.setExpandable = (value) => { directoryStore.directory.computers[0].diskResizable = value; };
  void setDokodLocale("en");
  const root = createRoot(document.querySelector("main"));
  flushSync(() => root.render(
    <MemoryRouter>
      <Path />
      <InstantiationContext instantiationService={container}>
        <TooltipProvider><WorkbenchShellProvider>
          <OpenComputerStatusContext value={window.openStatus}>
            <ComposerAskAssistantContext value={(prompt) => { window.asked = prompt; }}>
              <CompanionSidebarHost registry={configs} home={home}>
                <AgentMessageMarkdown content="[Status](dokod://workspaces/one/status) [Gone](dokod://workspaces/gone/status)" onLinkClick={() => {}} />
                <DiskPressureBanner agentComputerId="one" onCleanDisk={window.readOnly ? undefined : (prompt, outcome) => { window.cleaned.push(prompt); window.outcome = outcome; outcome.onAccepted(); }} />
              </CompanionSidebarHost>
            </ComposerAskAssistantContext>
          </OpenComputerStatusContext>
        </WorkbenchShellProvider></TooltipProvider>
      </InstantiationContext>
    </MemoryRouter>
  ));
  window.unmount = () => root.unmount();
`;

type Page = {
  calls: string[];
  path: string;
  asked?: string;
  cleaned: string[];
  outcome: { onAccepted(): void; onRejected(): void };
  onAssistantPage: boolean;
  openStatus(id: string): boolean;
  openWebsite(): void;
  drop(id: string): void;
  setFreeDisk(bytes: number): void;
  setExpandable(value: boolean): void;
  unmount(): void;
  catalog: { store: { view: { computerId: string; tab: string }; detail: { computerId: string } } };
  sidebar: { store: { open: boolean; canGoBack: boolean }; suspend(reason: string): void; resume(reason: string): void };
};

const dir = mkdtempSync(join(tmpdir(), "dokod-computer-sidebar-"));
let script = "";
let dom: JSDOM;
before(async () => {
  const { outputFiles } = await build({
    stdin: { contents: harness, loader: "tsx", resolveDir: import.meta.dirname },
    outfile: join(dir, "page.js"),
    write: false,
    bundle: true,
    jsx: "automatic",
    define: { "import.meta.url": '"https://dokod.test/"', "import.meta.env.BASE_URL": '"/"', "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false", "import.meta.env.PROD": "true" },
    loader: { ".svg": "dataurl", ".woff2": "empty", ".css": "empty", ".gif": "empty", ".webp": "empty" },
    logLevel: "silent",
  });
  script = outputFiles.find((file) => file.path.endsWith("page.js"))!.text;
});
after(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  (dom.window as unknown as Page).unmount();
  dom.window.close();
});

function openPage(options: { readOnly?: boolean } = {}): Page {
  dom = new JSDOM("<main></main>", { runScripts: "outside-only", url: "https://dokod.test/", pretendToBeVisual: true });
  const { window } = dom;
  Object.assign(window, {
    readOnly: options.readOnly,
    TextDecoder, TextEncoder,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    PointerEvent: window.MouseEvent,
  });
  window.eval(script);
  return window as unknown as Page;
}

const text = () => dom.window.document.querySelector('[data-testid="computer-sidebar"]')?.textContent ?? "";
const button = (label: string) =>
  [...dom.window.document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find(
    (item) => item.getAttribute("aria-label") === label || item.textContent === label,
  );
const link = (label: string) =>
  [...dom.window.document.querySelectorAll("a")].find((item) => item.textContent?.includes(label))!;
const selectedTab = () => dom.window.document.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? "";

async function until(check: () => unknown, message: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`${message}: ${dom.window.document.body.textContent}`);
}

test("a status link opens the computer's drawer on Status without leaving the chat or moving the page", async () => {
  const page = openPage();
  link("Status").click();
  await until(() => text().includes("Alpha") && selectedTab() === "Status", "Status opens");
  assert.equal(page.path, "/");
  assert.deepEqual({ ...page.catalog.store.view }, { computerId: "", tab: "tasks" });
  assert.equal(page.catalog.store.detail.computerId, "");
  await until(() => page.calls.includes("metrics:one"), "metrics are read");
  assert.equal(page.calls.filter((call) => call === "metrics:one").length, 1);
  assert.deepEqual(Array.from(page.calls).filter((call) => !["metrics:one", "get:one"].includes(call)), [], "nothing else is asked, so nothing wakes");

  const reads = page.calls.length;
  link("Status").click();
  await until(() => page.calls.length > reads, "the same link reads again");
  assert.equal(page.sidebar.store.canGoBack, false, "the same computer stays one entry");
});

test("a modified click and a link off the assistant page go to the Computers page", async () => {
  const page = openPage();
  const claimed: boolean[] = [];
  dom.window.document.addEventListener("click", (event) => { claimed.push(event.defaultPrevented); event.preventDefault(); });
  link("Status").dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true }));
  assert.deepEqual(claimed, [false], "the browser keeps the click and opens the link itself");
  assert.equal(page.sidebar.store.open, false);
  page.onAssistantPage = false;
  link("Status").click();
  await until(() => page.path === "/workspaces?computer=one&tab=status", "the link navigates");
  assert.equal(page.sidebar.store.open, false);
});

test("Back returns to the website, and to the first computer on the tab it was left on", async () => {
  const page = openPage();
  page.openWebsite();
  page.openStatus("one");
  await until(() => selectedTab() === "Status", "Status opens");
  button("Recent tasks")!.click();
  await until(() => text().includes("Task on one"), "tasks load");
  page.openStatus("two");
  await until(() => text().includes("Beta") && selectedTab() === "Status", "the second computer opens");
  button("Back to previous item")!.click();
  await until(() => text().includes("Alpha") && text().includes("Task on one"), "Back shows the first computer's tasks");
  button("Back to previous item")!.click();
  await until(() => dom.window.document.querySelector("[data-website]"), "Back shows the website");
});

test("a task opens over the drawer, which comes back afterwards", async () => {
  const page = openPage();
  page.openStatus("one");
  await until(() => selectedTab() === "Status", "Status opens");
  button("Recent tasks")!.click();
  await until(() => button("Open task Task on one"), "tasks load");
  button("Open task Task on one")!.click();
  assert.ok(page.calls.includes("open:task-one"));
  page.sidebar.suspend("task-drawer");
  await until(() => !text(), "the drawer steps aside");
  page.sidebar.resume("task-drawer");
  await until(() => text().includes("Task on one"), "the drawer returns on its tab");
});

test("a computer that is gone says so in place", async () => {
  const page = openPage();
  link("Gone").click();
  await until(() => text().includes("This Computer doesn't exist or has been deleted."), "the missing computer is named");
  assert.equal(page.path, "/");
  page.openStatus("one");
  await until(() => text().includes("Alpha"), "another computer opens");
  page.drop("one");
  await until(() => text().includes("This Computer doesn't exist or has been deleted."), "a deleted computer is named");
});

test("deleting from the drawer works in the chat and closes it", async () => {
  const page = openPage();
  page.openStatus("one");
  await until(() => text().includes("Alpha"), "Status opens");
  const more = button("More actions for Alpha")!;
  more.dispatchEvent(new dom.window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
  const item = () => [...dom.window.document.querySelectorAll<HTMLElement>('[role="menuitem"]')].at(-1);
  await until(item, "the menu opens");
  item()!.click();
  const confirm = () => dom.window.document.querySelector('[role="dialog"], [role="alertdialog"]');
  await until(() => confirm()?.textContent?.includes('Delete Cloud Computer "Alpha"?'), "the dialog asks");
  const submit = () => [...confirm()!.querySelectorAll("button")].find((entry) => entry.textContent === "Delete");
  await until(() => submit() && !submit()!.disabled, "ownership is checked");
  submit()!.click();
  await until(() => !page.sidebar.store.open, "the drawer closes");
  assert.equal(page.path, "/");
});

const bannerButtons = () =>
  [...dom.window.document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(item => item.textContent);
async function openDiskMenu() {
  await until(() => button("Manage disk")?.getAttribute("aria-expanded") === "false", "disk menu trigger");
  button("Manage disk")!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await until(() => bannerButtons().length, "available disk actions");
}
async function chooseCleanDisk() {
  button("Clean disk")!.click();
  // The closing menu hands the focus back a moment later. Were the menu open again by then, that would close it.
  await until(() => dom.window.document.activeElement === button("Manage disk"), "the menu returns the focus");
}
const cleanupRequest = "Please clean up disk space on [@Alpha](mention://computer/one).";

test("low space offers Clean disk, sent once with readable text before the Computers copy has loaded", async () => {
  const page = openPage();
  page.setFreeDisk(2 ** 29);
  await openDiskMenu();
  assert.deepEqual(bannerButtons(), ["Clean disk", "Expand disk"]);
  await chooseCleanDisk();
  assert.deepEqual([...page.cleaned], [cleanupRequest]);
  await openDiskMenu();
  await until(() => button("Sent")?.getAttribute("aria-disabled") === "true", "the request shows as sent");
  button("Sent")!.click();
  assert.equal(page.cleaned.length, 1, "a second click sends nothing");
  assert.equal(page.calls.includes("navigate:workspaces"), false);

  page.outcome.onRejected();
  await until(() => button("Clean disk"), "a message that was not sent can be sent again");
  await chooseCleanDisk();
  await openDiskMenu();
  await until(() => button("Sent"), "sent again");

  page.setFreeDisk(10 * 2 ** 30);
  await until(() => bannerButtons().length === 0, "the banner leaves with the pressure");
  page.setFreeDisk(2 ** 29);
  await openDiskMenu();
  assert.ok(button("Clean disk"));
});

test("a full disk puts Expand disk first and keeps View disk, which opens the Computers page", async () => {
  const page = openPage();
  page.setFreeDisk(0);
  await until(() => dom.window.document.querySelector('[data-level="exhausted"]'), "full-disk banner");
  await openDiskMenu();
  assert.deepEqual(bannerButtons(), ["Expand disk", "Clean disk", "View disk"]);
  page.setExpandable(false);
  await until(() => !button("Expand disk"), "a disk at its limit cannot expand");
  assert.deepEqual(bannerButtons(), ["Clean disk", "View disk"]);
  button("View disk")!.click();
  assert.equal(page.calls.includes("navigate:workspaces"), true);
});

test("a read-only conversation can still look at a low disk that cannot expand", async () => {
  const page = openPage({ readOnly: true });
  page.setExpandable(false);
  page.setFreeDisk(2 ** 29);
  await openDiskMenu();
  assert.deepEqual(bannerButtons(), ["View disk"]);
  button("View disk")!.click();
  await until(() => text().includes("Alpha"), "drawer beside the chat");
  assert.equal(page.calls.includes("navigate:workspaces"), false);
});
