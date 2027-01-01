import { proxy, ref, subscribe } from "valtio/vanilla";
import type { IInstantiationService } from "@dokod/infra/di";
import {
  resolveTaskWorkspaceEnvironment,
  type TaskWorkspaceEnvironment,
} from "../../../shared/taskWorkspaceLocation";
import {
  createSubTaskSidebarContent,
  IAgentWorkbench,
  readListedThreads,
  type AgentWorkbenchService,
} from "../../agent/contract";
import {
  IAssistantArchivedHistory,
  IAssistantService,
  type ArchivedHistoryController,
} from "../../assistant/contract";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { IDriveItemViewer } from "../../drive/contract";
import { IWebPreview } from "../../web-preview/contract";
import { ICommandPalette, type CommandPaletteService, type PaletteTab } from "../contract";
import type { PaletteArchivedItem } from "../domain/paletteArchived";
import {
  buildOutputLocateTarget,
  type PaletteOutputItem,
} from "../domain/paletteOutputs";
import { openOutputSearchItem } from "../../../shared/outputSearchItems";
import type { PaletteSourceItem } from "../domain/paletteSources";

/** Trailing throttle window for background store mutations while the palette is open. */
export const PALETTE_RECOMPUTE_THROTTLE_MS = 160;

export interface PaletteContextState {
  taskEnvironments: ReadonlyMap<string, TaskWorkspaceEnvironment>;
  archived: readonly PaletteArchivedItem[];
  archivedLoading: boolean;
  archivedLoaded: boolean;
  archivedError: string;
  unarchivingIds: ReadonlySet<string>;
  activeConversationId: string;
  mainRouterConversationId: string;
}

export interface PaletteContextViewInput {
  readonly open: boolean;
  readonly activeTab: PaletteTab;
  readonly locale?: string;
}

export type PalettePullRequestOpener = (
  repository: string,
  number: number,
  externalUrl?: string,
) => boolean;

export interface PaletteContextControllerOptions {
  readonly container: IInstantiationService;
  readonly getAssistantScope?: () => IInstantiationService | null;
  readonly subscribeAssistantScope?: (listener: () => void) => () => void;
  readonly openPullRequest?: PalettePullRequestOpener;
  readonly openExternalUrl?: (url: string) => void;
  readonly recomputeThrottleMs?: number;
}

type DirtyDomain = "taskEnvironments";

function reconcileTaskEnvironments(
  prev: ReadonlyMap<string, TaskWorkspaceEnvironment>,
  next: Map<string, TaskWorkspaceEnvironment>,
): ReadonlyMap<string, TaskWorkspaceEnvironment> {
  if (prev.size === 0 && next.size === 0) return prev;
  let allSame = prev.size === next.size;
  for (const [id, env] of next) {
    const existing = prev.get(id);
    if (
      existing &&
      existing.location === env.location &&
      existing.workspaceName === env.workspaceName
    ) {
      next.set(id, existing);
    } else {
      allSame = false;
    }
  }
  return allSame ? prev : next;
}

function defaultOpenExternalUrl(url: string): void {
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/**
 * Application-layer controller for the `⌘K` Command Palette's task environment tags
 * and Output/Source/Archived activation actions.
 *
 * Tasks, Outputs, Sources, and Archived searches are all server-driven via
 * `CommandPaletteService`, so this controller never subscribes to connector/GitHub
 * stores, watches runOutputs, or pre-hydrates tab metadata.
 * Never wakes a sleeping sandbox or extends a sandbox lease.
 */
export class PaletteContextController {
  readonly store = proxy<PaletteContextState>({
    taskEnvironments: ref(new Map()),
    archived: ref([]),
    archivedLoading: false,
    archivedLoaded: false,
    archivedError: "",
    unarchivingIds: ref(new Set()),
    activeConversationId: "",
    mainRouterConversationId: "",
  });

  private readonly commandPalette: CommandPaletteService;
  private readonly workbench: AgentWorkbenchService;
  private readonly driveViewer: IDriveItemViewer;
  private readonly webPreview: IWebPreview;
  private readonly sidebar: ICompanionSidebar;
  private readonly getAssistantScope?: () => IInstantiationService | null;
  private readonly subscribeAssistantScope?: (listener: () => void) => () => void;
  private readonly openExternalUrl: (url: string) => void;
  private readonly recomputeThrottleMs: number;
  private openPullRequest?: PalettePullRequestOpener;

  private open = false;
  private activeTab: PaletteTab = "tasks";
  private lastLocale: string | undefined;
  private generation = 0;
  private recomputeTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly dirty: Record<DirtyDomain, boolean> = {
    taskEnvironments: true,
  };

  private assistantService: IAssistantService | null = null;
  private archivedHistory: ArchivedHistoryController | null = null;

  private baseUnsubs: Array<() => void> = [];
  private assistantUnsubs: Array<() => void> = [];

  constructor(options: PaletteContextControllerOptions) {
    const resolved = options.container.invokeFunction((accessor) => ({
      commandPalette: accessor.get(ICommandPalette),
      workbench: accessor.get(IAgentWorkbench),
      driveViewer: accessor.get(IDriveItemViewer),
      webPreview: accessor.get(IWebPreview),
      sidebar: accessor.get(ICompanionSidebar),
    }));
    this.commandPalette = resolved.commandPalette;
    this.workbench = resolved.workbench;
    this.driveViewer = resolved.driveViewer;
    this.webPreview = resolved.webPreview;
    this.sidebar = resolved.sidebar;
    this.getAssistantScope = options.getAssistantScope;
    this.subscribeAssistantScope = options.subscribeAssistantScope;
    this.openPullRequest = options.openPullRequest;
    this.openExternalUrl = options.openExternalUrl ?? defaultOpenExternalUrl;
    this.recomputeThrottleMs = options.recomputeThrottleMs ?? PALETTE_RECOMPUTE_THROTTLE_MS;
  }

  setPullRequestOpener(opener: PalettePullRequestOpener | undefined): void {
    this.openPullRequest = opener;
  }

  /**
   * Synchronizes subscription lifecycle and task environment projections with palette UI state.
   * Supports repeated mount/cleanup cycles (e.g. React StrictMode effect replays).
   */
  syncView(view: PaletteContextViewInput): void {
    const wasOpen = this.open;
    const prevTab = this.activeTab;
    const localeChanged = view.locale !== undefined && this.lastLocale !== undefined && view.locale !== this.lastLocale;
    this.open = view.open;
    this.activeTab = view.activeTab;
    if (view.locale !== undefined) {
      this.lastLocale = view.locale;
    }

    if (!this.open) {
      if (wasOpen) {
        this.generation += 1;
        this.clearRecomputeTimer();
        this.teardownOpenSubscriptions();
        this.markAllDirty();
        if (this.store.taskEnvironments.size > 0) {
          this.store.taskEnvironments = ref(new Map());
        }
        if (this.store.archived.length > 0) {
          this.store.archived = ref([]);
        }
        this.store.archivedLoading = false;
        this.store.archivedLoaded = false;
        this.store.archivedError = "";
        if (this.store.unarchivingIds.size > 0) {
          this.store.unarchivingIds = ref(new Set());
        }
        this.store.activeConversationId = "";
        this.store.mainRouterConversationId = "";
      }
      return;
    }

    if (localeChanged) {
      this.markAllDirty();
    }

    if (!wasOpen) {
      this.markAllDirty();
      this.attachOpenSubscriptions();
    } else {
      this.syncAssistantService();
    }

    if (!wasOpen) {
      this.recomputeDomains({
        taskEnvironments: this.activeTab === "tasks" || this.activeTab === "archived",
      });
    } else if (prevTab !== this.activeTab || localeChanged) {
      this.clearRecomputeTimer();
      if (this.activeTab === "tasks" || this.activeTab === "archived") {
        this.dirty.taskEnvironments = true;
      }
      this.flushDirtyDomains();
    } else {
      this.flushDirtyDomains();
    }
  }

  /** Opens an Output item via its primary target (PR drawer, Drive viewer, web preview, external link, or locate fallback). */
  openOutput(item: PaletteOutputItem): void {
    openOutputSearchItem(item, {
      onBeforeOpen: () => this.commandPalette.close({ restoreFocus: false }),
      openPullRequest: this.openPullRequest,
      openDriveItem: (driveItemId) => this.driveViewer.openById(driveItemId),
      openAttachment: (target) => {
        if (!target.attachmentId) return;
        const scopeKey = this.sidebar.store.scopeKey;
        if (target.kind === "html" && scopeKey) {
          this.webPreview.openAttachment({
            scopeKey,
            attachmentId: target.attachmentId,
            name: target.title,
            mimeType: target.mimeType || "text/html",
            resolver: this.workbench.previewAttachments,
          });
          return;
        }
        const cached = this.workbench.previewAttachments.peekContent(target.attachmentId);
        this.driveViewer.openAttachment({
          attachmentId: target.attachmentId,
          name: target.title || cached?.fileName || target.attachmentId,
          mimeType: target.mimeType || cached?.mimeType || "",
          resolver: this.workbench.previewAttachments,
        });
      },
      openWebPreview: (url) => {
        const scopeKey = this.sidebar.store.scopeKey;
        if (!scopeKey) return false;
        if (openDesktopBrowserPanel(this.sidebar, scopeKey, url)) return true;
        return !this.webPreview.open(url, scopeKey);
      },
      openExternalUrl: this.openExternalUrl,
      locateOutput: (target) => this.locateOutput(target),
    });
  }

  /** Locates an Output item in the conversation Run or Task that produced it. */
  locateOutput(item: PaletteOutputItem): void {
    const target = buildOutputLocateTarget(item);
    if (!target) return;
    this.commandPalette.locateOutputInConversation(target);
  }

  /** Opens a linked Task thread in the Workbench Task drawer. */
  openTask(taskThreadId: string): void {
    if (!taskThreadId) return;
    this.commandPalette.close({ restoreFocus: false });
    void this.workbench.openById(taskThreadId).catch(() => undefined);
  }

  /** Activates a mounted Source item (opens its surface without waking any sandbox). */
  activateSource(source: PaletteSourceItem): void {
    if (source.kind === "workspace") {
      this.commandPalette.openSurface("workspaces");
      return;
    }
    if (source.kind === "connector") {
      this.commandPalette.openSurface("connectors");
      return;
    }
    if (source.kind === "channel") {
      this.commandPalette.openSurface("channels");
      return;
    }
    this.commandPalette.openSurface("workspaces");
  }

  /** Restores an archived task by reopening its Thread without waking any sandbox. */
  async unarchiveTask(threadId: string): Promise<boolean> {
    if (!threadId || !this.archivedHistory || this.store.unarchivingIds.has(threadId)) {
      return false;
    }
    const nextPending = new Set(this.store.unarchivingIds);
    nextPending.add(threadId);
    this.store.unarchivingIds = ref(nextPending);
    try {
      return await this.archivedHistory.unarchiveTask(threadId);
    } finally {
      if (this.store.unarchivingIds.has(threadId)) {
        const after = new Set(this.store.unarchivingIds);
        after.delete(threadId);
        this.store.unarchivingIds = ref(after);
      }
    }
  }

  /** Opens a delegated subtask detail panel from a Command Palette preview, anchoring its parent Task underneath. */
  openSubTask(input: {
    readonly rootThreadId: string;
    readonly childId: string;
    readonly title?: string;
    readonly agentKey?: string;
    readonly parentTitle?: string;
    readonly readOnly?: boolean;
  }): void {
    const rootThreadId = input.rootThreadId.trim();
    const childId = input.childId.trim();
    if (!rootThreadId || !childId) return;
    this.commandPalette.close({ restoreFocus: false });
    const scopeKey = this.sidebar.store.scopeKey;
    const content = createSubTaskSidebarContent(
      rootThreadId,
      childId,
      input.title,
      input.agentKey,
      { title: input.parentTitle, readOnly: input.readOnly },
    );
    if (
      scopeKey &&
      this.sidebar.store.open &&
      this.sidebar.store.content?.kind === content.kind &&
      this.sidebar.store.content.key === content.key
    ) {
      return;
    }
    void this.workbench.openById(rootThreadId).catch(() => undefined);
    if (scopeKey) {
      this.sidebar.open(scopeKey, content);
    }
  }

  /** Opens an archived task or archived Router conversation in the Workbench drawer, locating any matched message. */
  openArchivedItem(item: PaletteArchivedItem, terms?: readonly string[]): void {
    if (!item.threadId) return;
    this.commandPalette.close({ restoreFocus: false });
    const hasLocateTarget = Boolean(item.messageId || item.runId);
    const locateOptions = hasLocateTarget
      ? {
          ...(item.messageId ? { messageId: item.messageId } : {}),
          ...(item.runId ? { runId: item.runId } : {}),
          ...(item.authorRole ? { authorRole: item.authorRole } : {}),
          ...(terms?.length ? { terms } : {}),
        }
      : undefined;
    void this.workbench.openById(item.threadId, locateOptions).catch(() => undefined);
  }

  /** Stops active subscriptions; `syncView({ open: true, ... })` can cleanly reattach. */
  dispose(): void {
    this.generation += 1;
    this.open = false;
    this.clearRecomputeTimer();
    this.teardownOpenSubscriptions();
  }

  private markAllDirty(): void {
    this.dirty.taskEnvironments = true;
  }

  private clearRecomputeTimer(): void {
    if (this.recomputeTimer !== null) {
      clearTimeout(this.recomputeTimer);
      this.recomputeTimer = null;
    }
  }

  private markDirtyAndSchedule(...domains: DirtyDomain[]): void {
    let shouldSchedule = false;
    for (const domain of domains) {
      this.dirty[domain] = true;
      if (
        domain === "taskEnvironments" &&
        (this.activeTab === "tasks" || this.activeTab === "archived")
      ) {
        shouldSchedule = true;
      }
    }
    if (shouldSchedule) {
      this.scheduleRecompute();
    }
  }

  private attachOpenSubscriptions(): void {
    this.baseUnsubs.push(
      subscribe(this.workbench.store, () =>
        this.markDirtyAndSchedule("taskEnvironments"),
      ),
      subscribe(this.workbench.taskProgress.store, () =>
        this.markDirtyAndSchedule("taskEnvironments"),
      ),
      subscribe(this.workbench.computers.store.directory, () =>
        this.markDirtyAndSchedule("taskEnvironments"),
      ),
    );
    if (this.subscribeAssistantScope) {
      this.baseUnsubs.push(
        this.subscribeAssistantScope(() => {
          this.syncAssistantService();
          this.markDirtyAndSchedule("taskEnvironments");
        }),
      );
    }
    this.syncAssistantService();
  }

  private teardownOpenSubscriptions(): void {
    this.teardownAssistantSubscriptions();
    for (const unsub of this.baseUnsubs) unsub();
    this.baseUnsubs = [];
  }

  private syncAssistantService(): void {
    const scope = this.getAssistantScope?.();
    const next = scope
      ? scope.invokeFunction((accessor) => accessor.get(IAssistantService))
      : null;
    let nextArchived: ArchivedHistoryController | null = null;
    if (scope) {
      try {
        nextArchived = scope.invokeFunction((accessor) => accessor.get(IAssistantArchivedHistory));
      } catch {
        nextArchived = null;
      }
    }
    if (next === this.assistantService && nextArchived === this.archivedHistory) {
      return;
    }
    this.teardownAssistantSubscriptions();
    this.assistantService = next;
    this.archivedHistory = nextArchived;
    if (this.open && next) {
      const syncAssistantIds = () => {
        const activeConversationId = next.store.selectedRouterConversationId ?? "";
        if (this.store.activeConversationId !== activeConversationId) {
          this.store.activeConversationId = activeConversationId;
        }
        const mainRouterConversationId = next.store.agent?.mainRouterConversationId ?? "";
        if (this.store.mainRouterConversationId !== mainRouterConversationId) {
          this.store.mainRouterConversationId = mainRouterConversationId;
        }
      };
      syncAssistantIds();
      this.assistantUnsubs.push(subscribe(next.store, syncAssistantIds));
    }
  }

  private teardownAssistantSubscriptions(): void {
    for (const unsub of this.assistantUnsubs) unsub();
    this.assistantUnsubs = [];
    this.assistantService = null;
    this.archivedHistory = null;
  }

  private scheduleRecompute(): void {
    if (!this.open || this.recomputeTimer !== null) return;
    const gen = this.generation;
    this.recomputeTimer = setTimeout(() => {
      this.recomputeTimer = null;
      if (gen !== this.generation || !this.open) return;
      this.flushDirtyDomains();
    }, this.recomputeThrottleMs);
  }

  private flushDirtyDomains(): void {
    const needTaskEnvironments =
      (this.activeTab === "tasks" || this.activeTab === "archived") &&
      this.dirty.taskEnvironments;
    if (!needTaskEnvironments) return;
    this.recomputeDomains({
      taskEnvironments: needTaskEnvironments,
    });
  }

  private recomputeDomains(domains: {
    readonly taskEnvironments: boolean;
  }): void {
    const directoryStore = this.workbench.computers.store.directory;
    const assistantStore = this.assistantService?.store;

    const activeConversationId = assistantStore?.selectedRouterConversationId ?? "";
    if (this.store.activeConversationId !== activeConversationId) {
      this.store.activeConversationId = activeConversationId;
    }
    const mainRouterConversationId = assistantStore?.agent?.mainRouterConversationId ?? "";
    if (this.store.mainRouterConversationId !== mainRouterConversationId) {
      this.store.mainRouterConversationId = mainRouterConversationId;
    }

    const mergedThreadsById = readListedThreads(this.workbench).byId;

    if (domains.taskEnvironments) {
      const computerById = new Map(
        directoryStore.computers.map(computer => [computer.computerId, computer] as const),
      );
      const taskEnvironments = new Map<string, TaskWorkspaceEnvironment>();
      for (const [id, thread] of mergedThreadsById) {
        const environment = resolveTaskWorkspaceEnvironment({ workspaceComputerId: thread.workspaceComputerId, computerById });
        if (environment) taskEnvironments.set(id, environment);
      }
      const nextEnvs = reconcileTaskEnvironments(this.store.taskEnvironments, taskEnvironments);
      if (nextEnvs !== this.store.taskEnvironments) {
        this.store.taskEnvironments = ref(nextEnvs);
      }
      this.dirty.taskEnvironments = false;
    }
  }
}
