import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ReactElement, ReactNode } from "react";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function useDokodI18n(){return {t, locale:'zh-CN'};} export const formatLocaleNumber = String; export function formatLocaleDateTime(v){return String(v ?? '');} export async function ensureI18nNamespaces(){}";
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
        return {
          format: "module",
          source: `export default ${JSON.stringify(svgSource)};`,
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith(".css")) {
        return {
          format: "module",
          source: "export default '';",
          shortCircuit: true,
        };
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

const React = requireFromWorkbench("react") as typeof import("react");
const { renderToStaticMarkup } = requireFromWorkbench("react-dom/server") as typeof import("react-dom/server");
const { TooltipProvider } = (await import("@dokod/ui-system/components/tooltip")) as typeof import("@dokod/ui-system/components/tooltip");

const { isInboxRowUnread, shouldDismissInboxUnreadOnHover } = await import("../domain/inboxRowState.ts");
const { inboxOriginGroup, summarizePullRequestState } = await import("../domain/inbox.ts");
const { connectorLabel, originMeta } = await import("./inboxOrigin.tsx");
const {
  createInboxRealtimeSyncController,
  InboxCardRow,
  InboxEmptyState,
  InboxRows,
  isInboxPanelEffectivelyVisible,
} = await import("./InboxPanel.tsx");
const { InboxPullRequestFooter } = await import("./InboxPullRequestFooter.tsx");
const { InboxChatText } = await import("./InboxChatText.tsx");
const { ChatTimeline } = await import("./InboxItemDetailDrawer.tsx");
const { InboxService } = await import("../application/inbox-service.ts");

import type {
  InboxConnectorStatus,
  InboxItem,
  InboxItemState,
  InboxPullRequest,
  InboxPullRequestDetail,
} from "@dokod/sdk";

describe("Inbox chat text", () => {
  it("renders Markdown and bare HTTP links alongside mentions", () => {
    const html = renderToStaticMarkup(React.createElement(ChatTimeline, {
      locale: "zh-CN",
      nowMs: 0,
      selfLabel: "我",
      onOpenImage() {},
      messages: [
        { text: "@Alice 看 [设计\\[v2\\]](https://example.test/design\\(2\\)?a=1&b=2)" },
        { parts: [{ text: "http://example.test/commit/abcdef。 完成" }] },
      ],
    }));
    assert.match(html, /<a [^>]*href="https:\/\/example\.test\/design\(2\)\?a=1&amp;b=2"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>设计\[v2\]<\/a>/);
    assert.match(html, /<a [^>]*href="http:\/\/example\.test\/commit\/abcdef"[^>]*>http:\/\/example\.test\/commit\/abcdef<\/a>。 完成/);
    assert.match(html, /<span class="dokod-inbox-mention">@Alice<\/span>/);
  });

  it("renders unsafe Markdown destinations and HTML as text", () => {
    const html = renderToStaticMarkup(React.createElement(InboxChatText, {
      text: "[脚本](javascript:alert(1)) [相对](//example.test/path) [文件](file:///tmp/a) <b>原样</b>",
    }));
    assert.doesNotMatch(html, /<a |<b>/);
    assert.match(html, /脚本 相对 文件 &lt;b&gt;原样&lt;\/b&gt;/);
  });
});

function makeInboxItem(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    section: "primary",
    id: "inbox-item-1",
    originKind: "connector",
    originRef: "gmail",
    facts: {
      mail: {
        subject: "Quarterly design review",
        senderName: "Alice",
        senderEmail: "alice@example.com",
        snippet: "Please take a look before 3pm.",
        read: "unread",
      },
    },
    pinned: false,
    unread: true,
    state: "active",
    occurredAt: "2026-12-12T07:30:00Z",
    displayAt: "2026-12-12T07:30:00Z",
    createdAt: "2026-12-12T07:30:00Z",
    updatedAt: "2026-12-12T07:30:00Z",
    level: "actionable",
    folded: false,
    ...overrides,
  };
}

function renderCardMarkup(props: {
  item: InboxItem;
  itemState: InboxItemState;
  archiving?: boolean;
  isSelected?: boolean;
}) {
  const noop = () => {};
  const t = (key: string) => key;
  return renderToStaticMarkup(
    React.createElement(
      TooltipProvider,
      null,
      React.createElement(InboxCardRow, {
        item: props.item,
        itemState: props.itemState,
        locale: "zh-CN",
        t,
        archiving: props.archiving ?? false,
        isSelected: props.isSelected ?? false,
        isEntering: false,
        isPulsing: false,
        onSelect: noop,
        onPreloadItem: noop,
        onHoverDismissUnread: noop,
        onArchive: noop,
        onHandoff: noop,
        onTogglePin: noop,
      }),
    ),
  );
}

function findArticleElement(node: ReactNode): ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findArticleElement(child);
      if (found) return found;
    }
    return null;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (el.type === "article") return el;
  return findArticleElement(el.props?.children as ReactNode);
}

function renderCardArticleElement(props: {
  item: InboxItem;
  itemState: InboxItemState;
  archiving?: boolean;
  onPreloadItem?: (id: string) => void;
  onHoverDismissUnread?: (id: string) => void;
}) {
  const noop = () => {};
  const t = (key: string) => key;
  const renderFn = (InboxCardRow as unknown as { type: (p: Record<string, unknown>) => ReactNode }).type;
  let tree: ReactNode = null;
  function CaptureInboxCardRowTree() {
    tree = renderFn({
      item: props.item,
      itemState: props.itemState,
      locale: "zh-CN",
      t,
      archiving: props.archiving ?? false,
      isSelected: false,
      isEntering: false,
      isPulsing: false,
      onSelect: noop,
      onPreloadItem: props.onPreloadItem ?? noop,
      onHoverDismissUnread: props.onHoverDismissUnread ?? noop,
      onArchive: noop,
      onHandoff: noop,
      onTogglePin: noop,
    });
    return null;
  }
  renderToStaticMarkup(React.createElement(CaptureInboxCardRowTree));
  const article = findArticleElement(tree);
  assert.ok(article, "expected InboxCardRow to render an <article> element");
  return article;
}

describe("inboxRowState", () => {

});

describe("InboxCardRow unread indicator rendering", () => {

});

describe("InboxCardRow pull request inline status", () => {
  function makePrItem(
    overrides: Partial<InboxPullRequest>,
    itemOverrides: Partial<InboxItem> = {},
  ): InboxItem {
    return makeInboxItem({
      id: "pr-status-item",
      originKind: "connector",
      originRef: "github-pr",
      unread: false,
      state: "active",
      facts: {
        pullRequest: {
          repository: "acme/repo",
          number: 3486,
          title: "fix(thread,assistant): overlay published Router replies",
          state: "open",
          draft: false,
          authorLogin: "octocat",
          url: "https://github.com/acme/repo/pull/3486",
          ...overrides,
        },
      },
      ...itemOverrides,
    });
  }

});

describe("InboxCardRow hover-to-read interaction", () => {

});

describe("InboxService.markRead hover reuse", () => {
  it("optimistically marks the item read and deduplicates concurrent hover calls", async () => {
    const calls: Array<{ itemIds?: readonly string[]; groupKeys?: readonly string[] }> = [];
    let releaseRequest!: () => void;
    const requestGate = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });
    const service = new InboxService({
      markRead: async (input) => {
        calls.push(input);
        await requestGate;
      },
    } as never, {} as never);

    const item = makeInboxItem({ id: "svc-unread-1", unread: true, state: "active" });
    service.store.itemState = "active";
    service.store.phase = "ready";
    service.store.items = [item];

    const first = service.markRead(item.id);
    const second = service.markRead(item.id);

    assert.equal(service.store.items[0]?.unread, false);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], { itemIds: ["svc-unread-1"], groupKeys: undefined });

    releaseRequest();
    await Promise.all([first, second]);
    service.dispose();
  });

  it("ignores markRead on already-read items and passes groupKeys for grouped unread items", async () => {
    const calls: Array<{ itemIds?: readonly string[]; groupKeys?: readonly string[] }> = [];
    const service = new InboxService({
      markRead: async (input) => {
        calls.push(input);
      },
    } as never, {} as never);

    const readItem = makeInboxItem({ id: "svc-read-1", unread: false, state: "active" });
    const groupedUnread = makeInboxItem({
      id: "svc-grouped-1",
      unread: true,
      state: "active",
      group: {
        groupKey: "grp-hover-1",
        memberCount: 2,
        memberOrigins: ["gmail"],
        newestMemberAt: "2026-12-12T07:35:00Z",
      },
    });
    service.store.itemState = "active";
    service.store.phase = "ready";
    service.store.items = [readItem, groupedUnread];

    await service.markRead(readItem.id);
    assert.equal(calls.length, 0);

    await service.markRead(groupedUnread.id);
    assert.equal(service.store.items[1]?.unread, false);
    assert.deepEqual(calls, [{ itemIds: ["svc-grouped-1"], groupKeys: ["grp-hover-1"] }]);
    service.dispose();
  });
});

describe("InboxPanel real visibility gating", () => {

  it("reschedules deferred foreground tasks when timer elapses in background tab", async () => {
    const { scheduleDeferredWhenVisible } = await import("../../../shared/deferredForegroundTask.ts");
    const prevDoc = (globalThis as { document?: unknown }).document;
    const listeners = new Set<() => void>();
    const doc = {
      visibilityState: "hidden",
      addEventListener: (_event: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_event: string, fn: () => void) => listeners.delete(fn),
    };
    (globalThis as { document?: unknown }).document = doc;
    try {
      let ran = 0;
      const cancel = scheduleDeferredWhenVisible(10, () => {
        ran += 1;
      });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(ran, 0, "must not run while tab is hidden");
      assert.equal(listeners.size, 1, "must wait for visibilitychange back to visible");

      doc.visibilityState = "visible";
      for (const fn of [...listeners]) fn();
      assert.equal(ran, 1, "must execute once immediately on foreground return");
      assert.equal(listeners.size, 0, "must detach listener after executing");

      // Repeated visibility toggles must not re-fire a completed one-shot task.
      for (const fn of [...listeners]) fn();
      assert.equal(ran, 1);
      cancel();
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  it("resolves GitHub connection status before falling back to external navigation on immediate PR clicks", async () => {
    const { openPullRequestWithGitHubCheck } = await import("../../../shared/chat/MarkdownPullRequestContext.ts");

    // Case 1: idle -> immediately loads GitHub connection -> connected -> opens in-app drawer.
    let drawerOpened = 0;
    const externalOpened: string[] = [];
    let loadCalls = 0;
    const connectedComputers = {
      store: {
        githubConnection: {
          phase: "idle",
          connection: null as { status?: string } | null,
        },
      },
      loadGitHubConnection: async () => {
        loadCalls += 1;
        connectedComputers.store.githubConnection.phase = "ready";
        connectedComputers.store.githubConnection.connection = { status: "connected" };
      },
    };
    const intercepted1 = openPullRequestWithGitHubCheck({
      repository: "acme/repo",
      number: 42,
      tab: "summary",
      options: { externalUrl: "https://github.com/acme/repo/pull/42" },
      computers: connectedComputers,
      isStale: () => false,
      openInDrawer: () => { drawerOpened += 1; },
      openExternal: (url) => { externalOpened.push(url); },
    });
    assert.equal(intercepted1, true, "must prevent immediate external jump while status is idle");
    assert.equal(loadCalls, 1);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(drawerOpened, 1);
    assert.deepEqual(externalOpened, []);

    // Case 2: loading -> claims in-flight load -> disconnected -> falls back to external URL.
    let resolveLoading!: () => void;
    const loadingPromise = new Promise<void>((resolve) => { resolveLoading = resolve; });
    const disconnectedComputers = {
      store: {
        githubConnection: {
          phase: "loading",
          connection: null as { status?: string } | null,
        },
      },
      loadGitHubConnection: () => loadingPromise,
    };
    const intercepted2 = openPullRequestWithGitHubCheck({
      repository: "acme/repo",
      number: 99,
      tab: "files",
      options: { externalUrl: "https://github.com/acme/repo/pull/99/files" },
      computers: disconnectedComputers,
      isStale: () => false,
      openInDrawer: () => { drawerOpened += 1; },
      openExternal: (url) => { externalOpened.push(url); },
    });
    assert.equal(intercepted2, true);
    disconnectedComputers.store.githubConnection.phase = "ready";
    disconnectedComputers.store.githubConnection.connection = { status: "disconnected" };
    resolveLoading();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(drawerOpened, 1);
    assert.deepEqual(externalOpened, ["https://github.com/acme/repo/pull/99/files"]);

    // Case 3: already ready & disconnected -> returns false synchronously so native anchor opens directly.
    const intercepted3 = openPullRequestWithGitHubCheck({
      repository: "acme/repo",
      number: 100,
      tab: "summary",
      computers: disconnectedComputers,
      isStale: () => false,
      openInDrawer: () => { drawerOpened += 1; },
      openExternal: (url) => { externalOpened.push(url); },
    });
    assert.equal(intercepted3, false);
  });
});

describe("InboxEmptyState connect CTA gating", () => {
  const t = (key: string, params?: Record<string, string | number>) =>
    params?.names ? `${key}:${params.names}` : key;
  const noop = () => {};

  function renderEmpty(props: {
    connectedConnectors: readonly InboxConnectorStatus[];
    showConnectAction?: boolean;
  }): string {
    return renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(InboxEmptyState, {
          connectedConnectors: props.connectedConnectors,
          onOpenConnectors: noop,
          showConnectAction: props.showConnectAction,
          t,
        }),
      ),
    );
  }

});

describe("InboxPullRequestFooter loading stability", () => {
  const noop = () => {};
  const noopAsync = async () => {};
  const openPr: InboxPullRequest = {
    repository: "acme/repo",
    number: 42,
    state: "open",
    headBranch: "fix/footer",
    baseBranch: "main",
  };
  const readyDetail: InboxPullRequestDetail = {
    pullRequest: openPr,
    body: "",
    mergeable: "mergeable",
    reviewDecision: "approved",
    checks: [],
    activity: [],
    commits: [],
    headSha: "abc123",
    viewerCanMerge: true,
    viewerCanClose: true,
    viewerCanRevert: false,
    allowedMergeMethods: ["squash"],
    mergeStateStatus: "clean",
    autoMergeAllowed: false,
  };

  function renderFooter(options: {
    status: "loading" | "ready" | "error";
    rawPr?: InboxPullRequest;
    detail?: InboxPullRequestDetail;
    writing?: boolean;
  }): string {
    const rawPr = options.rawPr ?? openPr;
    return renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(InboxPullRequestFooter, {
          item: makeInboxItem({ facts: { pullRequest: rawPr } }),
          detail: options.detail,
          diagnostic: summarizePullRequestState(rawPr, options.detail),
          prUrl: "https://github.com/acme/repo/pull/42",
          requestKey: "pr-42",
          isArchived: false,
          writing: options.writing ?? false,
          status: options.status,
          onArchive: noop,
          onMerge: noopAsync,
          onDisableAutoMerge: noopAsync,
          onOpenRevertPullRequest: noop,
          onHandoffDefault: noop,
          defaultHandoffPreview: null,
          onHandoffResolveConflict: noop,
          onHandoffTroubleshootChecks: noop,
        }),
      ),
    );
  }

  it("offers primary auto-merge when checks are pending on an auto-merge-enabled repo, shows cancel when active, and disables blocked merge when repo disallows auto-merge", () => {
    const autoMergeOfferHtml = renderFooter({
      status: "ready",
      detail: {
        ...readyDetail,
        autoMergeAllowed: true,
        mergeStateStatus: "blocked",
        checks: [{ name: "ci", status: "pending" }],
      },
    });
    assert.match(autoMergeOfferHtml, /data-variant="outline"[^>]*dokod-inbox-pr-footer-secondary-btn/);
    assert.match(autoMergeOfferHtml, /dokod-inbox-pr-merge" data-variant="primary" data-mode="auto_merge"/);
    assert.match(autoMergeOfferHtml, /assistant\.inbox\.pullRequestDetail\.autoMerge/);
    assert.match(autoMergeOfferHtml, /assistant\.inbox\.pullRequestDetail\.checksPendingCount/);

    const autoMergeActiveHtml = renderFooter({
      status: "ready",
      detail: {
        ...readyDetail,
        autoMergeAllowed: true,
        mergeStateStatus: "blocked",
        checks: [{ name: "ci", status: "pending" }],
        autoMergeRequest: { mergeMethod: "squash", enabledAt: "2026-12-18T10:00:00Z", enabledBy: "alice" },
      },
    });
    assert.match(autoMergeActiveHtml, /dokod-inbox-pr-merge" data-variant="outline" data-mode="auto_merge_active"/);
    assert.match(autoMergeActiveHtml, /assistant\.inbox\.pullRequestDetail\.cancelAutoMerge/);

    const blockedNoAutoMergeHtml = renderFooter({
      status: "ready",
      detail: {
        ...readyDetail,
        autoMergeAllowed: false,
        mergeStateStatus: "blocked",
        checks: [{ name: "ci", status: "pending" }],
      },
    });
    assert.match(blockedNoAutoMergeHtml, /dokod-inbox-pr-merge" data-variant="outline" data-mode="merge"/);
    assert.match(blockedNoAutoMergeHtml, /disabled=""/);
    assert.match(blockedNoAutoMergeHtml, /assistant\.inbox\.pullRequestDetail\.checksPendingAutoMergeDisabled/);
  });

  it("offers immediate merge instead of auto-merge when only non-required checks are pending (unstable/clean) or branch is behind, and offers auto-merge for unknown pending", () => {
    const unstablePendingHtml = renderFooter({
      status: "ready",
      detail: {
        ...readyDetail,
        autoMergeAllowed: true,
        mergeStateStatus: "unstable",
        checks: [{ name: "Backend tests", status: "pending" }],
      },
    });
    assert.match(unstablePendingHtml, /data-variant="default"[^>]*>.*assistant\.inbox\.handoffAction/);
    assert.match(unstablePendingHtml, /dokod-inbox-pr-merge" data-variant="outline" data-mode="merge"/);
    assert.doesNotMatch(unstablePendingHtml, /disabled=""/);
    assert.match(unstablePendingHtml, /assistant\.inbox\.pullRequestDetail\.checksPendingCount/);

    const cleanPendingHtml = renderFooter({
      status: "ready",
      detail: {
        ...readyDetail,
        autoMergeAllowed: true,
        mergeStateStatus: "clean",
        checks: [{ name: "optional", status: "pending" }],
      },
    });
    assert.match(cleanPendingHtml, /dokod-inbox-pr-merge" data-variant="outline" data-mode="merge"/);

    const behindMergeHtml = renderFooter({
      status: "ready",
      detail: {
        ...readyDetail,
        autoMergeAllowed: true,
        mergeStateStatus: "behind",
        checks: [{ name: "ci", status: "pending" }],
      },
    });
    assert.match(behindMergeHtml, /dokod-inbox-pr-merge" data-variant="outline" data-mode="merge"/);

    const unknownPendingAutoMergeHtml = renderFooter({
      status: "ready",
      detail: {
        ...readyDetail,
        autoMergeAllowed: true,
        mergeStateStatus: "unknown",
        checks: [{ name: "ci", status: "pending" }],
      },
    });
    assert.match(unknownPendingAutoMergeHtml, /dokod-inbox-pr-merge" data-variant="primary" data-mode="auto_merge"/);

    const changesRequestedHtml = renderFooter({
      status: "ready",
      detail: {
        ...readyDetail,
        autoMergeAllowed: true,
        mergeStateStatus: "blocked",
        reviewDecision: "changes_requested",
        checks: [{ name: "ci", status: "pending" }],
      },
    });
    assert.match(changesRequestedHtml, /dokod-inbox-pr-merge" data-variant="outline" data-mode="merge"/);
    assert.match(changesRequestedHtml, /assistant\.inbox\.cards\.pullRequest\.badges\.changesRequested/);
  });

  it("renders handoff only for draft, conflict, error, and terminal states", () => {
    const draftPr: InboxPullRequest = { ...openPr, draft: true };
    const draftHtml = renderFooter({
      status: "ready",
      rawPr: draftPr,
      detail: { ...readyDetail, pullRequest: draftPr },
    });
    assert.match(draftHtml, /data-variant="default"[^>]*>.*assistant\.inbox\.handoffAction/);
    assert.doesNotMatch(draftHtml, /dokod-inbox-pr-merge/);

    const conflictHtml = renderFooter({
      status: "ready",
      detail: { ...readyDetail, mergeable: "conflicting" },
    });
    assert.match(conflictHtml, /data-variant="default"[^>]*>.*handoffResolveConflict/);
    assert.doesNotMatch(conflictHtml, /dokod-inbox-pr-merge/);

    const errorHtml = renderFooter({ status: "error" });
    assert.match(errorHtml, /data-variant="default"[^>]*>.*assistant\.inbox\.handoffAction/);
    assert.doesNotMatch(errorHtml, /dokod-inbox-pr-merge/);

    const mergedHtml = renderFooter({
      status: "loading",
      rawPr: { ...openPr, state: "closed", merged: true },
    });
    assert.match(mergedHtml, /data-variant="outline"[^>]*>.*assistant\.inbox\.handoffAction/);
    assert.match(mergedHtml, /assistant\.inbox\.pullRequestDetail\.autoArchived/);
    assert.doesNotMatch(mergedHtml, /dokod-inbox-pr-merge/);

    const closedHtml = renderFooter({
      status: "loading",
      rawPr: { ...openPr, state: "closed", merged: false },
    });
    assert.match(closedHtml, /data-variant="outline"[^>]*>.*assistant\.inbox\.handoffAction/);
    assert.doesNotMatch(closedHtml, /dokod-inbox-pr-merge/);
  });
});

describe("createInboxRealtimeSyncController", () => {
  it("records dirty during hidden browser tab, collapsed right rail, and off-Home windows and flushes one pure snapshot reload upon return", () => {
    let reloads = 0;
    const controller = createInboxRealtimeSyncController({
      onReloadSnapshot: () => {
        reloads += 1;
      },
      initialVisibility: {
        homeVisible: true,
        panelVisible: true,
        inboxVisible: false,
        documentVisible: true,
      },
    });

    // 1. Live hint while on Tasks tab and visible reloads snapshot immediately.
    controller.onRealtimeHint();
    assert.equal(reloads, 1);
    assert.equal(controller.isDirty(), false);

    // 2. Hints arriving while browser tab is hidden mark dirty without reloading,
    // then coalesce into one snapshot reload when document becomes visible again.
    controller.setVisibility({
      homeVisible: true,
      panelVisible: true,
      inboxVisible: false,
      documentVisible: false,
    });
    controller.onRealtimeHint();
    controller.onRealtimeHint();
    assert.equal(reloads, 1);
    assert.equal(controller.isDirty(), true);

    controller.setVisibility({
      homeVisible: true,
      panelVisible: true,
      inboxVisible: false,
      documentVisible: true,
    });
    assert.equal(reloads, 2);
    assert.equal(controller.isDirty(), false);

    // 3. Hints arriving while right rail is collapsed mark dirty and flush once on expand.
    controller.setVisibility({
      homeVisible: true,
      panelVisible: false,
      inboxVisible: false,
      documentVisible: true,
    });
    controller.onRealtimeHint();
    assert.equal(reloads, 2);
    assert.equal(controller.isDirty(), true);

    controller.setVisibility({
      homeVisible: true,
      panelVisible: true,
      inboxVisible: false,
      documentVisible: true,
    });
    assert.equal(reloads, 3);
    assert.equal(controller.isDirty(), false);

    // 4. Hints arriving while off-Home mark dirty and flush once upon returning to Home on Tasks tab.
    controller.setVisibility({
      homeVisible: false,
      panelVisible: true,
      inboxVisible: false,
      documentVisible: true,
    });
    controller.onRealtimeHint();
    assert.equal(reloads, 3);
    assert.equal(controller.isDirty(), true);

    controller.setVisibility({
      homeVisible: true,
      panelVisible: true,
      inboxVisible: false,
      documentVisible: true,
    });
    assert.equal(reloads, 4);
    assert.equal(controller.isDirty(), false);

    // 5. Returning visible directly onto the Inbox tab clears dirty without duplicating watchVisible().
    controller.setVisibility({
      homeVisible: true,
      panelVisible: false,
      inboxVisible: false,
      documentVisible: true,
    });
    controller.onRealtimeHint();
    assert.equal(controller.isDirty(), true);
    controller.setVisibility({
      homeVisible: true,
      panelVisible: true,
      inboxVisible: true,
      documentVisible: true,
    });
    assert.equal(reloads, 4);
    assert.equal(controller.isDirty(), false);

    // 6. If visibility hides before a debounced reload executes, markDirty() re-arms dirty
    // so returning visible later flushes once.
    controller.setVisibility({
      homeVisible: true,
      panelVisible: true,
      inboxVisible: false,
      documentVisible: false,
    });
    assert.equal(controller.canReloadNow(), false);
    controller.markDirty();
    assert.equal(controller.isDirty(), true);
    controller.setVisibility({
      homeVisible: true,
      panelVisible: true,
      inboxVisible: false,
      documentVisible: true,
    });
    assert.equal(reloads, 5);
    assert.equal(controller.isDirty(), false);
  });
});

it("windows inbox blocks, retains focus and resets after collapse or a short list", async t => {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM('<div class="dokod-assistant-inbox-sections"></div>');
  const rail = dom.window.document.querySelector("div")!;
  let report: IntersectionObserverCallback;
  let measure: ResizeObserverCallback;
  const globals = {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    IntersectionObserver: class {
      constructor(callback: IntersectionObserverCallback) { report = callback; }
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      constructor(callback: ResizeObserverCallback) { measure = callback; }
      observe() {}
      disconnect() {}
    },
  };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis, globals);
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(rail);
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const key of Object.keys(globals)) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const items = Array.from({ length: 64 }, (_, i) => makeInboxItem({ id: String(i) }));
  let renders = 0;
  const renderCard = (item: InboxItem) => {
    renders++;
    return React.createElement("div", { key: item.id, "data-item": item.id });
  };
  const render = async (visible: boolean, length = 64, focusedId = "", selectedId: string | null = null) => {
    await React.act(async () => root.render(React.createElement(InboxRows, {
      items: items.slice(0, length), renderCard, visible, selectedId, focusedId,
    })));
  };
  const card = (id: number) => rail.querySelector(`[data-item="${id}"]`);
  const scrollToEnd = async () => {
    const blocks = Array.from(rail.querySelectorAll("[data-block]"));
    const lastBlock = blocks.at(-1);
    const entries = blocks.map(target => ({
      target, isIntersecting: target === lastBlock,
    }));
    await React.act(async () => report(entries as IntersectionObserverEntry[], {} as IntersectionObserver));
  };
  await render(true);
  assert.ok(card(0));
  assert.equal(card(63), null);
  const firstBlock = card(0)!.parentElement!;
  measure([{ target: firstBlock, contentRect: { height: 612 } }] as ResizeObserverEntry[], {} as ResizeObserver);
  await scrollToEnd();
  assert.ok(card(63));
  assert.equal(card(0), null);
  assert.equal(firstBlock.style.height, "612px");
  const previous = renders;
  await scrollToEnd();
  assert.equal(renders, previous);
  await render(true, 64, "2", "32");
  assert.ok(card(2) && card(32) && card(63));
  await render(false);
  await render(true);
  assert.ok(card(0));
  assert.equal(card(63), null);
  await scrollToEnd();
  await render(true, 5);
  assert.equal(rail.querySelectorAll("[data-item]").length, 5);
  await render(true);
  assert.ok(card(0));
  assert.equal(card(63), null);
});

describe("Inbox Feishu and Lark connector origins", () => {
});
