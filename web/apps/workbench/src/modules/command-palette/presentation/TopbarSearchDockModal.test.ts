import { registerWorkbenchError } from "../../../../scripts/resolveWorkbenchError.mjs";
import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("<!doctype html><body><div class='dokod-workbench'></div></body>", {
  pretendToBeVisual: true,
  url: "https://dokod.ai/workbench/",
});
for (const key of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLButtonElement",
  "Element",
  "Node",
  "Event",
  "KeyboardEvent",
  "MouseEvent",
  "PointerEvent",
  "MutationObserver",
  "getComputedStyle",
  "CSS",
] as const) {
  if (key in window) {
    Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
  }
}
if (!globalThis.CSS) {
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: { escape: (v: string) => v.replace(/["\\]/g, "\\$&") },
  });
}
window.matchMedia = ((query: string) => ({
  matches: query.includes("prefers-reduced-motion")
    ? Boolean((globalThis as Record<string, unknown>).__paletteTestReducedMotion)
    : query.includes("min-width: 900px"),
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
window.Element.prototype.scrollIntoView = () => {};
const resizeObserverCallbacks = new Set<() => void>();
window.ResizeObserver = class {
  private readonly cb: () => void;
  constructor(cb: () => void) {
    this.cb = cb;
    resizeObserverCallbacks.add(cb);
  }
  observe() {}
  disconnect() {
    resizeObserverCallbacks.delete(this.cb);
  }
} as unknown as typeof ResizeObserver;
function flushResizeObservers() {
  for (const cb of [...resizeObserverCallbacks]) {
    cb();
  }
}
Object.assign(globalThis, {
  ResizeObserver: window.ResizeObserver,
  requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  IS_REACT_ACT_ENVIRONMENT: true,
});

const UI_STUB = `const h = globalThis.__paletteTestCreateElement;
export const isDocumentDarkTheme = () => false;
export const DropdownMenuItem = () => null;
export const CloudLinedIcon = () => null;
export const CheckIcon = () => null;
export const bootstrapArtifactIconUrls = {};
export const MentionPill = ({ children }) => children ?? null;
export const DokodMotionProvider = ({ children }) => children;
export const AnimatePresence = ({ children }) => children;
export const DOKOD_EASE = { out: [0.23, 1, 0.32, 1] };
export const useReducedMotion = () => Boolean(globalThis.__paletteTestReducedMotion);
export const prefersReducedMotion = () => Boolean(globalThis.__paletteTestReducedMotion);
export const motion = {
  div: ({ initial, animate, exit, transition, ...rest }) => h("div", rest),
};
export const isImeKeyboardEvent = (e) => Boolean(e?.isComposing || e?.keyCode === 229);
export const cn = (...parts) => parts.flat().filter(Boolean).join(" ");
export const playUiSound = () => {};
export const toast = Object.assign(() => {}, { error: () => {} });
export const QuickTooltip = ({ children }) => children;
export const Input = (props) => h("input", props);
export const Button = ({ variant, size, ...props }) => h("button", props);
export const BareIconButton = ({ size, sound, ...props }) => h("button", props);
export const Badge = ({ variant, size, children, ...props }) => h("span", { ...props, "data-slot": "badge", "data-variant": variant, "data-size": size }, children);
export const StatusBadge = ({ tone, size, label, ...props }) => h("span", { ...props, "data-slot": "status-badge", "data-tone": tone }, label);
export const StatusDot = ({ tone, size, title, ...props }) => h("span", { ...props, "data-slot": "status-dot", "data-tone": tone, "data-size": size, title });
export const RollingNumber = ({ value }) => String(value);
export const Spinner = ({ title }) => h("span", { role: "status" }, title ?? "loading");
export const Empty = ({ children, ...props }) => h("div", props, children);
export const EmptyDescription = ({ children }) => h("p", null, children);
const Icon = () => null;
export const CpuLinedIcon = ({ size }) => h("svg", { "data-icon": "cpu", "data-size": size, "aria-hidden": true });
export const LayersLinedIcon = ({ size }) => h("svg", { "data-icon": "layers", "data-size": size, "aria-hidden": true });
export const AskLinedIcon = Icon;
export const KeyboardIcon = Icon;
export const MicIcon = Icon;
export const PaletteLinedIcon = Icon;
export const RefreshIcon = Icon;
export const SettingsIcon = Icon;
export const SlashSquareLinedIcon = ({ size }) => h("svg", { "data-icon": "slash-square", "data-size": size, "aria-hidden": true });
export const LocalRuntimeLinedIcon = Icon;
export const CloudRuntimeLinedIcon = Icon;
export const CodeXmlIcon = Icon;
export const ConnectorLinedIcon = Icon;
export const GitBranchIcon = Icon;
export const GitHubBrandIcon = Icon;
export const GitMergeIcon = Icon;
export const GitPullRequestClosedIcon = Icon;
export const GitPullRequestDraftIcon = Icon;
export const GitPullRequestIcon = Icon;
export const LarkBrandIcon = Icon;
export const LocateCrosshairLinedIcon = Icon;
export const OpenLinkLinedIcon = Icon;
export const DiscordColorBrandIcon = Icon;
export const SlackBrandIcon = Icon;
export const TaskIcon = ({ size }) => h("svg", { "data-icon": "task", "data-size": size, "aria-hidden": true });
export const TelegramBrandIcon = Icon;
export const WebIcon = Icon;
export const ArchiveBoxLinedIcon = ({ size }) => h("svg", { "data-icon": "archive-box", "data-size": size, "aria-hidden": true });
export const ArchiveRestoreLinedIcon = Icon;
export const ArrowLeftIcon = Icon;
export const ArrowRightIcon = Icon;
export const GripVerticalIcon = Icon;
export const ChevronDownIcon = Icon;
export const CloseIcon = Icon;
export const DownloadIcon = Icon;
export const FileCodeIcon = Icon;
export const FileIcon = Icon;
export const FileTextIcon = Icon;
export const GridLeftLinedIcon = Icon;
export const DollarLinedIcon = Icon;
export const GaugeLinedIcon = Icon;
export const SparklesLinedIcon = Icon;
export const ImageFileIcon = Icon;
export const LinkIcon = Icon;
export const MessageSquareTextIcon = Icon;
export const RecentLinedIcon = Icon;
export const SearchIcon = Icon;
export const SendToChatLinedIcon = Icon;
export const SlidersLinedIcon = Icon;
export const ViewGridLinedIcon = Icon;
export const WarningLinedIcon = Icon;`;

const I18N_STUB = `const t = (key) => key;
export { t };
export function useDokodI18n() { return { t, locale: "en" }; }
export async function ensureI18nNamespaces() {}
export function formatLocaleNumber(v) { return String(v); }
export function formatLocaleDateTime(v) { return String(v ?? ""); }`;

const THREAD_PREVIEW_STUB = `const h = globalThis.__paletteTestCreateElement;
export function ThreadPreviewPane({ onBeforeRetry, fallbackTitle, mainRouterConversationId }) {
  const palette = globalThis.__paletteTestActivePalette;
  const phase = palette?.store?.preview?.phase;
  if (phase === "error") {
    return h(
      "section",
      {
        "data-testid": "palette-thread-preview",
        "data-fallback-title": fallbackTitle ?? "",
        "data-main-router-id": mainRouterConversationId ?? "",
      },
      h(
        "div",
        { role: "alert" },
        h(
          "button",
          {
            type: "button",
            "data-palette-action-btn": "",
            onClick: () => {
              onBeforeRetry?.();
              palette.retryPreview();
            },
          },
          "Retry",
        ),
      ),
    );
  }
  return h(
    "section",
    {
      "data-testid": "palette-thread-preview",
      "data-fallback-title": fallbackTitle ?? "",
      "data-main-router-id": mainRouterConversationId ?? "",
    },
    "Thread Preview",
  );
}`;

const NAV_STUB = `const Icon = () => null;
export const workbenchSurfaceGlyphs = {
  home: Icon,
  channels: Icon,
  connectors: Icon,
  computers: Icon,
  workspaces: Icon,
  automations: Icon,
  assets: Icon,
  usage: Icon,
};`;

const QUICK_TOOLTIP_STUB = `export const QuickTooltip = ({ children }) => children;`;
const ARCHIVE_ICON_STUB = `export const DokoSettingsIcon = () => null;
export const ArchiveHistoryIcon = () => null;`;

const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
) as typeof import("esbuild");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css")) {
      return { url: "data:text/javascript,", shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/underline-tabs") {
      const realTabsUrl = new URL(
        "../../../../../../packages/ui-system/src/components/underline-tabs/underline-tabs.tsx",
        import.meta.url,
      );
      return { url: realTabsUrl.href, shortCircuit: true };
    }
    if (
      (specifier.startsWith("@dokod/ui-system/") && specifier !== "@dokod/ui-system/hover-timing") ||
      specifier.startsWith("#icons/") ||
      specifier.startsWith("#components/") ||
      specifier.startsWith("#lib/") ||
      specifier === "#sound"
    ) {
      return { url: `data:text/javascript,${encodeURIComponent(UI_STUB)}`, shortCircuit: true };
    }
    if (specifier === "../../../i18n" || specifier.endsWith("/i18n")) {
      return { url: `data:text/javascript,${encodeURIComponent(I18N_STUB)}`, shortCircuit: true };
    }
    if (specifier === "./ThreadPreviewPane") {
      return { url: `data:text/javascript,${encodeURIComponent(THREAD_PREVIEW_STUB)}`, shortCircuit: true };
    }
    if (specifier === "../../agent/presentation/WorkbenchNavigation") {
      return { url: `data:text/javascript,${encodeURIComponent(NAV_STUB)}`, shortCircuit: true };
    }
    if (specifier === "../../../shared/QuickTooltip") {
      return { url: `data:text/javascript,${encodeURIComponent(QUICK_TOOLTIP_STUB)}`, shortCircuit: true };
    }
    if (specifier === "../../../shared/WorkbenchSurfaceIcons") {
      return { url: `data:text/javascript,${encodeURIComponent(ARCHIVE_ICON_STUB)}`, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const ext of [".tsx", ".ts", "/index.tsx", "/index.ts"]) {
        const candidate = `${base.href}${ext}`;
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const source = readFileSync(fileURLToPath(url), "utf8");
      const { code } = esbuild.transformSync(source, {
        loader: "tsx",
        jsx: "automatic",
        format: "esm",
        sourcefile: fileURLToPath(url),
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
registerWorkbenchError();

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { proxy } = await import("valtio");
const { IInstantiationService, InstantiationContext, ServiceRegistry } = await import("@dokod/infra/di");
(globalThis as Record<string, unknown>).__paletteTestCreateElement = React.createElement;

const { IAgentWorkbench } = await import("../../agent/contract.ts");
const { IComputers } = await import("../../computers/contract.ts");
const { IAssistantArchivedHistory, IAssistantService } = await import("../../assistant/contract.ts");
const { ICompanionSidebar } = await import("../../companion-sidebar/contract.ts");
const { IDriveItemViewer, IDriveSaves } = await import("../../drive/contract.ts");
const { IWebPreview } = await import("../../web-preview/contract.ts");
const { IWorkspaceCatalog } = await import("../../workspaces/contract.ts");
const { MarkdownPullRequestContext } = await import("../../../shared/chat/MarkdownPullRequestContext.ts");
const { CommandPalette } = await import("../application/commandPaletteService.ts");
const { ICommandPalette } = await import("../contract.ts");
const { ShortcutProvider } = await import("../../../shared/useShortcuts.ts");
const { TopbarSearchModalHost } = await import("./TopbarSearchDock.tsx");
const { TopbarSearchDockModal } = await import("./TopbarSearchDockModal.tsx");

function buildHarness(options?: {
  readonly emptyTasks?: boolean;
  readonly failPreviewOnce?: boolean;
  readonly failSourcesOnce?: boolean;
  readonly onSearchThreads?: (
    text: string,
    cursor?: string,
    status?: "open" | "closed",
  ) => Promise<{ hits: unknown[]; truncated: boolean; nextCursor?: string }>;
  readonly onSearchOutputs?: (
    text: string,
    signal: AbortSignal,
    cursor?: string,
  ) => Promise<{ items: unknown[]; nextCursor?: string }>;
  readonly onSearchSources?: (
    query: string,
    signal: AbortSignal,
    cursor?: string,
  ) => Promise<{ readonly items: readonly unknown[]; readonly total: number; readonly nextCursor?: string }>;
}) {
  const openedTasks: string[] = [];
  const openedSurfaces: string[] = [];
  const openedRouters: Array<{ threadId: string; messageId?: string; runId?: string }> = [];
  const locatedConversations: Array<{
    routerConversationId?: string;
    taskThreadId?: string;
    runId?: string;
  }> = [];
  const openedPullRequests: Array<{ repo: string; num: number }> = [];
  const openedAttachments: string[] = [];
  const outputsQueries: string[] = [];
  let outputsCalls = 0;

  const defaultOutputs = [
    {
      id: "pr:acme/repo#2620",
      kind: "pull_request",
      title: "Cmd+K UI System Tabs",
      timestampMs: Date.parse("2026-12-16T10:00:00Z"),
      threadId: "task-1",
      threadOrigin: "task",
      taskTitle: "Refactor Cmd+K Tabs",
      pullRequest: {
        repository: "acme/repo",
        number: 2620,
        url: "https://github.com/acme/repo/pull/2620",
        title: "Cmd+K UI System Tabs",
        state: "TASK_PULL_REQUEST_STATE_OPEN",
        draft: false,
        additions: 220,
        deletions: 40,
        linkedAt: "2026-12-16T10:00:00Z",
      },
    },
    {
      id: "artifact:att-report-html",
      kind: "published_file",
      title: "hero-report.html",
      timestampMs: Date.parse("2026-12-16T09:45:00Z"),
      threadId: "rc-landing",
      threadOrigin: "router",
      taskTitle: "Landing Project",
      runId: "run-landing-42",
      publishedFile: {
        attachmentId: "att-report-html",
        mimeType: "text/html",
        sizeBytes: "4096",
      },
    },
  ];

  const sourceCalls: Array<{ query: string; signal: AbortSignal }> = [];
  const defaultSourceItems = [
    {
      id: "workspace:ws-cloud",
      kind: "workspace" as const,
      name: "Cloud Host Alpha",
      status: "ready",
      live: true,
      workspace: {
        workspaceId: "ws-cloud",
        kind: "cloud",
        platform: "linux",
        defaultDirectory: "/workspace/cloud",
        cpuCount: 4,
        memoryMib: 8192,
        diskMib: 40960,
      },
    },
    {
      id: "workspace:ws-local",
      kind: "workspace" as const,
      name: "MacBook Pro Local",
      status: "paused",
      live: false,
      workspace: {
        workspaceId: "ws-local",
        kind: "local",
        platform: "macos",
        defaultDirectory: "/Users/dev/code/cloud",
        cpuCount: 0,
        memoryMib: 0,
        diskMib: 0,
      },
    },
    {
      id: "connector:github",
      kind: "connector" as const,
      name: "GitHub",
      status: "connected",
      live: true,
      connector: {
        key: "github",
        description: "GitHub repositories",
        authorizationKind: "github_connection",
        accountLabel: "octocat",
        connectedAccounts: 1,
        scopeCount: 1,
      },
    },
    {
      id: "channel:feishu",
      kind: "channel" as const,
      name: "Feishu",
      status: "disconnected",
      live: false,
      channel: {
        brand: "feishu",
        channel: "feishu",
        displayName: "Feishu",
      },
    },
    {
      id: "repository:ws-local:/Users/dev/code/acme/landing:feat/hero",
      kind: "repository" as const,
      name: "acme/landing",
      status: "paused",
      live: false,
      repository: {
        workspaceId: "ws-local",
        workspaceName: "MacBook Pro Local",
        workspaceStatus: "paused",
        repoRoot: "/Users/dev/code/acme/landing",
        branch: "feat/hero",
        headOid: "deadbeef123",
        branchAdditions: 0,
        branchDeletions: 0,
        observedAtMs: 1700000000000,
      },
    },
  ];

  const threadA = {
    id: "task-1",
    title: "Refactor Cmd+K Tabs",
    status: "active",
    agentKey: "codex",
    agentComputerId: "computer-1",
    workspaceComputerId: "ws-cloud",
    createdAt: "2026-12-16T09:00:00Z",
    updatedAt: "2026-12-16T10:00:00Z",
    progress: { runId: "run-1", lastActivityAt: "2026-12-16T10:00:00Z" },
    pullRequests: [
      {
        repository: "acme/repo",
        number: 2620,
        url: "https://github.com/acme/repo/pull/2620",
        title: "Cmd+K UI System Tabs",
        state: "TASK_PULL_REQUEST_STATE_OPEN",
        draft: false,
        additions: 220,
        deletions: 40,
        linkedAt: "2026-12-16T10:00:00Z",
      },
    ],
  };

  const threadB = {
    id: "task-other",
    title: "Landing Hero Export",
    status: "active",
    agentKey: "codex",
    agentComputerId: "computer-1",
    workspaceComputerId: "ws-local",
    createdAt: "2026-12-16T08:00:00Z",
    updatedAt: "2026-12-16T09:30:00Z",
    progress: { runId: "run-other", lastActivityAt: "2026-12-16T09:30:00Z" },
    gitSummary: {
      repoRoot: "/Users/dev/code/acme/landing",
      branch: "feat/hero",
      headOid: "deadbeef123",
    },
    preview: {
      currentRun: {
        runId: "run-other",
      },
      files: [
        {
          attachmentId: "att-report-html",
          name: "hero-report.html",
          mimeType: "text/html",
          runId: "run-other",
        },
      ],
    },
  };

  const recentList = options?.emptyTasks ? [] : [threadA, threadB];
  const computerDirectory = {
    store: proxy({
      directory: {
        phase: "ready",
        synced: true,
        refreshing: false,
        error: "",
        computers: [
          {
            computerId: "ws-cloud",
            name: "Cloud Computer Alpha",
            kind: "cloud",
            status: "ready",
            platform: "linux",
            defaultCwd: "/workspace/cloud",
            cpuCount: 4,
            memoryMib: 8192,
            diskMib: 40960,
          },
          {
            computerId: "ws-local",
            name: "MacBook Pro Local",
            kind: "local",
            status: "paused",
            platform: "macos",
            defaultCwd: "/Users/dev/code/cloud",
          },
        ],
      },
      listed: { revision: 1, metrics: {} },
      activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
    }),
    load: async () => {},
    refresh: async () => {},
  };

  const workbench = {
    computers: computerDirectory,
    store: proxy({
      surface: "home",
      threadsById: options?.emptyTasks ? {} : { [threadA.id]: threadA, [threadB.id]: threadB },
    }),
    taskProgress: {
      store: proxy({
        sections: {
          active: { ids: options?.emptyTasks ? [] : [threadA.id] },
          completed: { ids: options?.emptyTasks ? [] : [threadB.id] },
        },
      }),
    },
    previewAttachments: {
      peekContent: () => undefined,
    },
    peekThread: (id: string) => recentList.find((item) => item.id === id),
    openById: async (id: string) => {
      openedTasks.push(id);
    },
  };

  const workspaces = {
    store: proxy({ cardMetrics: {} }),
  };

  const computers = {
    store: proxy({
      accountConnectors: { phase: "ready", refreshing: false, error: "", items: [] },
      githubConnection: {
        phase: "ready",
        error: "",
        connection: {
          userId: "gh-1",
          status: "connected",
          login: "octocat",
          enabled: true,
          manageUrl: "",
          scopes: ["repo"],
          revision: "1",
        },
      },
      authorizations: {},
    }),
    loadAccountConnectors: async () => {},
    loadGitHubConnection: async () => {},
  };

  const activeThreadStore = proxy({
    thread: { id: "rc-main", title: "Main chat", workspaceComputerId: "ws-cloud", cwd: "/workspace/cloud" },
    messages: [],
    conversationRuns: [],
  });
  const otherThreadStore = proxy({
    thread: { id: "rc-landing", title: "Landing Project" },
    messages: [
      {
        id: "msg-landing-42",
        threadId: "rc-landing",
        runId: "run-landing-42",
        role: "assistant",
        kind: "text",
        status: "completed",
        occurredAtUnixMs: String(Date.parse("2026-12-16T09:45:00Z")),
        textBody: {
          text: "Ready: [hero-report.html](mention://artifact/att-report-html?scopeId=dokod&render=inline&mime=text%2Fhtml)",
        },
      },
    ],
    conversationRuns: [],
  });

  const assistantSvc = {
    store: proxy({
      selectedRouterConversationId: "rc-main",
      agent: {
        mainRouterConversationId: "rc-main",
        routers: [
          { routerConversationId: "rc-main", title: "Main chat", status: "active" },
          { routerConversationId: "rc-landing", title: "Landing Project", status: "active" },
        ],
        bindings: [],
      },
      routerViews: {
        "rc-main": {
          replies: [],
          handoffs: [{ taskThreadId: "task-1", title: "Refactor Cmd+K Tabs", updatedAt: "2026-12-16T10:00:00Z" }],
          runLinks: [],
        },
        "rc-landing": { replies: [], handoffs: [{ taskThreadId: "task-other", title: "Landing Hero Export", updatedAt: "2026-12-16T09:45:00Z" }], runLinks: [] },
      },
      replies: [],
      toolSettledRunIds: [],
    }),
    handoffs: { store: proxy({ handoffs: [], runLinks: [] }) },
    thread: {
      store: activeThreadStore,
      historicalAttachments: { store: proxy({ items: {} }) },
      runOutputs: {
        subscribe: () => () => {},
        watch: () => () => {},
        file: () => null,
      },
    },
    routerResources: (id: string) =>
      id === "rc-landing"
        ? {
            thread: {
              store: otherThreadStore,
              historicalAttachments: { store: proxy({ items: {} }) },
              runOutputs: { file: () => null },
            },
          }
        : null,
  };

  let previewAttempts = 0;
  const threadSearchCalls: Array<{ query: string; status: "open" | "closed" }> = [];
  let sourceAttempts = 0;
  const palette = new CommandPalette(
    workbench as never,
    {
      threads: async (text: string, _includeRouter: boolean, status: "open" | "closed", _signal: AbortSignal, cursor?: string) => {
        threadSearchCalls.push({ query: text, status });
        if (options?.onSearchThreads) return options.onSearchThreads(text, cursor, status);
        if (status === "closed") {
          return {
            hits: [
              ...archivedHistoryState.tasks.items.map((item) => ({
                threadId: item.id,
                title: item.title,
                threadOrigin: "task",
                matchKind: "title" as const,
                createdAtMs: Date.parse(item.createdAt) || 0,
              })),
              ...archivedHistoryState.projects.items.map((item) => ({
                threadId: item.routerConversationId,
                title: item.title,
                threadOrigin: "router",
                matchKind: "title" as const,
                createdAtMs: Date.parse(item.updatedAt) || 0,
              })),
            ],
            truncated: false,
          };
        }
        if (text === "" && !options?.emptyTasks) {
          return {
            hits: [threadA, threadB].map(item => ({
              threadId: item.id,
              title: item.title,
              threadOrigin: item.origin,
              matchKind: "title" as const,
              createdAtMs: Date.parse(item.createdAt) || 0,
            })),
            truncated: false,
          };
        }
        return { hits: [], truncated: false };
      },
      outputs: async (text: string, signal: AbortSignal, cursor?: string) => {
        outputsCalls += 1;
        outputsQueries.push(text);
        return options?.onSearchOutputs ? options.onSearchOutputs(text, signal, cursor) : { items: defaultOutputs };
      },
      sources: async (query: string, signal: AbortSignal, cursor?: string) => {
        sourceCalls.push({ query, signal });
        sourceAttempts += 1;
        if (options?.onSearchSources) return options.onSearchSources(query, signal, cursor);
        if (options?.failSourcesOnce && sourceAttempts === 1) {
          throw new Error("sources network failure");
        }
        const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const filtered = tokens.length
          ? defaultSourceItems.filter((item) => {
              const haystack = `${item.name} ${item.id} ${item.kind} ${item.status}`.toLowerCase();
              return tokens.every((token) => haystack.includes(token));
            })
          : defaultSourceItems;
        return { items: filtered, total: filtered.length };
      },
      preview: async () => {
        previewAttempts += 1;
        if (options?.failPreviewOnce && previewAttempts === 1) {
          throw new Error("preview network failure");
        }
        return { thread: threadA, messages: [], runs: [], changeCursor: "1" };
      },
    } as never,
    {
      openFile: () => {},
      openSurface: (surface: string) => {
        openedSurfaces.push(surface);
      },
      openRouterThread: (
        threadId: string,
        options?: { readonly messageId?: string; readonly runId?: string },
      ) => {
        openedRouters.push({ threadId, messageId: options?.messageId, runId: options?.runId });
        return true;
      },
      locateConversation: (target: {
        routerConversationId?: string;
        taskThreadId?: string;
        runId?: string;
      }) => {
        locatedConversations.push(target);
      },
    } as never,
  );

  const rootRegistry = new ServiceRegistry();
  rootRegistry.registerInstance(IAgentWorkbench, workbench as never);
  rootRegistry.registerInstance(IWorkspaceCatalog, workspaces as never);
  rootRegistry.registerInstance(IComputers, computers as never);
  rootRegistry.registerInstance(ICompanionSidebar, { store: proxy({ scopeKey: "home:rc-main" }) } as never);
  rootRegistry.registerInstance(IDriveSaves, { store: proxy({}) } as never);
  rootRegistry.registerInstance(IDriveItemViewer, {
    openById: () => {},
    openAttachment: (input: { attachmentId: string }) => {
      openedAttachments.push(input.attachmentId);
    },
  } as never);
  rootRegistry.registerInstance(IWebPreview, {
    openAttachment: (input: { attachmentId: string }) => {
      openedAttachments.push(`html:${input.attachmentId}`);
    },
    open: () => null,
  } as never);
  rootRegistry.registerInstance(ICommandPalette, palette as never);

  const assistantRegistry = new ServiceRegistry();
  assistantRegistry.registerInstance(IAssistantService, assistantSvc as never);

  const rootContainer = {
    invokeFunction: <T>(fn: (accessor: { get<S>(id: unknown): S }) => T) =>
      fn({
        get: <S>(id: unknown) => {
          if (id === IInstantiationService) return rootContainer as unknown as S;
          const map = new Map<unknown, unknown>([
            [IAgentWorkbench, workbench],
            [IWorkspaceCatalog, workspaces],
            [IComputers, computers],
            [ICompanionSidebar, { store: proxy({ scopeKey: "home:rc-main" }) }],
            [IDriveSaves, { store: proxy({}) }],
            [
              IDriveItemViewer,
              {
                openById: () => {},
                openAttachment: (input: { attachmentId: string }) => {
                  openedAttachments.push(input.attachmentId);
                },
              },
            ],
            [
              IWebPreview,
              {
                openAttachment: (input: { attachmentId: string }) => {
                  openedAttachments.push(`html:${input.attachmentId}`);
                },
                open: () => null,
              },
            ],
            [ICommandPalette, palette],
          ]);
          return map.get(id) as S;
        },
      }),
  };

  const archivedHistoryState = proxy({
    projects: {
      items: [] as Array<{ routerConversationId: string; title: string; updatedAt?: string; createdAt?: string }>,
      next: "",
      loading: false,
      loaded: false,
      error: "",
    },
    tasks: {
      items: [] as Array<{ id: string; title?: string; createdAt?: string; workspaceComputerId?: string; progress?: { lastActivityAt?: string } }>,
      next: "",
      loading: false,
      loaded: false,
      error: "",
    },
  });
  const unarchivedTaskIds: string[] = [];
  const archivedHistory = {
    unarchiveTask: async (threadId: string) => {
      unarchivedTaskIds.push(threadId);
      archivedHistoryState.tasks.items = archivedHistoryState.tasks.items.filter((item) => item.id !== threadId);
      return true;
    },
  };

  const assistantContainer = {
    invokeFunction: <T>(fn: (accessor: { get<S>(id: unknown): S }) => T) =>
      fn({
        get: <S>(id: unknown) => {
          if (id === IAssistantService) return assistantSvc as unknown as S;
          if (id === IAssistantArchivedHistory) return archivedHistory as unknown as S;
          return undefined as S;
        },
      }),
  };

  const pullRequestBridge = {
    openPullRequest: (repo: string, num: number) => {
      openedPullRequests.push({ repo, num });
      return true;
    },
  };

  (globalThis as Record<string, unknown>).__paletteTestActivePalette = palette;
  return {
    palette,
    workbench,
    workspaces,
    rootContainer,
    assistantContainer,
    pullRequestBridge,
    openedTasks,
    openedSurfaces,
    openedRouters,
    locatedConversations,
    openedPullRequests,
    openedAttachments,
    sourceCalls,
    archivedHistoryState,
    threadSearchCalls,
    getOutputsCalls: () => outputsCalls,
    outputsQueries,
    unarchivedTaskIds,
  };
}

describe("TopbarSearchDockModal Tabs, Outputs, and Sources interactions", () => {
  it("navigates with arrows and leaves Ctrl+N and Ctrl+P to the browser", async () => {
    const harness = buildHarness();
    const mount = document.body.appendChild(document.createElement("div"));
    const root = createRoot(mount);
    try {
      harness.palette.open();
      await act(async () => {
        root.render(React.createElement(
          InstantiationContext,
          { instantiationService: harness.rootContainer as never },
          React.createElement(TopbarSearchDockModal),
        ));
      });
      const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
      const selected = () => document.querySelector('[data-search-key][aria-selected="true"]')?.getAttribute("data-search-key");
      const initial = selected();
      assert.ok(initial);
      const press = async (key: string, ctrlKey = false) => {
        const event = new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true });
        await act(async () => { input.dispatchEvent(event); });
        return event.defaultPrevented;
      };
      assert.equal(await press("n", true), false);
      assert.equal(selected(), initial);
      assert.equal(await press("ArrowDown"), true);
      const second = selected();
      assert.ok(second);
      assert.notEqual(second, initial);
      assert.equal(await press("p", true), false);
      assert.equal(selected(), second);
      assert.equal(await press("ArrowUp"), true);
      assert.equal(selected(), initial);
    } finally {
      await act(async () => root.unmount());
      mount.remove();
      harness.palette.dispose();
    }
  });

  it("runs the search instead of opening an earlier result when Enter comes before the new results", async () => {
    const search = Promise.withResolvers<{ hits: unknown[]; truncated: boolean }>();
    const hit = (threadId: string) => ({ threadId, title: threadId, threadOrigin: "task", matchKind: "title", createdAtMs: 0 });
    const harness = buildHarness({
      onSearchThreads: async (text: string) => text ? search.promise : { hits: [hit("task-old")], truncated: false },
    });
    const mount = document.body.appendChild(document.createElement("div"));
    const root = createRoot(mount);
    try {
      harness.palette.open();
      await act(async () => {
        root.render(React.createElement(
          InstantiationContext,
          { instantiationService: harness.rootContainer as never },
          React.createElement(TopbarSearchDockModal),
        ));
      });
      const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
      const enter = () => act(async () => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      await act(async () => { harness.palette.setQuery("new"); });
      assert.ok(document.querySelector('[data-search-key="thread:task-old"]'), "the earlier list stays while waiting");

      await enter();
      assert.deepEqual(harness.threadSearchCalls.map(call => call.query), ["", "new"], "Enter skips the typing delay");
      await enter();
      assert.deepEqual(harness.openedTasks, [], "Enter must not open an earlier result while the search runs");

      await act(async () => { search.resolve({ hits: [hit("task-new")], truncated: false }); });
      await enter();
      assert.deepEqual(harness.openedTasks, ["task-new"]);
    } finally {
      await act(async () => root.unmount());
      mount.remove();
      harness.palette.dispose();
    }
  });

  it("opens and toggles the global search palette via Mod+K while respecting terminal, recording, and modal dialog boundaries", async () => {
    const harness = buildHarness();
    const shortcutStore = proxy({ preferences: { shortcuts: {} as Record<string, string | null | undefined> } });
    const mount = document.createElement("div");
    const openerButton = document.createElement("button");
    openerButton.type = "button";
    const ordinaryInput = document.createElement("input");
    const xtermContainer = document.createElement("div");
    xtermContainer.className = "xterm";
    const xtermInput = document.createElement("textarea");
    xtermContainer.appendChild(xtermInput);
    const recordingButton = document.createElement("button");
    recordingButton.setAttribute("data-shortcut-recording", "true");
    document.body.append(mount, openerButton, ordinaryInput, xtermContainer, recordingButton);

    const root = createRoot(mount);
    const originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
    try {
      Object.defineProperty(navigator, "platform", { value: "Linux x86_64", configurable: true });
      await act(async () => {
        root.render(
          React.createElement(
            ShortcutProvider,
            { store: shortcutStore },
            React.createElement(
              InstantiationContext,
              { instantiationService: harness.rootContainer as never },
              React.createElement(
                MarkdownPullRequestContext.Provider,
                { value: harness.pullRequestBridge as never },
                React.createElement(TopbarSearchModalHost, {
                  getAssistantScope: () => harness.assistantContainer as never,
                }),
              ),
            ),
          ),
        );
      });

      // Repeat events must not open the palette.
      const repeatEvent = new window.KeyboardEvent("keydown", {
        key: "k",
        code: "KeyK",
        ctrlKey: true,
        repeat: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        window.dispatchEvent(repeatEvent);
      });
      assert.equal(harness.palette.store.open, false);
      // The browser must not run its own Mod+K while the key is held.
      assert.equal(repeatEvent.defaultPrevented, true);

      // Mod+K opens the palette from a focused button and restores focus when toggled closed.
      openerButton.focus();
      const openEvent = new window.KeyboardEvent("keydown", {
        key: "k",
        code: "KeyK",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        openerButton.dispatchEvent(openEvent);
      });
      assert.equal(openEvent.defaultPrevented, true);
      assert.equal(harness.palette.store.open, true);

      // Footer shows the openSearch shortcut hint once modal loads.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      const footer = document.querySelector(".dokod-search-footer");
      assert.ok(footer?.textContent?.includes("Ctrl+K"), `expected Ctrl+K in footer, got ${footer?.textContent}`);
      assert.ok(footer?.textContent?.includes("common.commandPalette.hintOpen"));

      // Pressing Mod+K again closes the palette and restores focus to openerButton.
      const closeEvent = new window.KeyboardEvent("keydown", {
        key: "k",
        code: "KeyK",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        window.dispatchEvent(closeEvent);
      });
      assert.equal(closeEvent.defaultPrevented, true);
      assert.equal(harness.palette.store.open, false);
      assert.equal(document.activeElement, openerButton);

      // Mod+K also works from ordinary editable inputs.
      ordinaryInput.focus();
      await act(async () => {
        ordinaryInput.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "k",
            code: "KeyK",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      assert.equal(harness.palette.store.open, true);
      await act(async () => {
        harness.palette.close({ restoreFocus: false });
      });

      // Terminal (.xterm) and shortcut recording targets must not be hijacked.
      xtermInput.focus();
      await act(async () => {
        xtermInput.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "k",
            code: "KeyK",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      assert.equal(harness.palette.store.open, false);

      recordingButton.focus();
      await act(async () => {
        recordingButton.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "k",
            code: "KeyK",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      assert.equal(harness.palette.store.open, false);

      // An open modal dialog blocks opening the search palette.
      const modalDialog = document.createElement("div");
      modalDialog.setAttribute("role", "dialog");
      modalDialog.setAttribute("data-state", "open");
      document.body.appendChild(modalDialog);
      try {
        const blockedEvent = new window.KeyboardEvent("keydown", {
          key: "k",
          code: "KeyK",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        });
        await act(async () => {
          window.dispatchEvent(blockedEvent);
        });
        assert.equal(harness.palette.store.open, false);
        assert.equal(blockedEvent.defaultPrevented, true);
      } finally {
        modalDialog.remove();
      }
    } finally {
      if (originalPlatform) Object.defineProperty(navigator, "platform", originalPlatform);
      else Reflect.deleteProperty(navigator, "platform");
      await act(async () => {
        root.unmount();
      });
      mount.remove();
      openerButton.remove();
      ordinaryInput.remove();
      xtermContainer.remove();
      recordingButton.remove();
    }
  });

});
