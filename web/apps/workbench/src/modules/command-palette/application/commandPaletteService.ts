import { HOVER_OPEN_DELAY_MS } from "@dokod/ui-system/hover-timing";
import { proxy, ref } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { fetchNextDedupedOutputPage } from "../../../shared/outputSearchItems";
import type { AgentWorkbenchService, WorkbenchSurface } from "../../agent/contract";
import { getPaletteActions, matchActions, type PaletteAction } from "../domain/actions";
import { cleanSnippetMarkdown } from "../domain/highlight";
import { mapOutputSearchItem } from "../domain/paletteOutputs";
import { MAX_QUERY_LENGTH, parsePaletteQuery } from "../domain/query";
import type { PaletteSearchApi } from "../ports/searchApi";
import type {
  CommandPaletteService,
  PaletteCloseOptions,
  PaletteConversationLocateTarget,
  PaletteGroup,
  PaletteItem,
  PaletteNavigation,
  PalettePreview,
  PaletteState,
  PaletteTab,
} from "../contract";

const DEBOUNCE_MS = 250;
const SOURCES_DEBOUNCE_MS = 250;
const PREVIEW_CACHE_TTL_MS = 60_000;
const PREVIEW_CACHE_MAX_ENTRIES = 24;
const MAX_EMPTY_DEDUP_PAGES = 2;

function untitledThread(): string {
  return t("common.commandPalette.untitledThread");
}

function mainConversationTitle(): string {
  return t("assistant.routerConversations.mainConversation");
}

function normalizeOutputsQuery(raw: string): string | null {
  const text = raw.normalize("NFKC").trim();
  if ([...text].length > MAX_QUERY_LENGTH) return null;
  return text;
}

type ThreadItem = Extract<PaletteItem, { kind: "thread" }>;

interface ThreadBucket {
  queryKey: string | null;
  items: readonly ThreadItem[];
  error: string;
  notice: string;
  nextCursor: string;
  loadingMore: boolean;
  loadMoreError: string;
  loadMorePaused: boolean;
}

const emptyThreadBucket = (): ThreadBucket => ({
  queryKey: null,
  items: [],
  error: "",
  notice: "",
  nextCursor: "",
  loadingMore: false,
  loadMoreError: "",
  loadMorePaused: false,
});

const initial = (): PaletteState => ({
  open: false,
  restoreFocusOnClose: true,
  activeTab: "tasks",
  query: "",
  terms: [],
  loading: false,
  tasksHasMore: false,
  tasksLoadingMore: false,
  tasksLoadMoreError: "",
  tasksLoadMorePaused: false,
  archivedHasMore: false,
  archivedLoadingMore: false,
  archivedLoadMoreError: "",
  archivedLoadMorePaused: false,
  outputs: ref([]),
  outputsLoading: false,
  outputsPending: false,
  outputsLoaded: false,
  outputsError: "",
  outputsHasMore: false,
  outputsLoadingMore: false,
  outputsLoadMoreError: "",
  outputsLoadMorePaused: false,
  sources: ref([]),
  sourcesTotal: 0,
  sourcesLoading: false,
  sourcesPending: false,
  sourcesError: "",
  sourcesHasMore: false,
  sourcesLoadingMore: false,
  sourcesLoadMoreError: "",
  sourcesLoadMorePaused: false,
  error: "",
  notice: "",
  groups: [],
  archivedThreads: [],
  selected: "",
  preview: { phase: "idle" },
});

function previewKeyOf(item: PaletteItem): string {
  return item.kind === "thread" && item.messageId ? `${item.key}@${item.messageId}` : item.key;
}

/** Reads are dokod-database snapshots only, so searching and previewing never wake a sandbox or renew a lease. */
export class CommandPalette implements CommandPaletteService {
  readonly _serviceBrand: undefined;
  readonly store = proxy<PaletteState>(initial());
  private threadBuckets: Record<"open" | "closed", ThreadBucket> = {
    open: emptyThreadBucket(),
    closed: emptyThreadBucket(),
  };
  private threadSearchTimer: ReturnType<typeof setTimeout> | undefined;
  private outputsSearchTimer: ReturnType<typeof setTimeout> | undefined;
  private sourceSearchTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingThreadSearchText: string | null = null;
  private pendingOutputsSearchText: string | null = null;
  private pendingSourceSearchQuery: string | null = null;
  private lastServerSearchedOutputsText: string | null = null;
  private outputsNextCursor = "";
  private sourcesNextCursor = "";
  private sourcesQueryKey = "";
  private dwellTimer: ReturnType<typeof setTimeout> | undefined;
  private threadSearch: AbortController | undefined;
  private threadLoadMore: AbortController | undefined;
  private threadLoadMoreStatus: "open" | "closed" | null = null;
  private outputsSearch: AbortController | undefined;
  private outputsLoadMore: AbortController | undefined;
  private sourceSearch: AbortController | undefined;
  private sourceLoadMore: AbortController | undefined;
  private previewing: AbortController | undefined;
  private lifetime = new AbortController();
  private previewEnabled = true;
  private externalPreviewTarget: {
    readonly key: string;
    readonly threadId: string;
    readonly threadOrigin?: string;
    readonly messageId?: string;
  } | null = null;
  /** Bounded LRU preview cache retained across close/reopen within TTL so reopened palettes render instantly. */
  private readonly previewCache = new Map<
    string,
    { readonly preview: PalettePreview; readonly savedAt: number }
  >();

  constructor(
    private readonly workbench: AgentWorkbenchService,
    private readonly api: PaletteSearchApi,
    private readonly navigation: PaletteNavigation,
    private readonly now: () => number = Date.now,
  ) {}

  open(tab: PaletteTab = "tasks"): void {
    if (this.store.open) {
      if (tab !== this.store.activeTab) this.setActiveTab(tab);
      return;
    }
    this.store.restoreFocusOnClose = true;
    this.store.activeTab = tab;
    this.store.open = true;
    this.externalPreviewTarget = null;
    this.cancelSourcesSearch(true);
    this.reset();
    if (this.isOutputsSearchAllowed(tab)) {
      void this.runOutputs("");
    }
    if (this.isSourceSearchAllowed(tab)) {
      void this.runSources("");
    }
  }

  close(options?: PaletteCloseOptions): void {
    this.cancel();
    this.cancelSourcesSearch(true);
    this.externalPreviewTarget = null;
    this.store.restoreFocusOnClose = options?.restoreFocus ?? true;
    this.store.open = false;
    this.clearPreview();
  }

  setActiveTab(tab: PaletteTab): void {
    if (this.store.activeTab === tab) return;
    this.store.activeTab = tab;
    this.externalPreviewTarget = null;
    clearTimeout(this.dwellTimer);
    if (!this.isThreadSearchAllowed(tab)) {
      clearTimeout(this.threadSearchTimer);
      this.threadSearchTimer = undefined;
      this.threadSearch?.abort();
      this.threadSearch = undefined;
      this.abortThreadLoadMore();
      this.store.loading = false;
    } else if (this.threadLoadMoreStatus && this.threadLoadMoreStatus !== this.threadSearchStatus(tab)) {
      this.abortThreadLoadMore();
    }
    if (!this.isOutputsSearchAllowed(tab)) {
      clearTimeout(this.outputsSearchTimer);
      this.outputsSearchTimer = undefined;
      this.outputsSearch?.abort();
      this.outputsSearch = undefined;
      this.abortOutputsLoadMore();
      this.store.outputsLoading = false;
      this.store.outputsPending = false;
    }
    if (!this.isSourceSearchAllowed(tab)) {
      this.cancelSourcesSearch(true);
    }
    if (tab === "outputs" || tab === "sources" || tab === "archived") {
      this.store.selected = "";
      this.clearPreview();
    } else {
      const visibleItems = this.tabVisibleServiceItems(tab);
      const first = visibleItems[0];
      this.store.selected = first?.key ?? "";
      if (first?.kind === "thread" && this.isServiceThreadPreviewAllowed(tab)) {
        this.showPreview();
      } else if (
        !this.isServiceThreadPreviewAllowed(tab) ||
        !visibleItems.some(item => previewKeyOf(item) === this.previewKey())
      ) {
        this.clearPreview();
      }
    }
    if (this.isSourceSearchAllowed(tab) && this.store.open) {
      void this.runSources(this.store.query.trim());
    }
    if (this.isThreadSearchAllowed(tab)) {
      const status = this.threadSearchStatus(tab);
      const bucket = this.threadBuckets[status];
      this.store.error = bucket.error;
      this.store.notice = bucket.notice;
      if (!this.threadSearchTimer) {
        const parsed = parsePaletteQuery(this.store.query);
        if (parsed.kind !== "invalid") {
          const text =
            this.pendingThreadSearchText ?? (parsed.kind === "ready" ? parsed.text : "");
          if (bucket.queryKey !== text) {
            this.pendingThreadSearchText = null;
            void this.runThreads(text, status);
          }
        }
      }
    }
    if (this.isOutputsSearchAllowed(tab)) {
      const outputsQuery = normalizeOutputsQuery(this.store.query);
      if (
        outputsQuery !== null &&
        outputsQuery !== this.lastServerSearchedOutputsText &&
        !this.store.outputsError &&
        !this.outputsSearchTimer
      ) {
        this.pendingOutputsSearchText = null;
        void this.runOutputs(outputsQuery);
      }
    }
  }

  dispose(): void {
    this.cancel();
    this.previewCache.clear();
    this.lifetime.abort();
  }

  setQuery(query: string): void {
    this.cancel();
    this.store.query = query;
    this.store.error = "";
    this.store.outputsError = "";
    this.store.sourcesError = "";
    const parsed = parsePaletteQuery(query);
    this.outputsNextCursor = "";
    this.store.outputs = ref([]);
    this.store.outputsLoaded = false;
    this.store.outputsHasMore = false;
    this.store.outputsLoadingMore = false;
    this.store.outputsLoadMoreError = "";
    this.store.outputsLoadMorePaused = false;
    if (parsed.kind === "empty") {
      this.resetLocalQueryState(query);
      if (this.isOutputsSearchAllowed()) {
        this.scheduleOutputsSearch("");
      }
      if (this.store.open && this.isSourceSearchAllowed()) {
        this.scheduleSourcesSearch("");
      }
      return;
    }
    if (parsed.kind !== "ready") {
      this.threadBuckets = { open: emptyThreadBucket(), closed: emptyThreadBucket() };
      this.syncThreadPaging("open");
      this.syncThreadPaging("closed");
      this.store.archivedThreads = [];
      this.store.terms = [];
      this.store.loading = false;
      this.store.notice = this.store.query.trim() ? "" : t("common.commandPalette.invalidQueryNotice");
      this.compose();
      this.chooseFirst();
      if (this.isOutputsSearchAllowed()) {
        this.store.outputs = ref([]);
        this.store.outputsLoaded = true;
        this.store.outputsPending = false;
        this.pendingOutputsSearchText = null;
      }
      if (this.store.open && this.isSourceSearchAllowed()) {
        this.scheduleSourcesSearch(query.trim());
      }
      return;
    }
    const activeStatus = this.threadSearchStatus();
    const inactiveStatus: "open" | "closed" = activeStatus === "open" ? "closed" : "open";
    this.threadBuckets[activeStatus].queryKey = null;
    this.threadBuckets[activeStatus].error = "";
    this.threadBuckets[activeStatus].notice = "";
    this.threadBuckets[activeStatus].nextCursor = "";
    this.threadBuckets[activeStatus].loadingMore = false;
    this.threadBuckets[activeStatus].loadMoreError = "";
    this.threadBuckets[activeStatus].loadMorePaused = false;
    this.threadBuckets[inactiveStatus] = emptyThreadBucket();
    this.syncThreadPaging("open");
    this.syncThreadPaging("closed");
    if (inactiveStatus === "closed") {
      this.store.archivedThreads = [];
    }
    this.store.terms = parsed.terms;
    this.store.notice = "";
    this.store.loading = false;
    this.compose();
    this.chooseFirst();
    this.pendingThreadSearchText = parsed.text;
    if (this.isThreadSearchAllowed()) {
      this.threadSearchTimer = setTimeout(() => {
        this.threadSearchTimer = undefined;
        if (!this.isThreadSearchAllowed()) return;
        const text = this.pendingThreadSearchText;
        this.pendingThreadSearchText = null;
        if (text !== null) void this.runThreads(text, this.threadSearchStatus());
      }, DEBOUNCE_MS);
    }
    if (this.isOutputsSearchAllowed()) {
      this.scheduleOutputsSearch(parsed.text);
    }
    if (this.store.open && this.isSourceSearchAllowed()) {
      this.scheduleSourcesSearch(query.trim());
    }
  }

  flushSearch(): void {
    if (this.pendingThreadSearchText !== null && this.isThreadSearchAllowed()) {
      const text = this.pendingThreadSearchText;
      this.pendingThreadSearchText = null;
      clearTimeout(this.threadSearchTimer);
      this.threadSearchTimer = undefined;
      void this.runThreads(text, this.threadSearchStatus());
    }
    if (this.pendingOutputsSearchText !== null && this.isOutputsSearchAllowed()) {
      const text = this.pendingOutputsSearchText;
      this.pendingOutputsSearchText = null;
      clearTimeout(this.outputsSearchTimer);
      this.outputsSearchTimer = undefined;
      this.store.outputsPending = false;
      void this.runOutputs(text);
    }
    if (this.pendingSourceSearchQuery !== null && this.isSourceSearchAllowed()) {
      const q = this.pendingSourceSearchQuery;
      this.pendingSourceSearchQuery = null;
      clearTimeout(this.sourceSearchTimer);
      this.sourceSearchTimer = undefined;
      this.store.sourcesPending = false;
      void this.runSources(q);
    }
  }

  resultsPending(): boolean {
    if (this.isThreadSearchAllowed()) {
      return this.threadBuckets[this.threadSearchStatus()].queryKey === null;
    }
    const { outputsPending, outputsLoading, sourcesPending, sourcesLoading } = this.store;
    return outputsPending || outputsLoading || sourcesPending || sourcesLoading;
  }

  retrySearch(): void {
    if (this.isSourceSearchAllowed()) {
      if (!this.store.open) return;
      this.cancelSourcesSearch(false);
      this.store.sourcesError = "";
      void this.runSources(this.store.query.trim());
      return;
    }
    if (this.isThreadSearchAllowed()) {
      const parsed = parsePaletteQuery(this.store.query);
      if (parsed.kind === "invalid") return;
      const text = parsed.kind === "ready" ? parsed.text : "";
      const status = this.threadSearchStatus();
      const bucket = this.threadBuckets[status];
      clearTimeout(this.threadSearchTimer);
      this.threadSearchTimer = undefined;
      this.pendingThreadSearchText = null;
      bucket.queryKey = null;
      bucket.error = "";
      bucket.notice = "";
      bucket.nextCursor = "";
      bucket.loadingMore = false;
      bucket.loadMoreError = "";
      bucket.loadMorePaused = false;
      this.syncThreadPaging(status);
      this.threadSearch?.abort();
      this.threadSearch = undefined;
      this.abortThreadLoadMore();
      this.store.error = "";
      this.store.notice = "";
      void this.runThreads(text, status);
      return;
    }
    if (this.isOutputsSearchAllowed()) {
      const outputsQuery = normalizeOutputsQuery(this.store.query);
      if (outputsQuery === null) return;
      clearTimeout(this.outputsSearchTimer);
      this.outputsSearchTimer = undefined;
      this.pendingOutputsSearchText = null;
      this.lastServerSearchedOutputsText = null;
      this.outputsNextCursor = "";
      this.outputsSearch?.abort();
      this.outputsSearch = undefined;
      this.abortOutputsLoadMore();
      this.store.outputsPending = false;
      this.store.outputsError = "";
      this.store.outputsHasMore = false;
      this.store.outputsLoadMoreError = "";
      this.store.outputsLoadMorePaused = false;
      void this.runOutputs(outputsQuery);
    }
  }

  loadMore(): void {
    if (!this.store.open) return;
    if (this.isThreadSearchAllowed()) {
      void this.loadMoreThreads(this.threadSearchStatus());
      return;
    }
    if (this.isOutputsSearchAllowed()) {
      void this.loadMoreOutputs();
      return;
    }
    if (this.isSourceSearchAllowed()) {
      void this.loadMoreSources();
    }
  }

  retryLoadMore(): void {
    if (!this.store.open) return;
    if (this.isThreadSearchAllowed()) {
      const status = this.threadSearchStatus();
      this.threadBuckets[status].loadMoreError = "";
      this.threadBuckets[status].loadMorePaused = false;
      this.syncThreadPaging(status);
      void this.loadMoreThreads(status);
      return;
    }
    if (this.isOutputsSearchAllowed()) {
      this.store.outputsLoadMoreError = "";
      this.store.outputsLoadMorePaused = false;
      void this.loadMoreOutputs();
      return;
    }
    if (this.isSourceSearchAllowed()) {
      this.store.sourcesLoadMoreError = "";
      this.store.sourcesLoadMorePaused = false;
      void this.loadMoreSources();
    }
  }

  select(key: string, via: "keyboard" | "pointer"): void {
    const item = this.tabVisibleServiceItems().find(candidate => candidate.key === key);
    if (!item) {
      if (
        this.externalPreviewTarget?.key === key &&
        this.store.selected === key &&
        this.previewKey() === key
      ) {
        return;
      }
      if (this.externalPreviewTarget?.key !== key) {
        this.externalPreviewTarget = null;
      }
      if (this.store.selected === key && this.store.preview.phase === "idle") return;
      this.store.selected = key;
      clearTimeout(this.dwellTimer);
      this.clearPreview();
      return;
    }
    this.externalPreviewTarget = null;
    if (this.store.selected === key && this.previewKey() === previewKeyOf(item)) return;
    this.store.selected = key;
    clearTimeout(this.dwellTimer);
    if (item.kind === "thread" && this.isServiceThreadPreviewAllowed()) {
      if (via === "keyboard") this.showPreview();
      else this.dwellTimer = setTimeout(() => this.showPreview(), HOVER_OPEN_DELAY_MS);
    } else if (!this.isServiceThreadPreviewAllowed()) {
      this.clearPreview();
    }
  }

  previewThread(
    key: string,
    threadId: string,
    via: "keyboard" | "pointer" = "keyboard",
    messageId?: string,
    threadOrigin?: string,
  ): void {
    if (!this.store.open || !key || !threadId) return;
    const expectedPreviewKey = messageId ? `${key}@${messageId}` : key;
    const sameTarget =
      this.externalPreviewTarget?.key === key &&
      this.externalPreviewTarget.threadId === threadId &&
      this.externalPreviewTarget.threadOrigin === threadOrigin &&
      this.externalPreviewTarget.messageId === messageId;
    this.externalPreviewTarget = {
      key,
      threadId,
      ...(threadOrigin ? { threadOrigin } : {}),
      ...(messageId ? { messageId } : {}),
    };
    this.store.selected = key;
    if (sameTarget && this.previewKey() === expectedPreviewKey && this.store.preview.phase !== "idle") {
      return;
    }
    clearTimeout(this.dwellTimer);
    if (via === "keyboard") {
      this.showPreview();
    } else {
      this.dwellTimer = setTimeout(() => this.showPreview(), HOVER_OPEN_DELAY_MS);
    }
  }

  syncVisibleSelection(visibleKeys: readonly string[]): void {
    if (!this.store.open) return;
    if (visibleKeys.length === 0) {
      if (this.store.selected !== "") this.store.selected = "";
      this.externalPreviewTarget = null;
      if (
        !this.isServiceThreadPreviewAllowed() ||
        !this.tabVisibleServiceItems().some(item => item.kind === "thread")
      ) {
        this.clearPreview();
      }
      return;
    }
    if (this.store.selected && visibleKeys.includes(this.store.selected)) {
      const selectedService = this.tabVisibleServiceItems().find(
        candidate => candidate.key === this.store.selected,
      );
      if (!selectedService) {
        const hasExternalPreview = this.externalPreviewTarget?.key === this.store.selected;
        if (!hasExternalPreview && this.store.preview.phase !== "idle") this.clearPreview();
      } else if (
        selectedService.kind === "thread" &&
        this.isServiceThreadPreviewAllowed() &&
        this.previewKey() !== previewKeyOf(selectedService)
      ) {
        this.showPreview();
      }
      return;
    }
    const nextKey = visibleKeys[0]!;
    this.store.selected = nextKey;
    clearTimeout(this.dwellTimer);
    const nextService = this.tabVisibleServiceItems().find(candidate => candidate.key === nextKey);
    if (nextService?.kind === "thread" && this.isServiceThreadPreviewAllowed()) {
      this.externalPreviewTarget = null;
      this.showPreview();
    } else if (!nextService) {
      if (this.externalPreviewTarget?.key !== nextKey) {
        this.externalPreviewTarget = null;
        this.clearPreview();
      }
    } else if (!this.isServiceThreadPreviewAllowed()) {
      this.externalPreviewTarget = null;
      this.clearPreview();
    }
  }

  removeArchivedThread(threadId: string): void {
    if (!threadId) return;
    const closedBucket = this.threadBuckets.closed;
    const nextClosed = closedBucket.items.filter(item => item.threadId !== threadId);
    if (nextClosed.length !== closedBucket.items.length) {
      closedBucket.items = nextClosed;
      this.store.archivedThreads = ref(nextClosed);
    }
    this.threadBuckets.open.queryKey = null;
  }

  retryPreview(): void {
    this.showPreview(true);
  }

  setPreviewEnabled(enabled: boolean): void {
    if (this.previewEnabled === enabled) return;
    this.previewEnabled = enabled;
    if (enabled) this.showPreview();
    else this.clearPreview();
  }

  locateOutputInConversation(target: PaletteConversationLocateTarget): void {
    this.close({ restoreFocus: false });
    if (this.navigation.locateConversation) {
      this.navigation.locateConversation(target);
      return;
    }
    if (target.routerConversationId) {
      this.openRouterConversation(target.routerConversationId, {
        ...(target.runId ? { runId: target.runId } : {}),
      });
      return;
    }
    if (target.taskThreadId) {
      void this.workbench.openById(target.taskThreadId).catch(() => undefined);
    }
  }

  openRouterConversation(
    threadId: string,
    options?: {
      readonly messageId?: string;
      readonly runId?: string;
      readonly authorRole?: string;
      readonly terms?: readonly string[];
    },
  ): void {
    this.close({ restoreFocus: false });
    const hasLocateTarget = Boolean(options?.messageId || options?.runId);
    const locateOptions = hasLocateTarget ? options : undefined;
    if (this.navigation.openRouterThread) {
      const result = this.navigation.openRouterThread(threadId, locateOptions);
      if (result === true) return;
      if (result && typeof (result as Promise<boolean>).then === "function") {
        void (result as Promise<boolean>)
          .then(handled => {
            if (!handled) {
              void this.workbench.openById(threadId, locateOptions).catch(() => undefined);
            }
          })
          .catch(() => {
            void this.workbench.openById(threadId, locateOptions).catch(() => undefined);
          });
        return;
      }
    }
    void this.workbench.openById(threadId, locateOptions).catch(() => undefined);
  }

  openSurface(surface: WorkbenchSurface): void {
    this.close({ restoreFocus: false });
    this.navigation.openSurface(surface);
  }

  activate(key: string): void {
    const item = this.items().find(candidate => candidate.key === key);
    if (!item) return;
    if (item.kind === "action" && item.action.kind === "openArchivedHistory") {
      this.setActiveTab("archived");
      return;
    }
    const terms = this.store.terms;
    this.close({ restoreFocus: false });
    if (item.kind === "thread") {
      const hasLocateTarget = Boolean(item.messageId || item.runId);
      const locateOptions = hasLocateTarget
        ? {
            ...(item.messageId ? { messageId: item.messageId } : {}),
            ...(item.runId ? { runId: item.runId } : {}),
            ...(item.authorRole ? { authorRole: item.authorRole } : {}),
            terms,
          }
        : undefined;
      if (item.threadOrigin === "router" && this.navigation.openRouterThread) {
        const result = this.navigation.openRouterThread(item.threadId, locateOptions);
        if (result === true) return;
        if (result && typeof (result as Promise<boolean>).then === "function") {
          void (result as Promise<boolean>)
            .then(handled => {
              if (!handled) {
                void this.workbench.openById(item.threadId, locateOptions).catch(() => undefined);
              }
            })
            .catch(() => {
              void this.workbench.openById(item.threadId, locateOptions).catch(() => undefined);
            });
          return;
        }
      }
      void this.workbench.openById(item.threadId, locateOptions).catch(() => undefined);
    }
    else if (item.kind === "file") this.navigation.openFile(item.itemId);
    else if (item.kind === "quickAsk") this.navigation.askAssistant?.(item.prompt, item.mode);
    else if (item.action.kind === "surface") this.navigation.openSurface(item.action.surface);
    else if (item.action.kind === "createProject") this.navigation.createAssistantProject?.();
    else if (item.action.kind === "openArchivedHistory") this.navigation.openArchivedHistory?.();
    else if (item.action.kind === "openPromptTemplates") this.navigation.openPromptTemplates?.();
    else if (item.action.kind === "manageWorkflows") this.navigation.openWorkflows?.();
    else if (item.action.kind === "connectLocalMac") this.navigation.connectLocalMac?.();
    else if (item.action.kind === "createAutomation") this.navigation.createAutomation?.();
    else if (item.action.kind === "openAssistantMemory") this.navigation.openAssistantMemory?.();
    else if (item.action.kind === "openPersona") this.navigation.openAssistantSettings?.("persona");
    else if (item.action.kind === "openProactive") this.navigation.openAssistantSettings?.("proactive");
    else if (item.action.kind === "openLiveWall") this.navigation.openLiveWall?.();
    else if (item.action.kind === "openSkills") this.navigation.openSkills?.();
    else if (item.action.kind === "openShortcuts") this.navigation.openShortcuts?.();
    else if (item.action.kind === "assistantSettings") this.navigation.openAssistantSettings?.();
    else if (item.action.kind === "assistantPreferences") this.navigation.openAssistantSettings?.("preferences");
    else if (item.action.kind === "settings") this.navigation.openSettings?.();
    else if (item.action.kind === "settingsAppearance") this.navigation.openAppearanceSettings?.();
    else if (item.action.kind === "settingsVoice") this.navigation.openVoiceInputLanguages?.();
    else if (item.action.kind === "toggleTheme") this.navigation.toggleTheme?.();
    else if (item.action.kind === "toggleSidebar") this.navigation.toggleSidebar?.();
  }

  private scheduleOutputsSearch(text: string): void {
    this.pendingOutputsSearchText = text;
    this.store.outputsPending = true;
    this.outputsSearchTimer = setTimeout(() => {
      this.outputsSearchTimer = undefined;
      this.store.outputsPending = false;
      if (!this.isOutputsSearchAllowed()) return;
      const pending = this.pendingOutputsSearchText;
      this.pendingOutputsSearchText = null;
      if (pending !== null) void this.runOutputs(pending);
    }, DEBOUNCE_MS);
  }

  private resetLocalQueryState(query = ""): void {
    this.threadBuckets = { open: emptyThreadBucket(), closed: emptyThreadBucket() };
    this.syncThreadPaging("open");
    this.syncThreadPaging("closed");
    this.store.archivedThreads = [];
    this.store.query = query;
    this.store.terms = [];
    this.store.loading = false;
    this.store.error = "";
    this.store.notice = "";
    this.compose();
    this.chooseFirst();
    this.pendingThreadSearchText = "";
    if (this.store.open && this.isThreadSearchAllowed()) {
      this.pendingThreadSearchText = null;
      void this.runThreads("", this.threadSearchStatus());
    }
  }

  private reset(query = ""): void {
    this.lastServerSearchedOutputsText = null;
    this.outputsNextCursor = "";
    this.store.outputs = ref([]);
    this.store.outputsLoading = false;
    this.store.outputsPending = false;
    this.store.outputsLoaded = false;
    this.store.outputsError = "";
    this.store.outputsHasMore = false;
    this.store.outputsLoadingMore = false;
    this.store.outputsLoadMoreError = "";
    this.store.outputsLoadMorePaused = false;
    this.resetLocalQueryState(query);
  }

  private cancel(): void {
    clearTimeout(this.threadSearchTimer);
    this.threadSearchTimer = undefined;
    clearTimeout(this.outputsSearchTimer);
    this.outputsSearchTimer = undefined;
    this.pendingThreadSearchText = null;
    this.pendingOutputsSearchText = null;
    this.lastServerSearchedOutputsText = null;
    this.outputsNextCursor = "";
    this.cancelSourcesSearch(false);
    clearTimeout(this.dwellTimer);
    this.threadSearch?.abort();
    this.threadSearch = undefined;
    this.abortThreadLoadMore();
    this.outputsSearch?.abort();
    this.outputsSearch = undefined;
    this.abortOutputsLoadMore();
    this.store.loading = false;
    this.store.outputsLoading = false;
    this.store.outputsPending = false;
    this.store.outputsHasMore = false;
    this.store.outputsLoadMoreError = "";
    this.store.outputsLoadMorePaused = false;
  }

  private cancelSourcesSearch(clearItems: boolean): void {
    clearTimeout(this.sourceSearchTimer);
    this.sourceSearchTimer = undefined;
    this.pendingSourceSearchQuery = null;
    this.sourceSearch?.abort();
    this.sourceSearch = undefined;
    this.abortSourceLoadMore();
    this.store.sourcesLoading = false;
    this.store.sourcesPending = false;
    if (clearItems) {
      this.sourcesNextCursor = "";
      this.sourcesQueryKey = "";
      this.store.sources = ref([]);
      this.store.sourcesTotal = 0;
      this.store.sourcesError = "";
      this.store.sourcesHasMore = false;
      this.store.sourcesLoadMoreError = "";
      this.store.sourcesLoadMorePaused = false;
    }
  }

  private abortThreadLoadMore(): void {
    this.threadLoadMore?.abort();
    this.threadLoadMore = undefined;
    if (this.threadLoadMoreStatus) {
      this.threadBuckets[this.threadLoadMoreStatus].loadingMore = false;
      this.syncThreadPaging(this.threadLoadMoreStatus);
      this.threadLoadMoreStatus = null;
    }
  }

  private abortOutputsLoadMore(): void {
    this.outputsLoadMore?.abort();
    this.outputsLoadMore = undefined;
    this.store.outputsLoadingMore = false;
  }

  private abortSourceLoadMore(): void {
    this.sourceLoadMore?.abort();
    this.sourceLoadMore = undefined;
    this.store.sourcesLoadingMore = false;
  }

  private syncThreadPaging(status: "open" | "closed"): void {
    const bucket = this.threadBuckets[status];
    if (status === "open") {
      this.store.tasksHasMore = Boolean(bucket.nextCursor);
      this.store.tasksLoadingMore = bucket.loadingMore;
      this.store.tasksLoadMoreError = bucket.loadMoreError;
      this.store.tasksLoadMorePaused = bucket.loadMorePaused;
    } else {
      this.store.archivedHasMore = Boolean(bucket.nextCursor);
      this.store.archivedLoadingMore = bucket.loadingMore;
      this.store.archivedLoadMoreError = bucket.loadMoreError;
      this.store.archivedLoadMorePaused = bucket.loadMorePaused;
    }
  }

  private scheduleSourcesSearch(query: string): void {
    clearTimeout(this.sourceSearchTimer);
    this.sourceSearchTimer = undefined;
    this.pendingSourceSearchQuery = query;
    this.store.sourcesPending = true;
    this.sourceSearchTimer = setTimeout(() => {
      this.sourceSearchTimer = undefined;
      this.store.sourcesPending = false;
      if (!this.store.open || !this.isSourceSearchAllowed()) {
        this.pendingSourceSearchQuery = null;
        return;
      }
      const next = this.pendingSourceSearchQuery;
      this.pendingSourceSearchQuery = null;
      if (next !== null) void this.runSources(next);
    }, SOURCES_DEBOUNCE_MS);
  }

  private items(): readonly PaletteItem[] {
    return this.store.groups.flatMap(group => group.items);
  }

  private tabVisibleServiceItems(tab: PaletteTab = this.store.activeTab): readonly PaletteItem[] {
    if (tab === "sources" || tab === "outputs") return [];
    if (tab === "actions") {
      return this.store.groups
        .filter(g => g.id === "actions" || g.id === "quickAsk")
        .flatMap(g => g.items);
    }
    return this.store.groups
      .filter(g => g.id === "recent" || g.id === "assistantThreads" || g.id === "threads")
      .flatMap(g => g.items);
  }

  private isThreadSearchAllowed(tab: PaletteTab = this.store.activeTab): boolean {
    return tab === "tasks" || tab === "archived";
  }

  private threadSearchStatus(tab: PaletteTab = this.store.activeTab): "open" | "closed" {
    return tab === "archived" ? "closed" : "open";
  }

  private isOutputsSearchAllowed(tab: PaletteTab = this.store.activeTab): boolean {
    return tab === "outputs";
  }

  private isSourceSearchAllowed(tab: PaletteTab = this.store.activeTab): boolean {
    return tab === "sources";
  }

  private isServiceThreadPreviewAllowed(tab: PaletteTab = this.store.activeTab): boolean {
    return tab === "tasks";
  }

  private previewKey(): string {
    return this.store.preview.phase === "idle" ? "" : this.store.preview.key;
  }

  private availableActions(actions: readonly PaletteAction[]): readonly PaletteAction[] {
    return this.navigation.openVoiceInputLanguages
      ? actions
      : actions.filter(action => action.kind !== "settingsVoice");
  }

  /** The list for the current query: recents and actions when empty, otherwise actions, Assistant conversations, Tasks, Drive files, and Quick Ask. */
  private compose(): void {
    const terms = this.store.terms;
    const trimmedQuery = this.store.query.trim();
    const groups: PaletteGroup[] = [];
    const openThreads = this.threadBuckets.open.items;
    if (!terms.length && !trimmedQuery) {
      groups.push({ id: "recent", label: t("common.commandPalette.groupTasks"), items: openThreads });
      groups.push({ id: "actions", label: t("common.commandPalette.groupActions"), items: this.availableActions(getPaletteActions()).filter(action => !action.searchOnly).map(action => ({ kind: "action", key: `action:${action.id}`, action })) });
    } else {
      if (terms.length > 0) {
        const assistantItems = openThreads.filter(item => item.threadOrigin === "router");
        const taskItems = openThreads.filter(item => item.threadOrigin !== "router");
        groups.push({ id: "actions", label: t("common.commandPalette.groupActions"), items: this.availableActions(matchActions(terms)).map(action => ({ kind: "action", key: `action:${action.id}`, action })) });
        groups.push({ id: "assistantThreads", label: t("common.commandPalette.groupAssistantConversations"), items: assistantItems });
        groups.push({ id: "threads", label: t("common.commandPalette.groupTasks"), items: taskItems });
      }
      if (trimmedQuery) {
        groups.push({
          id: "quickAsk",
          label: t("common.nav.home"),
          items: [
            {
              kind: "quickAsk",
              key: "quickAsk:main",
              mode: "main",
              prompt: trimmedQuery,
              label: `${t("assistant.composer.inputLabel")} — ${t("assistant.routerConversations.mainConversation")}`,
            },
            {
              kind: "quickAsk",
              key: "quickAsk:newProject",
              mode: "newProject",
              prompt: trimmedQuery,
              label: t("assistant.routerConversations.newTabLabel"),
            },
          ],
        });
      }
    }
    this.store.groups = groups.filter(group => group.items.length);
  }

  /** A change of query or list puts the selection, and with it the preview, on the first item of the active tab. */
  private chooseFirst(): void {
    if (this.store.activeTab === "outputs" || this.store.activeTab === "sources") {
      this.store.selected = "";
      clearTimeout(this.dwellTimer);
      this.clearPreview();
      return;
    }
    const visible = this.tabVisibleServiceItems();
    const first = visible[0];
    this.store.selected = first?.key ?? "";
    clearTimeout(this.dwellTimer);
    if (first?.kind === "thread" && this.isServiceThreadPreviewAllowed()) {
      this.showPreview();
    }
    // An action or file keeps the previous preview so the layout does not jump, but only while that Thread is still listed in this tab.
    else if (
      !this.isServiceThreadPreviewAllowed() ||
      !visible.some(item => previewKeyOf(item) === this.previewKey())
    ) {
      this.clearPreview();
    }
  }

  private clearPreview(): void {
    this.previewing?.abort();
    this.previewing = undefined;
    this.store.preview = { phase: "idle" };
  }

  private readCachedPreview(key: string): PalettePreview | undefined {
    const entry = this.previewCache.get(key);
    if (!entry) return undefined;
    if (this.now() - entry.savedAt > PREVIEW_CACHE_TTL_MS) {
      this.previewCache.delete(key);
      return undefined;
    }
    // Refresh LRU recency.
    this.previewCache.delete(key);
    this.previewCache.set(key, entry);
    return entry.preview;
  }

  private writeCachedPreview(key: string, preview: PalettePreview): void {
    this.previewCache.delete(key);
    this.previewCache.set(key, { preview, savedAt: this.now() });
    while (this.previewCache.size > PREVIEW_CACHE_MAX_ENTRIES) {
      const oldest = this.previewCache.keys().next().value;
      if (oldest === undefined) break;
      this.previewCache.delete(oldest);
    }
  }

  private showPreview(force = false): void {
    if (!this.previewEnabled) return;
    let key: string;
    let threadId: string;
    let threadOrigin: string | undefined;
    let messageId: string | undefined;
    if (this.isServiceThreadPreviewAllowed()) {
      // The list is about to change, so the current preview stays until the search answers.
      if (!force && this.resultsPending()) return;
      const item = this.tabVisibleServiceItems().find(candidate => candidate.key === this.store.selected);
      if (item?.kind !== "thread") return;
      key = previewKeyOf(item);
      threadId = item.threadId;
      threadOrigin = item.threadOrigin;
      messageId = item.messageId;
    } else if (
      this.store.activeTab === "archived" &&
      this.externalPreviewTarget &&
      this.externalPreviewTarget.key === this.store.selected
    ) {
      messageId = this.externalPreviewTarget.messageId;
      key = messageId
        ? `${this.externalPreviewTarget.key}@${messageId}`
        : this.externalPreviewTarget.key;
      threadId = this.externalPreviewTarget.threadId;
      threadOrigin = this.externalPreviewTarget.threadOrigin;
    } else {
      return;
    }
    if (!force && this.previewKey() === key) return;
    this.previewing?.abort();
    this.previewing = undefined;
    const cached = force ? undefined : this.readCachedPreview(key);
    if (cached) {
      this.store.preview = cached;
      return;
    }
    const controller = new AbortController();
    this.previewing = controller;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    const preview = (next: PalettePreview) => {
      if (this.previewing !== controller) return;
      this.store.preview = next;
      if (next.phase === "ready") this.writeCachedPreview(key, next);
    };
    preview({ phase: "loading", key });
    this.api.preview({ threadId, ...(threadOrigin ? { threadOrigin } : {}), ...(messageId ? { messageId } : {}) }, signal).then(
      payload => preview({ phase: "ready", key, ...(messageId ? { messageId } : {}), payload: ref(payload) }),
      (error: unknown) => {
        if (!signal.aborted) preview({ phase: "error", key, message: errorMessage(error) });
      },
    );
  }

  private mapThreadHit(hit: {
    readonly threadId: string;
    readonly title: string;
    readonly initialTitle?: string;
    readonly threadOrigin?: string;
    readonly createdAtMs: number;
    readonly bodyMatch?: {
      readonly messageId?: string;
      readonly runId?: string;
      readonly authorRole?: string;
      readonly snippet?: string;
    };
  }): ThreadItem {
    const rawTitle = hit.title.trim();
    const isMainRouter =
      hit.threadOrigin === "router" &&
      Boolean(hit.threadId) &&
      hit.threadId === this.navigation.mainRouterConversationId?.();
    return {
      kind: "thread",
      key: `thread:${hit.threadId}`,
      threadId: hit.threadId,
      title: rawTitle || (isMainRouter ? mainConversationTitle() : untitledThread()),
      ...(!rawTitle ? { untitled: true } : {}),
      ...(hit.initialTitle ? { initialTitle: hit.initialTitle } : {}),
      ...(hit.threadOrigin ? { threadOrigin: hit.threadOrigin } : {}),
      snippet: cleanSnippetMarkdown(hit.bodyMatch?.snippet ?? ""),
      ...(hit.bodyMatch?.messageId ? { messageId: hit.bodyMatch.messageId } : {}),
      ...(hit.bodyMatch?.runId ? { runId: hit.bodyMatch.runId } : {}),
      ...(hit.bodyMatch?.authorRole ? { authorRole: hit.bodyMatch.authorRole } : {}),
      createdAtMs: hit.createdAtMs,
    };
  }

  private async runThreads(text: string, status: "open" | "closed"): Promise<void> {
    const bucket = this.threadBuckets[status];
    bucket.queryKey = null;
    bucket.error = "";
    bucket.notice = "";
    bucket.nextCursor = "";
    bucket.loadingMore = false;
    bucket.loadMoreError = "";
    bucket.loadMorePaused = false;
    this.syncThreadPaging(status);
    if (this.isThreadSearchAllowed() && this.threadSearchStatus() === status) {
      this.store.error = "";
      this.store.notice = "";
    }
    const controller = new AbortController();
    this.threadSearch?.abort();
    this.threadSearch = controller;
    this.abortThreadLoadMore();
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    this.store.loading = true;
    try {
      try {
        // Always include Assistant main & side conversations in global search regardless of the Tasks developer toggle.
        const result = await this.api.threads(text, true, status, signal);
        if (signal.aborted || this.threadSearch !== controller) return;
        const mapped: ThreadItem[] = result.hits.map(hit => this.mapThreadHit(hit));
        bucket.queryKey = text;
        bucket.items = mapped;
        bucket.nextCursor = result.nextCursor ?? "";
        bucket.notice = result.truncated ? t("common.commandPalette.truncatedNotice") : "";
        bucket.error = "";
        bucket.loadMoreError = "";
        this.syncThreadPaging(status);
        if (status === "closed") {
          this.store.archivedThreads = ref(mapped);
        }
        if (this.isThreadSearchAllowed() && this.threadSearchStatus() === status) {
          this.store.notice = bucket.notice;
          this.store.error = "";
        }
      } catch {
        if (signal.aborted || this.threadSearch !== controller) return;
        bucket.queryKey = text;
        bucket.items = [];
        bucket.nextCursor = "";
        bucket.notice = "";
        bucket.error = t("common.commandPalette.searchFailed");
        bucket.loadMoreError = "";
        this.syncThreadPaging(status);
        if (status === "closed") {
          this.store.archivedThreads = [];
        }
        if (this.isThreadSearchAllowed() && this.threadSearchStatus() === status) {
          this.store.notice = "";
          this.store.error = bucket.error;
        }
      }
      this.compose();
      if (this.store.activeTab === "tasks") this.chooseFirst();
    } finally {
      if (this.threadSearch === controller) {
        this.threadSearch = undefined;
        this.store.loading = false;
      }
    }
  }

  private async loadMoreThreads(status: "open" | "closed"): Promise<void> {
    const bucket = this.threadBuckets[status];
    if (
      this.store.loading ||
      this.threadSearchTimer ||
      bucket.loadingMore ||
      bucket.loadMoreError ||
      bucket.loadMorePaused ||
      !bucket.nextCursor ||
      bucket.queryKey === null
    ) {
      return;
    }
    const queryText = bucket.queryKey;
    const controller = new AbortController();
    this.abortThreadLoadMore();
    this.threadLoadMore = controller;
    this.threadLoadMoreStatus = status;
    bucket.loadingMore = true;
    bucket.loadMoreError = "";
    bucket.loadMorePaused = false;
    this.syncThreadPaging(status);
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    try {
      const seen = new Set(bucket.items.map(item => item.threadId));
      const added: ThreadItem[] = [];
      let cursor = bucket.nextCursor;
      let truncated = false;
      for (let attempt = 0; attempt < MAX_EMPTY_DEDUP_PAGES && cursor; attempt++) {
        const result = await this.api.threads(queryText, true, status, signal, cursor);
        if (signal.aborted || this.threadLoadMore !== controller) return;
        if (result.truncated) truncated = true;
        for (const hit of result.hits) {
          if (seen.has(hit.threadId)) continue;
          seen.add(hit.threadId);
          added.push(this.mapThreadHit(hit));
        }
        cursor = result.nextCursor ?? "";
        bucket.nextCursor = cursor;
        if (added.length > 0 || !cursor) break;
      }
      if (signal.aborted || this.threadLoadMore !== controller) return;
      if (added.length > 0) {
        const nextItems = [...bucket.items, ...added];
        bucket.items = nextItems;
        if (status === "closed") {
          this.store.archivedThreads = ref(nextItems);
        } else {
          this.compose();
        }
      }
      if (truncated && !bucket.notice) {
        bucket.notice = t("common.commandPalette.truncatedNotice");
        if (this.isThreadSearchAllowed() && this.threadSearchStatus() === status) {
          this.store.notice = bucket.notice;
        }
      }
      bucket.loadMoreError = "";
      bucket.loadMorePaused = added.length === 0 && Boolean(cursor);
      this.syncThreadPaging(status);
    } catch {
      if (signal.aborted || this.threadLoadMore !== controller) return;
      bucket.loadMoreError = t("common.commandPalette.searchFailed");
      this.syncThreadPaging(status);
    } finally {
      if (this.threadLoadMore === controller) {
        this.threadLoadMore = undefined;
        this.threadLoadMoreStatus = null;
        bucket.loadingMore = false;
        this.syncThreadPaging(status);
      }
    }
  }

  /** Server-side Outputs search across linked PRs, web previews, published outputs, and Drive files. */
  private async runOutputs(text: string): Promise<void> {
    const controller = new AbortController();
    this.outputsSearch?.abort();
    this.outputsSearch = controller;
    this.abortOutputsLoadMore();
    this.outputsNextCursor = "";
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    this.store.outputsPending = false;
    this.store.outputsLoading = true;
    this.store.outputsError = "";
    this.store.outputsHasMore = false;
    this.store.outputsLoadMoreError = "";
    this.store.outputsLoadMorePaused = false;
    try {
      try {
        const result = await this.api.outputs(text, signal);
        if (signal.aborted || this.outputsSearch !== controller) return;
        this.lastServerSearchedOutputsText = text;
        this.outputsNextCursor = result.nextCursor ?? "";
        this.store.outputs = ref(result.items.map(mapOutputSearchItem));
        this.store.outputsLoaded = true;
        this.store.outputsError = "";
        this.store.outputsHasMore = Boolean(this.outputsNextCursor);
        this.store.outputsLoadMoreError = "";
        this.store.outputsLoadMorePaused = false;
      } catch {
        if (signal.aborted || this.outputsSearch !== controller) return;
        this.lastServerSearchedOutputsText = null;
        this.outputsNextCursor = "";
        this.store.outputs = ref([]);
        this.store.outputsLoaded = true;
        this.store.outputsError = t("common.commandPalette.searchFailed");
        this.store.outputsHasMore = false;
        this.store.outputsLoadMoreError = "";
        this.store.outputsLoadMorePaused = false;
      }
    } finally {
      if (this.outputsSearch === controller) {
        this.outputsSearch = undefined;
        this.store.outputsLoading = false;
      }
    }
  }

  private async loadMoreOutputs(): Promise<void> {
    if (
      !this.isOutputsSearchAllowed() ||
      this.store.outputsLoading ||
      this.store.outputsPending ||
      this.store.outputsLoadingMore ||
      this.store.outputsLoadMoreError ||
      this.store.outputsLoadMorePaused ||
      !this.outputsNextCursor ||
      this.lastServerSearchedOutputsText === null
    ) {
      return;
    }
    const text = this.lastServerSearchedOutputsText;
    const controller = new AbortController();
    this.abortOutputsLoadMore();
    this.outputsLoadMore = controller;
    this.store.outputsLoadingMore = true;
    this.store.outputsLoadMoreError = "";
    this.store.outputsLoadMorePaused = false;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    try {
      const page = await fetchNextDedupedOutputPage({
        existingIds: this.store.outputs.map(item => item.id),
        initialCursor: this.outputsNextCursor,
        fetchPage: cursor => this.api.outputs(text, signal, cursor),
        mapItems: rawItems => rawItems.map(mapOutputSearchItem),
        isCancelled: () => signal.aborted || this.outputsLoadMore !== controller,
        onCursorAdvance: nextCursor => {
          this.outputsNextCursor = nextCursor;
        },
        maxEmptyPages: MAX_EMPTY_DEDUP_PAGES,
      });
      if (page.cancelled) return;
      if (page.added.length > 0) {
        this.store.outputs = ref([...this.store.outputs, ...page.added]);
      }
      this.store.outputsHasMore = Boolean(this.outputsNextCursor);
      this.store.outputsLoadMoreError = "";
      this.store.outputsLoadMorePaused = page.paused;
    } catch {
      if (signal.aborted || this.outputsLoadMore !== controller) return;
      this.store.outputsHasMore = Boolean(this.outputsNextCursor);
      this.store.outputsLoadMoreError = t("common.commandPalette.searchFailed");
    } finally {
      if (this.outputsLoadMore === controller) {
        this.outputsLoadMore = undefined;
        this.store.outputsLoadingMore = false;
      }
    }
  }

  /** Server-side Sources search, strictly gated on the active Sources tab. Never wakes a sandbox. */
  private async runSources(query: string): Promise<void> {
    if (!this.store.open || !this.isSourceSearchAllowed()) return;
    const controller = new AbortController();
    this.sourceSearch?.abort();
    this.sourceSearch = controller;
    this.abortSourceLoadMore();
    this.sourcesNextCursor = "";
    this.sourcesQueryKey = query;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    this.store.sourcesPending = false;
    this.store.sourcesLoading = true;
    this.store.sourcesError = "";
    this.store.sourcesHasMore = false;
    this.store.sourcesLoadMoreError = "";
    this.store.sourcesLoadMorePaused = false;
    try {
      const result = await this.api.sources(query, signal);
      if (signal.aborted || this.sourceSearch !== controller || !this.store.open || !this.isSourceSearchAllowed()) {
        return;
      }
      this.sourcesNextCursor = result.nextCursor ?? "";
      this.store.sources = ref(result.items);
      this.store.sourcesTotal = result.total;
      this.store.sourcesError = "";
      this.store.sourcesHasMore = Boolean(this.sourcesNextCursor);
      this.store.sourcesLoadMoreError = "";
      this.store.sourcesLoadMorePaused = false;
    } catch {
      if (signal.aborted || this.sourceSearch !== controller || !this.store.open || !this.isSourceSearchAllowed()) {
        return;
      }
      this.sourcesNextCursor = "";
      this.store.sources = ref([]);
      this.store.sourcesTotal = 0;
      this.store.sourcesError = t("common.commandPalette.sources.loadError");
      this.store.sourcesHasMore = false;
      this.store.sourcesLoadMoreError = "";
      this.store.sourcesLoadMorePaused = false;
    } finally {
      if (this.sourceSearch === controller) {
        this.sourceSearch = undefined;
        this.store.sourcesLoading = false;
      }
    }
  }

  private async loadMoreSources(): Promise<void> {
    if (
      !this.store.open ||
      !this.isSourceSearchAllowed() ||
      this.store.sourcesLoading ||
      this.store.sourcesPending ||
      this.store.sourcesLoadingMore ||
      this.store.sourcesLoadMoreError ||
      this.store.sourcesLoadMorePaused ||
      !this.sourcesNextCursor
    ) {
      return;
    }
    const query = this.sourcesQueryKey;
    const controller = new AbortController();
    this.abortSourceLoadMore();
    this.sourceLoadMore = controller;
    this.store.sourcesLoadingMore = true;
    this.store.sourcesLoadMoreError = "";
    this.store.sourcesLoadMorePaused = false;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    try {
      const seen = new Set(this.store.sources.map(item => item.id));
      const added: typeof this.store.sources[number][] = [];
      let cursor = this.sourcesNextCursor;
      let total = this.store.sourcesTotal;
      for (let attempt = 0; attempt < MAX_EMPTY_DEDUP_PAGES && cursor; attempt++) {
        const result = await this.api.sources(query, signal, cursor);
        if (signal.aborted || this.sourceLoadMore !== controller || !this.store.open || !this.isSourceSearchAllowed()) {
          return;
        }
        total = result.total;
        for (const item of result.items) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          added.push(item);
        }
        cursor = result.nextCursor ?? "";
        this.sourcesNextCursor = cursor;
        if (added.length > 0 || !cursor) break;
      }
      if (signal.aborted || this.sourceLoadMore !== controller || !this.store.open || !this.isSourceSearchAllowed()) {
        return;
      }
      if (added.length > 0) {
        this.store.sources = ref([...this.store.sources, ...added]);
      }
      this.store.sourcesTotal = total;
      this.store.sourcesHasMore = Boolean(this.sourcesNextCursor);
      this.store.sourcesLoadMoreError = "";
      this.store.sourcesLoadMorePaused = added.length === 0 && Boolean(this.sourcesNextCursor);
    } catch {
      if (signal.aborted || this.sourceLoadMore !== controller || !this.store.open || !this.isSourceSearchAllowed()) {
        return;
      }
      this.store.sourcesHasMore = Boolean(this.sourcesNextCursor);
      this.store.sourcesLoadMoreError = t("common.commandPalette.sources.loadError");
    } finally {
      if (this.sourceLoadMore === controller) {
        this.sourceLoadMore = undefined;
        this.store.sourcesLoadingMore = false;
      }
    }
  }
}
