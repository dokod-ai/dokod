import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
  url: "https://dokod.test/",
  pretendToBeVisual: true,
});
const prevGlobals = {
  window: globalThis.window,
  document: globalThis.document,
  Node: globalThis.Node,
  Element: globalThis.Element,
  HTMLElement: globalThis.HTMLElement,
  HTMLInputElement: globalThis.HTMLInputElement,
  Event: globalThis.Event,
  MouseEvent: globalThis.MouseEvent,
  KeyboardEvent: globalThis.KeyboardEvent,
  ResizeObserver: globalThis.ResizeObserver,
  matchMedia: globalThis.matchMedia,
  IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
};
class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
dom.window.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
dom.window.cancelAnimationFrame = (id: number) => clearTimeout(id);
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  requestAnimationFrame: dom.window.requestAnimationFrame,
  cancelAnimationFrame: dom.window.cancelAnimationFrame,
  Node: dom.window.Node,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  KeyboardEvent: dom.window.KeyboardEvent,
  ResizeObserver: FakeResizeObserver,
  matchMedia: () => ({
    matches: false,
    media: "",
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false; },
  }),
  IS_REACT_ACT_ENVIRONMENT: true,
});
after(() => {
  Object.assign(globalThis, prevGlobals);
  dom.window.close();
});

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key, params){return params && params.reference ? key + JSON.stringify(params) : key;} export function useDokodI18n(){return {t, locale:'zh-CN'};} export const formatLocaleNumber = String; export function formatLocaleDateTime(v){return String(v ?? '');} export async function ensureI18nNamespaces(){}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(){}, success(){}, info(){} };";
const SOUND_STUB_URL =
  "data:text/javascript,export function playUiSound(){}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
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
      if (parsed.pathname.endsWith(".svg")) {
        const svgSource = readFileSync(fileURLToPath(parsed), "utf8");
        return { format: "module", source: `export default ${JSON.stringify(svgSource)};`, shortCircuit: true };
      }
      if (parsed.pathname.endsWith(".css")) {
        return { format: "module", source: "export default '';", shortCircuit: true };
      }
      if ((parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) && !parsed.pathname.includes("/node_modules/")) {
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

const React = (await import("react")).default;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router");
const { proxy } = await import("valtio");
const {
  InstantiationContext,
  InstantiationService,
  ServiceRegistry,
} = await import("@dokod/infra/di");
const { TooltipProvider } = await import("@dokod/ui-system/components/tooltip");

const { IAgentWorkbench } = await import("../../agent/contract.ts");
const { registerComposerPreviewHost } = await import("../../../shared/chat/composerPreview.ts");
const { inboxItemMentionMarkdown } = await import("../domain/inboxMentions.ts");
const { IComputers } = await import("../../computers/contract.ts");
const { IDriveItemViewer, IDriveSaves } = await import("../../drive/contract.ts");
const { ICompanionSidebar } = await import("../../companion-sidebar/contract.ts");
const { IWorkspaceLiveThreads } = await import("../../workspaces/contract.ts");
const { IAssistantInbox, IAssistantService, ILocalGitDiffDrawer, IPullRequestViewerService } = await import("../contract.ts");
const { WorkbenchShellProvider, useWorkbenchShell } = await import("../../workbench-shell/presentation.tsx");
const { InboxItemDetailDrawer } = await import("./InboxItemDetailDrawer.tsx");

import type { InboxItem, InboxPullRequestDetail } from "@dokod/sdk";

describe("InboxItemDetailDrawer conflicting pull request", () => {

});

describe("InboxItemDetailDrawer parent DI scope & quote locate", () => {
  it("preloads adjacent items and locates quotes in the parent scope without IAssistantService", async t => {
    const quotedItem: InboxItem = {
      id: "note-scope-1",
      section: "primary",
      originKind: "user",
      originRef: "Side chat",
      originThreadId: "router-side-1",
      facts: {
        ownerNote: {
          title: "Check side chat",
          quote: {
            messageId: "msg-42",
            role: "assistant",
            scope: "excerpt",
            text: "Exact quoted snippet",
            startOffset: 0,
            endOffset: 20,
          },
        },
      },
      pinned: false,
      unread: false,
      state: "active",
      occurredAt: "2026-12-28T10:00:00Z",
      displayAt: "2026-12-28T10:00:00Z",
      createdAt: "2026-12-28T10:00:00Z",
      updatedAt: "2026-12-28T10:00:00Z",
      level: "actionable",
      folded: false,
    };

    const preloads: string[] = [];
    const reads: string[] = [];
    const inboxStore = proxy({
      items: [
        { ...quotedItem, id: "before", unread: true },
        quotedItem,
        { ...quotedItem, id: "after", unread: true },
      ],
      byId: { [quotedItem.id]: { status: "ready", item: quotedItem } },
      selectedId: quotedItem.id as string | null,
      assetBusyKey: "",
      preview: null,
      chatImages: null,
      archivingIds: [] as string[],
      pinnedItems: [] as InboxItem[],
      itemState: "active" as const,
      savedMessageItemIds: {},
      savingMessageKeys: [],
      savedMessageRevision: 0,
    });
    const prViewerStore = proxy({
      active: null,
      collection: [],
      detail: null,
      files: {},
      writingRefs: [],
      createdReverts: {},
    });
    const openByIdCalls: Array<{ id: string; options: unknown }> = [];

    // Parent workbench scope: registers ONLY parent-level services (NO IAssistantService).
    const parentRegistry = new ServiceRegistry();
    parentRegistry.registerInstance(IAssistantInbox, {
      store: inboxStore,
      select(id: string | null) { inboxStore.selectedId = id; },
      closePreview() { inboxStore.preview = null; },
      watchChatImages() { return () => {}; },
      preloadItem(id: string) { preloads.push(id); },
      markRead: async (id: string) => { reads.push(id); },
      updateNoteBody: async () => ({ ok: true }),
      setPinned: async () => {},
      archive: async () => {},
      openAsset: async () => {},
      createQuoteAttachmentPreviewResolver: () => async () => ({ url: "" }),
      openQuoteAttachment: async () => {},
    } as never);
    parentRegistry.registerInstance(IPullRequestViewerService, {
      store: prViewerStore,
      open() {},
      close() { prViewerStore.active = null; },
    } as never);
    parentRegistry.registerInstance(IAgentWorkbench, {
      store: proxy({ surface: "home", taskDrawerThreadId: "", assistantThreadId: "router-main-1" }),
      peekThread: () => undefined,
      openById: async (id: string, options?: unknown) => {
        openByIdCalls.push({ id, options });
      },
      closeTaskDrawer() {},
      navigate() {},
    } as never);
    parentRegistry.registerInstance(IComputers, {
      store: proxy({}),
      loadGitHubConnection: async () => {},
    } as never);
    parentRegistry.registerInstance(IDriveSaves, { store: proxy({}) } as never);
    parentRegistry.registerInstance(IDriveItemViewer, {
      store: proxy({ open: false }),
      openById() {},
      openAttachment() {},
    } as never);
    parentRegistry.registerInstance(ICompanionSidebar, {
      store: proxy({ open: false, scopeKey: null }),
    } as never);
    parentRegistry.registerInstance(IWorkspaceLiveThreads, {
      store: proxy({ open: false }),
    } as never);
    parentRegistry.registerInstance(ILocalGitDiffDrawer, {
      store: proxy({ open: false }),
    } as never);
    const parentScope = new InstantiationService(parentRegistry.makeCollection());

    // Child assistant scope holds IAssistantService — parent must never resolve it directly.
    const childRegistry = new ServiceRegistry();
    childRegistry.registerInstance(IAssistantService, {} as never);
    const childScope = parentScope.createChild(childRegistry.makeCollection());
    assert.ok(childScope.invokeFunction((a) => a.get(IAssistantService)));
    assert.throws(() => parentScope.invokeFunction((a) => a.get(IAssistantService)));

    const routerLocateCalls: Array<{ threadId: string; options: unknown }> = [];
    let routerReturnsOpened = true;
    const onOpenRouterThread = async (threadId: string, options?: unknown) => {
      routerLocateCalls.push({ threadId, options });
      return routerReturnsOpened;
    };

    const container = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(
              InstantiationContext,
              { instantiationService: parentScope },
              React.createElement(
                TooltipProvider,
                null,
                React.createElement(InboxItemDetailDrawer, {
                  onHandoff: () => {},
                  onPullRequestHandoff: () => {},
                  onOpenRouterThread,
                }),
              ),
            ),
          ),
        );
      });

      const [prev, next] = dom.window.document.querySelectorAll<HTMLButtonElement>(".dokod-inbox-detail-nav button");
      assert.ok(prev && next);
      const point = (button: HTMLButtonElement, type: string) => {
        button.dispatchEvent(Object.assign(new dom.window.MouseEvent(type, { bubbles: true }), { pointerType: "mouse" }));
      };
      t.mock.timers.enable({ apis: ["setTimeout"] });
      await act(async () => {
        point(next, "pointerover");
        t.mock.timers.tick(50);
        point(next, "pointerout");
        t.mock.timers.tick(200);
      });
      assert.deepEqual(preloads, []);
      for (const button of [prev, next]) {
        await act(async () => {
          point(button, "pointerover");
          t.mock.timers.tick(250);
        });
        await act(async () => point(button, "pointerout"));
      }
      t.mock.timers.reset();
      assert.deepEqual(preloads, ["before", "after"]);
      assert.deepEqual(reads, []);
      assert.equal(inboxStore.selectedId, quotedItem.id);

      const locateButton = Array.from(dom.window.document.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("assistant.inbox.locateOriginalMessage"),
      );
      assert.ok(locateButton, "expected locate original message button in rendered drawer");

      // Case 1: Active side chat router -> onOpenRouterThread returns true, no drawer fallback.
      await act(async () => {
        locateButton.click();
        await Promise.resolve();
      });
      assert.equal(routerLocateCalls.length, 1);
      assert.equal(routerLocateCalls[0]?.threadId, "router-side-1");
      assert.equal(openByIdCalls.length, 0);

      // Case 2: Archived router -> onOpenRouterThread returns false, falls back to workbench.openById with quote.
      routerReturnsOpened = false;
      await act(async () => {
        inboxStore.selectedId = quotedItem.id;
      });
      const locateButton2 = Array.from(dom.window.document.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("assistant.inbox.locateOriginalMessage"),
      );
      assert.ok(locateButton2);
      await act(async () => {
        locateButton2.click();
        await Promise.resolve();
      });
      assert.equal(routerLocateCalls.length, 2);
      assert.equal(openByIdCalls.length, 1);
      assert.equal(openByIdCalls[0]?.id, "router-side-1");
      const opts = openByIdCalls[0]?.options as { messageId?: string; quote?: { text?: string } };
      assert.equal(opts.messageId, "msg-42");
      assert.equal(opts.quote?.text, "Exact quoted snippet");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});

describe("InboxItemDetailDrawer pull request handoff", () => {
  const item: InboxItem = {
    id: "pr-item-1",
    section: "primary",
    originKind: "connector",
    originRef: "",
    facts: {
      pullRequest: {
        repository: "acme/web",
        number: 42,
        title: "Pick a date range",
        state: "open",
        draft: false,
        authorLogin: "octocat",
        url: "https://github.com/acme/web/pull/42",
      },
    },
    pinned: false,
    unread: false,
    state: "active",
    occurredAt: "2026-12-28T10:00:00Z",
    displayAt: "2026-12-28T10:00:00Z",
    createdAt: "2026-12-28T10:00:00Z",
    updatedAt: "2026-12-28T10:00:00Z",
    level: "actionable",
    folded: false,
  };
  const key = "acme/web#42";
  const detail: InboxPullRequestDetail = {
    pullRequest: item.facts.pullRequest!,
    body: "",
    mergeable: "mergeable",
    reviewDecision: "approved",
    checks: [],
    activity: [],
    commits: [],
    headSha: "abc123",
    viewerCanMerge: false,
    viewerCanClose: false,
    viewerCanRevert: false,
    allowedMergeMethods: [],
    mergeStateStatus: "clean",
    autoMergeAllowed: false,
  };

  /** Opens the pull request in a workbench this wide, hands it over, and reports what is left open. */
  async function handOver(workbenchWidth: number, opened: "inbox item" | "link" | "link to an inbox item" | "elsewhere") {
    const fromInbox = opened === "inbox item";
    const inboxStore = proxy({
      items: fromInbox ? [item] : [],
      byId: fromInbox ? { [item.id]: { status: "ready", item } } : {},
      selectedId: null as string | null,
      assetBusyKey: "",
      preview: null,
      itemState: "active" as const,
    });
    const prViewerStore = proxy({
      active: {
        key,
        repository: "acme/web",
        number: 42,
        initialTab: "summary" as const,
        ...(fromInbox ? { sourceInboxItemId: item.id } : { fromLink: opened !== "elsewhere" }),
      } as unknown,
      collection: [],
      detail: {
        key,
        status: "ready" as const,
        detail: fromInbox || opened === "link to an inbox item" ? { ...detail, item } : detail,
      },
      files: {},
      writingRefs: [],
      createdReverts: {},
    });
    const registry = new ServiceRegistry();
    registry.registerInstance(IAssistantInbox, {
      store: inboxStore,
      select(id: string | null) {
        inboxStore.selectedId = id;
      },
    } as never);
    registry.registerInstance(IPullRequestViewerService, {
      store: prViewerStore,
      open() {},
      close() {
        prViewerStore.active = null;
      },
    } as never);
    registry.registerInstance(IAgentWorkbench, {
      store: proxy({ surface: "home", taskDrawerThreadId: "", assistantThreadId: "router-main-1" }),
    } as never);
    registry.registerInstance(IComputers, { store: proxy({}), loadGitHubConnection: async () => {} } as never);
    registry.registerInstance(IDriveSaves, { store: proxy({}) } as never);
    registry.registerInstance(IDriveItemViewer, { store: proxy({ open: false }) } as never);
    registry.registerInstance(ICompanionSidebar, { store: proxy({ open: false, scopeKey: null }) } as never);
    registry.registerInstance(IWorkspaceLiveThreads, { store: proxy({ open: false }) } as never);
    registry.registerInstance(ILocalGitDiffDrawer, { store: proxy({ open: false }) } as never);

    const handoffs: unknown[] = [];
    const Shell = () => {
      const { registerWorkbenchElement, registerDetailSplitSlot } = useWorkbenchShell();
      const measured = React.useCallback((element: HTMLDivElement | null) => {
        if (element) Object.defineProperty(element, "clientWidth", { value: workbenchWidth });
        registerWorkbenchElement(element);
      }, [registerWorkbenchElement]);
      return React.createElement(
        "div",
        { ref: measured },
        React.createElement("div", { ref: registerDetailSplitSlot }),
        React.createElement(InboxItemDetailDrawer, {
          onHandoff: (handed, _title, _prompt, options) => { handoffs.push({ to: handed.id, ...options }); },
          onPullRequestHandoff: (url, _prompt, options) => { handoffs.push({ to: url, ...options }); },
        }),
      );
    };

    const container = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(
              InstantiationContext,
              { instantiationService: new InstantiationService(registry.makeCollection()) },
              React.createElement(
                TooltipProvider,
                null,
                React.createElement(WorkbenchShellProvider, null, React.createElement(Shell)),
              ),
            ),
          ),
        );
      });
      const button = Array.from(dom.window.document.querySelectorAll("button")).find((candidate) =>
        candidate.textContent?.includes("assistant.inbox.handoffAction"),
      );
      assert.ok(button, "expected the handoff button in the pull request footer");
      await act(async () => {
        button.click();
      });
      return { open: Boolean(inboxStore.selectedId || prViewerStore.active), handoffs };
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  }

  it("stays open beside the conversation", async () => {
    assert.deepEqual(await handOver(1600, "inbox item"), {
      open: true,
      handoffs: [{ to: item.id, dismissRightPane: false }],
    });
    assert.deepEqual(await handOver(1600, "link"), {
      open: true,
      handoffs: [{ to: "https://github.com/acme/web/pull/42", dismissRightPane: false }],
    });
    assert.deepEqual(await handOver(1600, "link to an inbox item"), {
      open: true,
      handoffs: [{ to: item.id, dismissRightPane: false }],
    });
  });

  it("still closes when opened from elsewhere", async () => {
    assert.deepEqual(await handOver(1600, "elsewhere"), {
      open: false,
      handoffs: [{ to: "https://github.com/acme/web/pull/42", dismissRightPane: true }],
    });
  });

  it("closes where it would cover the composer", async () => {
    assert.deepEqual(await handOver(800, "inbox item"), {
      open: false,
      handoffs: [{ to: item.id, dismissRightPane: true }],
    });
    assert.deepEqual(await handOver(800, "link"), {
      open: false,
      handoffs: [{ to: "https://github.com/acme/web/pull/42", dismissRightPane: true }],
    });
  });
});
