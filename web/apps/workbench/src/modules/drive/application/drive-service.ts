import { DokodClientError, DokodServerError, DriveLinkValidationError, dokodRequestTimeoutMs, unconfirmedCode } from "@dokod/sdk";
import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import type { PreparedFileViewerHtml, ResolvedFileViewerImage } from "@dokod/file-viewer/react";
import { t } from "../../../i18n";
import { preloadChatImageUrl } from "../../../shared/chat/imagePreloadCache";
import {
  driveRevisionContentCacheKey,
  evictCachedFileContent,
  isSaveDataEnabled,
  prefetchFileContent,
  shouldSkipBackgroundPreload,
} from "../../../shared/fileContentPreloadCache";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import { DrivePreviewSession } from "./drive-preview";
import { DrivePreviewSourceCache } from "./drive-preview-source-cache";
import type { DriveLinkFile, DriveResourceFile } from "../domain/models";
import type { DrivePreviewPort } from "../ports/preview";
import { proxy } from "valtio/vanilla";
import type { Snapshot } from "valtio";
import type {
  DialogAction,
  DirectoryView,
  DriveDialog,
  DriveDropEntry,
  DriveNotice,
  DriveSnapshot,
  IDriveItemSummaryCatalog,
  IDrivePreviewSourceCache,
  IDriveService,
  IDriveSaves,
  IDriveUploads,
  RowAction,
} from "../contract";
import {
  DriveViewError, matchesDriveFailure,
  defaultSort,
  detectNativeJxlSupport,
  failure,
  isAborted,
  isJxlImageResource,
  isPreviewImageResource,
  peekNativeJxlSupport,
  searchQueryTooLong,
  validName,
  type DriveItem,
  type DriveSort,
} from "../domain/models";
import type { DriveApi } from "../ports/drive";
import { normalizeLinkURL } from "../domain/links";
const MAX_CACHED_DIRECTORIES = 16;
const MAX_CACHED_ITEMS = 2000;
const MAX_IDLE_DIRECTORY_IMAGE_PRELOADS = 6;
const SEARCH_DEBOUNCE_MS = 220;
const SEARCH_PAGE_SIZE = 50;
const SEARCH_SCOPE_KEY = "__search__";

function renameItemPath(
  prevPath: string,
  prevName: string,
  nextName: string,
): string {
  if (!prevPath) return "";
  if (prevPath.endsWith("/" + prevName)) {
    return prevPath.slice(0, -prevName.length) + nextName;
  }
  return prevPath;
}

function buildMovedPath(
  destinationId: string,
  destinationPath: readonly { id: string; name: string }[] | undefined,
  name: string,
): string {
  if (destinationId === "root") return "/" + name;
  if (!destinationPath || destinationPath.length === 0) return "";
  return "/" + destinationPath.map((crumb) => crumb.name).join("/") + "/" + name;
}

const emptyDirectory = (): DirectoryView => ({
  items: [],
  nextCursor: "",
  loading: false,
  refreshing: false,
  loadingMore: false,
  error: "",
  loaded: false,
});
export interface DriveNavigation {
  open(folderId: string, trash: boolean): void;
  download(url: string, fileName: string): Promise<unknown>;
  reserveLinkTab(): { navigate(url: string): void; close(): void } | null;
  /** True when new windows open in the system browser instead of a popup handle. */
  opensExternally(): boolean;
  openExternal(url: string): void;
}
interface TrashedItem {
  item: DriveItem;
  /** When the user asked for it; responses can arrive in another order. */
  order: number;
  index: number;
  /** The list it was removed from, see `listKey`. */
  list: string;
}
/** `inTrash` is true only when the server confirmed the item is still there. */
type MutationOutcome =
  | { ok: true; saved: DriveItem | null }
  | { ok: false; error: unknown; inTrash: boolean };
const RESTORED_HIGHLIGHT_MS = 1600;

const parentOf = (item: DriveItem) => item.parentId || "root";

function undoNotice(
  restored: readonly { entry: TrashedItem; saved: DriveItem }[],
  failed: readonly { name: string; error: unknown; inTrash: boolean }[],
): DriveNotice | null {
  if (failed.length) {
    const inTrash = failed.every((item) => item.inTrash);
    const key = !inTrash
      ? "drive.undo.failedUnconfirmed"
      : restored.length
        ? "drive.undo.failedPartly"
        : failed.length > 1
          ? "drive.undo.failedMany"
          : "drive.undo.failed";
    return {
      kind: "error",
      message: t(key, {
        name: failed[0]!.name,
        count: failed.length,
        restored: restored.length,
        reason: failure(failed[0]!.error),
      }),
    };
  }
  if (!restored.length) return null;
  const { entry, saved } = restored[0]!;
  const many = restored.length > 1;
  // The server falls back to the root folder, or renames, when the original place is taken.
  const elsewhere = restored.some((item) => parentOf(item.saved) !== parentOf(item.entry.item));
  const renamed = restored.some((item) => item.saved.name !== item.entry.item.name);
  const message = many
    ? t(elsewhere || renamed ? "drive.undo.doneManyChanged" : "drive.undo.doneMany", {
        count: restored.length,
      })
    : elsewhere
      ? t("drive.undo.doneElsewhere", { name: saved.name })
      : renamed
        ? t("drive.dialog.successRenamed", { name: saved.name })
        : t("drive.undo.done", { name: entry.item.name });
  return { kind: "success", message };
}

export class DriveService implements IDriveService {
  declare readonly _serviceBrand: undefined;
  readonly store: Snapshot<DriveSnapshot>;
  private readonly state = proxy<DriveSnapshot>({
    folderId: "root",
    mode: "files",
    directory: emptyDirectory(),
    searchActive: false,
    searchMatchesQuery: false,
    searchQuery: "",
    loadedSearchQuery: "",
    search: emptyDirectory(),
    breadcrumbs: [],
    dialog: null,
    notice: null,
    trashUndo: null,
    restoredIds: [],
    preparingDrop: false,
    dropError: "",
    preview: null,
    canAdd: false,
    canSort: true,
    sort: { ...defaultSort },
    downloadingIds: {},
  });
  private readonly lifetime = new AbortController();
  private readonly requests = new Map<
    string,
    { controller: AbortController; promise: Promise<void> }
  >();
  private readonly items = new Map<string, DriveItem>();
  private readonly directories = new Map<
    string,
    { folder: string; sort: DriveSort; view: DirectoryView }
  >();
  private readonly itemMutationGen = new Map<string, number>();
  private readonly pendingOptimistic = new Map<
    string,
    {
      gen: number;
      folderKey: string;
      action: "trash" | "restore" | "delete" | "move" | "edit-link";
      kind: "remove" | "patch";
      item?: DriveItem;
    }
  >();
  private trashed: TrashedItem[] = [];
  private trashUndoSequence = 0;
  private trashOrder = 0;
  private restoredTimer: ReturnType<typeof setTimeout> | null = null;
  private sequence = 0;
  private destinationSequence = 0;
  private previewSequence = 0;
  private searchSequence = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private searchController: AbortController | null = null;
  private dropController: AbortController | null = null;
  private loadedSearchKey = "";
  private previewController: AbortController | null = null;
  private previewSession: DrivePreviewSession | null = null;
  private previewRefreshed = false;
  private readonly sharedPreviewSourceCache: IDrivePreviewSourceCache;
  private readonly ownsPreviewSourceCache: boolean;
  private cancelIdleWarm: (() => void) | null = null;
  private readonly stopUploads: () => void;
  private readonly stopSavedItems: () => void;
  constructor(
    private readonly api: DriveApi,
    private readonly uploads: IDriveUploads,
    private readonly navigation: DriveNavigation,
    private readonly previews: DrivePreviewPort,
    summaryCatalog?: Pick<IDriveItemSummaryCatalog, "onItemSaved">,
    previewSourceCache?: IDrivePreviewSourceCache,
    private readonly invalidateRootPrewarm?: () => void,
    private readonly saves?: Pick<IDriveSaves, "forgetRemoved">,
  ) {
    this.store = this.state;
    this.ownsPreviewSourceCache = !previewSourceCache;
    this.sharedPreviewSourceCache = previewSourceCache ?? new DrivePreviewSourceCache();
    this.stopUploads = uploads.onCommitted((parentId) => {
      this.invalidate([parentId]);
    });
    this.stopSavedItems =
      summaryCatalog?.onItemSaved((item) => {
        if (this.lifetime.signal.aborted || !item.id) return;
        this.cacheItem(item);
        const parentKey = item.parentId || "root";
        for (const cached of this.directories.values()) {
          if (cached.folder !== parentKey || !cached.view.loaded) continue;
          const existingIdx = cached.view.items.findIndex((it) => it.id === item.id);
          if (existingIdx >= 0) {
            cached.view.items = cached.view.items.map((it) =>
              it.id === item.id ? item : it,
            );
          } else {
            cached.view.items = [item, ...cached.view.items];
          }
        }
        // Saving an attachment can also create its task folder in the root.
        this.invalidate(parentKey === "root" ? [parentKey] : [parentKey, "root"], true);
      }) ?? (() => {});
  }
  openFolder(id: string, trash = false): void {
    const nextMode = trash ? "trash" : "files";
    if (id === this.state.folderId && nextMode === this.state.mode) {
      this.clearSearch();
    } else {
      this.cancelPendingSearch();
    }
    this.navigation.open(id, trash);
  }
  takeNotice(): DriveNotice | null {
    const notice = this.state.notice;
    this.state.notice = null;
    return notice;
  }
  /** Host route changes own URL identity; UI never fetches directory data. */
  activate(id: string, trash = false): void {
    if (this.lifetime.signal.aborted) return;
    const sequence = ++this.sequence;
    this.state.folderId = id;
    this.state.mode = trash ? "trash" : "files";
    this.resetSearchState();
    this.cancelPreparingDrop();
    this.closePreview();
    this.state.canAdd = !trash;
    this.state.canSort = !(trash && id === "root");
    const cachedCrumbs = id === "root" ? [] : this.cachedAncestors(id);
    this.state.breadcrumbs = cachedCrumbs ?? [];
    this.state.notice = null;
    this.state.dropError = "";
    const key = trash && id === "root" ? "trash" : id;
    this.state.directory = this.directory(key, this.currentSort()).view;
    void this.load(key, false, false, this.currentSort());
    if (id !== "root" && cachedCrumbs === null)
      void this.ancestors(id)
        .then((crumbs) => {
          if (sequence === this.sequence && !this.lifetime.signal.aborted) {
            this.state.breadcrumbs = crumbs;
          }
        })
        .catch(() => {
          // Breadcrumb lookup is auxiliary; keep navigating silently when it fails.
        });
  }
  async uploadDrop(
    read: (signal: AbortSignal) => Promise<readonly DriveDropEntry[]>,
  ): Promise<void> {
    if (!this.state.canAdd || this.state.preparingDrop || this.lifetime.signal.aborted) return;
    const parentId = this.state.folderId;
    const dropController = new AbortController();
    this.dropController = dropController;
    const signal = AbortSignal.any([this.lifetime.signal, dropController.signal]);
    this.state.dropError = "";
    this.state.preparingDrop = true;
    try {
      const entries = await read(signal);
      signal.throwIfAborted();
      if (entries.length) this.uploads.enqueueDrop(entries, parentId);
    } catch (error) {
      if (!signal.aborted && !isAborted(error) && !this.lifetime.signal.aborted) {
        this.state.dropError = failure(error);
      }
    } finally {
      if (this.dropController === dropController) {
        this.dropController = null;
        if (!this.lifetime.signal.aborted) {
          this.state.preparingDrop = false;
        }
      }
    }
  }
  cancelPreparingDrop(): void {
    const controller = this.dropController;
    if (!controller) return;
    this.dropController = null;
    controller.abort();
    if (!this.lifetime.signal.aborted) {
      this.state.preparingDrop = false;
    }
  }

  refresh(): void {
    if (this.isSearchActive()) {
      void this.runSearch(
        this.state.searchQuery.trim(),
        false,
        this.currentSort(),
      );
      return;
    }
    void this.load(this.key(), false, true, this.currentSort());
  }
  loadMore(): void {
    if (this.isSearchActive()) {
      void this.runSearch(
        this.state.searchQuery.trim(),
        true,
        this.currentSort(),
      );
      return;
    }
    void this.load(this.key(), true, false, this.currentSort());
  }
  setSort(order: DriveSort["order"], direction: DriveSort["direction"]): void {
    if (!this.state.canSort || this.lifetime.signal.aborted) return;
    this.state.sort = { order, direction };
    this.state.directory = this.directory(this.key(), this.currentSort()).view;
    this.syncSearchProjection();
    if (this.isSearchActive()) {
      void this.runSearch(
        this.state.searchQuery.trim(),
        false,
        this.currentSort(),
      );
      return;
    }
    void this.load(this.key(), false, false, this.currentSort());
  }
  setSearchQuery(value: string): void {
    if (this.lifetime.signal.aborted || this.state.mode !== "files") return;
    this.state.searchQuery = value;
    const trimmed = value.trim();
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    if (!trimmed) {
      this.cancelSearchRequest();
      this.loadedSearchKey = "";
      this.state.loadedSearchQuery = "";
      this.state.search = emptyDirectory();
      this.syncSearchProjection();
      this.ensureDirectoryLoaded();
      return;
    }
    if (searchQueryTooLong(trimmed)) {
      this.cancelSearchRequest();
      this.loadedSearchKey = "";
      this.state.loadedSearchQuery = "";
      this.state.search = {
        ...emptyDirectory(),
        error: t("drive.validation.searchQueryTooLong"),
      };
      this.syncSearchProjection();
      return;
    }
    const sort = this.currentSort();
    const targetKey = this.searchKey(trimmed, sort);
    if (
      targetKey === this.loadedSearchKey &&
      this.state.search.loaded &&
      !this.state.search.error &&
      !this.searchController
    ) {
      this.state.search.loading = false;
      this.state.search.refreshing = false;
      this.state.search.loadingMore = false;
      this.syncSearchProjection();
      return;
    }
    this.cancelSearchRequest();
    const hasVisibleResults =
      this.state.search.loaded && this.state.search.items.length > 0;
    if (!hasVisibleResults) {
      this.state.search.loaded = false;
      this.state.search.nextCursor = "";
    }
    this.state.search.loading = !hasVisibleResults;
    this.state.search.refreshing = hasVisibleResults;
    this.state.search.loadingMore = false;
    this.state.search.error = "";
    this.syncSearchProjection();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      if (!this.lifetime.signal.aborted && this.isSearchActive()) {
        void this.runSearch(
          this.state.searchQuery.trim(),
          false,
          this.currentSort(),
        );
      }
    }, SEARCH_DEBOUNCE_MS);
  }
  flushSearch(): void {
    if (this.lifetime.signal.aborted || !this.isSearchActive()) return;
    const trimmed = this.state.searchQuery.trim();
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
      void this.runSearch(trimmed, false, this.currentSort());
      return;
    }
    if (
      !this.searchController &&
      (this.state.search.error ||
        this.searchKey(trimmed, this.currentSort()) !== this.loadedSearchKey)
    ) {
      void this.runSearch(trimmed, false, this.currentSort());
    }
  }
  clearSearch(): void {
    this.resetSearchState();
    this.ensureDirectoryLoaded();
  }
  private cancelPendingSearch(): void {
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    this.cancelSearchRequest();
  }
  private resetSearchState(): void {
    this.cancelPendingSearch();
    this.loadedSearchKey = "";
    this.state.loadedSearchQuery = "";
    this.state.searchQuery = "";
    this.state.search = emptyDirectory();
    this.syncSearchProjection();
  }
  private syncSearchProjection(): void {
    const trimmed = this.state.searchQuery.trim();
    const active = this.state.mode === "files" && trimmed.length > 0;
    this.state.searchActive = active;
    this.state.searchMatchesQuery =
      active &&
      this.state.search.loaded &&
      this.loadedSearchKey === this.searchKey(trimmed, this.currentSort());
  }
  private ensureDirectoryLoaded(): void {
    if (this.lifetime.signal.aborted || this.state.directory.loaded) return;
    void this.load(this.key(), false, false, this.currentSort());
  }
  beginAction(action: DialogAction, item?: DriveItem): void {
    if (this.state.dialog?.busy) return;
    const source = item ?? null;
    const creating = action === "create" || action === "create-link";
    if (creating && this.state.mode === "trash") return;
    if (!creating && !source) return;
    if (action === "edit-link" && source?.contentSourceType !== "link") return;
    if (source?.state === "trashed" && action !== "delete") return;
    if (action === "delete" && source?.state !== "trashed") return;
    if (
      source?.state === "trashed" &&
      source.trashedRootId &&
      source.trashedRootId !== source.id
    )
      return;
    if (source?.kind === "folder" && action === "copy") return;
    this.state.dialog = {
      action,
      item: source,
      name: creating ? "" : (source?.name ?? ""),
      nameEdited: false,
      url: "",
      originalURL: "",
      loading: false,
      busy: false,
      error: "",
      destinationId: "root",
      parentId: this.state.folderId,
      destinationItems: [],
      destinationCursor: "",
      destinationLoading: false,
      destinationError: "",
      destinationPath: [],
    };
    if (action === "move" || action === "copy") this.browseDestination("root");
    if (action === "edit-link") this.reloadLink();
  }
  trash(item: DriveItem): void {
    if (
      this.lifetime.signal.aborted ||
      this.state.dialog?.busy ||
      item.state !== "active" ||
      this.pendingOptimistic.has(item.id)
    )
      return;
    void this.runOptimisticMutation(item, "trash");
  }
  restore(item: DriveItem): void {
    if (
      this.lifetime.signal.aborted ||
      this.state.dialog?.busy ||
      item.state !== "trashed" ||
      (item.trashedRootId && item.trashedRootId !== item.id) ||
      this.pendingOptimistic.has(item.id)
    )
      return;
    void this.runOptimisticMutation(item, "restore");
  }
  private listKey(): string {
    return this.isSearchActive()
      ? `search:${this.loadedSearchKey}`
      : this.queryKey(this.key(), this.currentSort());
  }
  private offerTrashUndo(entry: TrashedItem): void {
    this.trashed.push(entry);
    this.trashed.sort((a, b) => a.order - b.order);
    this.state.trashUndo = {
      id: this.state.trashUndo?.id ?? ++this.trashUndoSequence,
      name: this.trashed[0]!.item.name,
      count: this.trashed.length,
    };
  }
  /**
   * An item restored or deleted from the trash itself has nothing left to undo.
   * Deleting a folder for good also takes what was removed from inside it.
   */
  private forgetTrashed(target: DriveItem, deleted: boolean): void {
    const rest = this.trashed.filter(
      ({ item }) => item.id !== target.id && !(deleted && this.isInside(item, target)),
    );
    if (rest.length === this.trashed.length || !this.state.trashUndo) return;
    this.trashed = rest;
    this.state.trashUndo = rest.length
      ? { id: this.state.trashUndo.id, name: rest[0]!.item.name, count: rest.length }
      : null;
  }
  private isInside(item: DriveItem, folder: DriveItem): boolean {
    if (folder.kind !== "folder") return false;
    const seen = new Set<string>();
    let parentId = parentOf(item);
    while (parentId !== "root" && !seen.has(parentId)) {
      if (parentId === folder.id) return true;
      seen.add(parentId);
      const parent = this.items.get(parentId);
      // A folder never opened here, reached through search: only the path can tell.
      if (!parent) return Boolean(folder.path) && item.path.startsWith(`${folder.path}/`);
      parentId = parentOf(parent);
    }
    return false;
  }
  dismissTrashUndo(id: number): void {
    if (this.state.trashUndo?.id !== id) return;
    this.state.trashUndo = null;
    this.trashed = [];
  }
  async undoTrash(): Promise<void> {
    if (this.lifetime.signal.aborted || !this.state.trashUndo) return;
    // Latest first: a folder comes back before an item that was taken out of it earlier.
    const batch = this.trashed.reverse();
    this.trashed = [];
    this.state.trashUndo = null;
    const restored: { entry: TrashedItem; saved: DriveItem }[] = [];
    const failed: { name: string; error: unknown; inTrash: boolean }[] = [];
    for (const entry of batch) {
      const item: DriveItem = {
        ...entry.item,
        state: "trashed",
        trashedRootId: entry.item.id,
      };
      const outcome = await this.runOptimisticMutation(item, "restore", { undo: true });
      if (this.lifetime.signal.aborted) return;
      if (!outcome) continue;
      if (outcome.ok) restored.push({ entry, saved: outcome.saved ?? entry.item });
      else failed.push({ name: item.name, error: outcome.error, inTrash: outcome.inTrash });
    }
    if (restored.length) this.showRestored(restored);
    const notice = undoNotice(restored, failed);
    if (notice) this.state.notice = notice;
  }
  private showRestored(restored: { entry: TrashedItem; saved: DriveItem }[]): void {
    const view = this.activeView();
    const list = this.listKey();
    const items = [...view.items];
    for (const { entry, saved } of restored) {
      if (
        entry.list === list &&
        entry.index >= 0 &&
        entry.index <= items.length &&
        parentOf(saved) === parentOf(entry.item) &&
        !items.some(({ id }) => id === saved.id)
      )
        items.splice(entry.index, 0, saved);
    }
    view.items = items;
    if (this.restoredTimer !== null) clearTimeout(this.restoredTimer);
    this.state.restoredIds = restored.map(({ saved }) => saved.id);
    this.restoredTimer = setTimeout(() => {
      this.restoredTimer = null;
      this.state.restoredIds = [];
    }, RESTORED_HIGHLIGHT_MS);
    this.invalidate(
      [
        this.state.folderId,
        "root",
        "trash",
        ...restored.flatMap(({ entry, saved }) => [parentOf(entry.item), parentOf(saved)]),
      ],
      true,
    );
  }
  actionsFor(item: DriveItem): readonly RowAction[] {
    const result: RowAction[] =
      item.kind === "file"
        ? item.contentSourceType === "link"
          ? ["open-link"]
          : ["download"]
        : [];
    if (item.state === "active" && item.contentSourceType === "link")
      result.push("edit-link");
    if (item.state === "active")
      result.push(
        "rename",
        "move",
        ...(item.kind === "file" ? ["copy" as const] : []),
        "trash",
      );
    else if (!item.trashedRootId || item.trashedRootId === item.id)
      result.push("restore", "delete");
    return result;
  }
  closeDialog(): void {
    if (!this.state.dialog?.busy) {
      this.destinationSequence++;
      this.state.dialog = null;
    }
  }
  setName(name: string): void {
    if (this.state.dialog && !this.state.dialog.busy) {
      this.state.dialog.name = name;
      this.state.dialog.nameEdited = true;
      this.state.dialog.error = "";
    }
  }
  setURL(url: string): void {
    const dialog = this.state.dialog;
    if (!dialog || dialog.busy || dialog.loading) return;
    if (dialog.action === "edit-link" && !dialog.originalURL) return;
    dialog.url = url;
    dialog.error = "";
    if (dialog.action === "create-link" && !dialog.nameEdited) {
      try {
        dialog.name = new URL(normalizeLinkURL(url)).hostname;
      } catch {
        dialog.name = "";
      }
    }
  }
  reloadLink(): void {
    const dialog = this.state.dialog;
    if (
      !dialog ||
      dialog.action !== "edit-link" ||
      !dialog.item ||
      dialog.loading ||
      dialog.busy
    )
      return;
    dialog.loading = true;
    dialog.error = "";
    void this.readLink(dialog)
      .catch((error) => {
        if (
          this.state.dialog === dialog &&
          !this.lifetime.signal.aborted &&
          !isAborted(error)
        )
          dialog.error = failure(error);
      })
      .finally(() => {
        if (this.state.dialog === dialog && !this.lifetime.signal.aborted)
          dialog.loading = false;
      });
  }
  private async readLink(dialog: DriveDialog): Promise<void> {
    if (!dialog.item) return;
    const latest = await this.api.item(dialog.item.id, this.lifetime.signal);
    if (this.state.dialog !== dialog || this.lifetime.signal.aborted) return;
    if (latest.kind !== "file" || latest.contentSourceType !== "link")
      throw new DriveViewError("DRIVE_CONTENT_SOURCE_TYPE_MISMATCH");
    if (latest.state !== "active")
      throw new DriveViewError("DRIVE_ITEM_TRASHED");
    const content = await this.api.content(latest, false, this.lifetime.signal);
    if (this.state.dialog !== dialog || this.lifetime.signal.aborted) return;
    dialog.item = latest;
    dialog.url = content.url;
    dialog.originalURL = content.url;
  }
  browseDestination(id: string): void {
    void this.destination(id, false);
  }
  loadDestinationMore(): void {
    const dialog = this.state.dialog;
    if (dialog) void this.destination(dialog.destinationId, true);
  }
  async submit(): Promise<void> {
    const dialog = this.state.dialog;
    if (!dialog || dialog.busy || dialog.loading) return;
    if (dialog.action === "edit-link" && !dialog.originalURL) return;
    let linkURL = "";
    if (dialog.action === "create-link" || dialog.action === "edit-link") {
      if (!dialog.url.trim()) {
        dialog.error = t("drive.dialog.urlRequired");
        return;
      }
      try {
        linkURL =
          dialog.action === "edit-link" && dialog.url === dialog.originalURL
            ? dialog.url
            : normalizeLinkURL(dialog.url);
      } catch (error) {
        dialog.error = failure(error);
        return;
      }
      if (
        dialog.action === "edit-link" &&
        (dialog.item?.contentSourceType !== "link" ||
          dialog.item.state !== "active")
      )
        return;
      if (dialog.action === "edit-link") {
        let normalizedOriginal = dialog.originalURL.trim();
        try {
          normalizedOriginal = normalizeLinkURL(dialog.originalURL);
        } catch {
          // Keep trimmed original URL if it was stored non-canonically.
        }
        if (
          dialog.url.trim() === dialog.originalURL.trim() ||
          linkURL === dialog.originalURL ||
          linkURL === normalizedOriginal
        ) {
          return;
        }
      }
    }
    if (["create", "create-link", "rename"].includes(dialog.action)) {
      const error = validName(dialog.name);
      if (error) {
        dialog.error = error;
        return;
      }
    }
    if (
      ["move", "copy"].includes(dialog.action) &&
      (dialog.destinationLoading || dialog.destinationError)
    )
      return;

    const { item, action } = dialog;
    if (action === "rename") {
      if (!item) return;
      if (
        dialog.name.normalize("NFC").trim() ===
        item.name.normalize("NFC").trim()
      ) {
        return;
      }
      await this.submitRename(dialog, item);
      return;
    }
    if (
      action === "delete" ||
      action === "move" ||
      action === "edit-link"
    ) {
      if (!item) return;
      await this.runOptimisticMutation(item, action, {
        dialog,
        destinationId: dialog.destinationId,
        linkURL,
      });
      return;
    }

    dialog.busy = true;
    dialog.error = "";
    try {
      let saved: DriveItem | null;
      if (action === "create" || action === "create-link")
        saved = await this.api.create(
          {
            parentId: dialog.parentId,
            name: dialog.name,
            ...(action === "create"
              ? { kind: "folder" as const }
              : {
                  kind: "file" as const,
                  contentSourceType: "link" as const,
                  url: linkURL,
                }),
          },
          this.lifetime.signal,
        );
      else if (item)
        saved = await this.api.mutate(
          item.id,
          action,
          { parentId: dialog.destinationId },
          this.lifetime.signal,
        );
      else return;
      if (this.lifetime.signal.aborted) return;
      if (this.state.dialog === dialog) this.state.dialog = null;
      const message =
        saved &&
        saved.name !==
          (["create", "create-link"].includes(action)
            ? dialog.name
            : item?.name)
          ? t("drive.dialog.successRenamed", { name: saved.name })
          : t("drive.dialog.success");
      this.state.notice = { kind: "success", message };
      if (saved) this.items.set(saved.id, saved);
      this.invalidate([
        this.state.folderId,
        "root",
        "trash",
        ...(item ? [item.parentId] : []),
        ...(saved ? [saved.parentId] : []),
      ]);
    } catch (error) {
      if (
        !isAborted(error) &&
        !this.lifetime.signal.aborted &&
        this.state.dialog === dialog
      ) {
        dialog.error = failure(error);
      }
    } finally {
      if (!this.lifetime.signal.aborted) dialog.busy = false;
    }
  }

  private isUncertainDriveError(error: unknown): boolean {
    if (isAborted(error)) return false;
    if (error instanceof DriveViewError) return error.messageKey === "INVALID_RESPONSE";
    if (error instanceof DriveLinkValidationError) return false;
    if (error instanceof DokodClientError) return error.uncertain || error.kind === "INVALID_RESPONSE";
    if (!(error instanceof DokodServerError) || error.uncertain) return true;
    return unconfirmedCode(error.reason) || error.reason === "UNAVAILABLE";
  }

  private async submitRename(
    dialog: DriveDialog,
    item: DriveItem,
  ): Promise<void> {
    const targetName = dialog.name;
    const normalizedTargetName = targetName.normalize("NFC").trim();
    const prevItem: DriveItem = { ...item };
    const inSearch = this.isSearchActive();
    const targetView = inSearch ? this.state.search : this.state.directory;
    const targetFolderKey = inSearch ? SEARCH_SCOPE_KEY : this.key();
    const targetSearchKey = inSearch ? this.loadedSearchKey : "";
    const gen = (this.itemMutationGen.get(item.id) ?? 0) + 1;
    this.itemMutationGen.set(item.id, gen);

    const canPatchTargetView = () =>
      !inSearch ||
      (this.state.search === targetView &&
        this.loadedSearchKey === targetSearchKey);

    const patchItemAcrossViews = (nextItem: DriveItem) => {
      if (canPatchTargetView()) {
        targetView.items = targetView.items.map((it) =>
          it.id === nextItem.id ? nextItem : it,
        );
      }
      if (
        inSearch &&
        this.state.directory.items.some((it) => it.id === nextItem.id)
      ) {
        this.state.directory.items = this.state.directory.items.map((it) =>
          it.id === nextItem.id ? nextItem : it,
        );
      }
      if (
        this.state.breadcrumbs.some((crumb) => crumb.id === nextItem.id)
      ) {
        this.state.breadcrumbs = this.state.breadcrumbs.map((crumb) =>
          crumb.id === nextItem.id
            ? { ...crumb, name: nextItem.name }
            : crumb,
        );
      }
    };

    const settleSuccess = (saved: DriveItem | null) => {
      if (this.state.dialog === dialog) {
        this.destinationSequence++;
        this.state.dialog = null;
      }
      const isLatest = this.itemMutationGen.get(item.id) === gen;
      let resolvedSaved = saved;
      if (saved && !saved.path && prevItem.path) {
        resolvedSaved = {
          ...saved,
          path: renameItemPath(prevItem.path, prevItem.name, saved.name),
        };
      }
      if (resolvedSaved && isLatest) {
        this.cacheItem(resolvedSaved);
        patchItemAcrossViews(resolvedSaved);
      }
      const message =
        resolvedSaved && resolvedSaved.name !== normalizedTargetName
          ? t("drive.dialog.successRenamed", { name: resolvedSaved.name })
          : t("drive.dialog.success");
      this.state.notice = { kind: "success", message };
      this.invalidate(
        [
          ...(inSearch ? [] : [targetFolderKey]),
          this.state.folderId,
          "root",
          "trash",
          prevItem.parentId,
          ...(resolvedSaved ? [resolvedSaved.parentId] : []),
        ],
        true,
      );
    };

    dialog.busy = true;
    dialog.error = "";
    try {
      const saved = await this.api.mutate(
        item.id,
        "rename",
        { name: targetName },
        this.lifetime.signal,
      );
      if (this.lifetime.signal.aborted) return;
      settleSuccess(saved);
    } catch (error) {
      if (isAborted(error) || this.lifetime.signal.aborted) return;
      if (this.isUncertainDriveError(error)) {
        try {
          const latest = await this.api.item(item.id, this.lifetime.signal);
          if (this.lifetime.signal.aborted) return;
          if (this.itemMutationGen.get(item.id) !== gen) return;
          if (latest.state === "active" && latest.name === normalizedTargetName) {
            settleSuccess(latest);
            return;
          }
          if (latest.state === "trashed") {
            if (this.state.dialog === dialog) {
              dialog.error = failure(new DriveViewError("DRIVE_ITEM_TRASHED"));
            }
            this.invalidate([this.state.folderId, "root", "trash", prevItem.parentId], true);
            return;
          }
        } catch (checkError) {
          if (this.lifetime.signal.aborted) return;
          if (
            this.itemMutationGen.get(item.id) === gen &&
            !isAborted(checkError) &&
            !this.isUncertainDriveError(checkError)
          ) {
            if (this.state.dialog === dialog) {
              dialog.error = failure(checkError);
            }
            return;
          }
        }
      }
      if (this.state.dialog === dialog) {
        dialog.error = failure(error);
      }
    } finally {
      if (!this.lifetime.signal.aborted) dialog.busy = false;
    }
  }

  private async runOptimisticMutation(
    item: DriveItem,
    action: "trash" | "restore" | "delete" | "move" | "edit-link",
    options: {
      dialog?: DriveDialog;
      destinationId?: string;
      linkURL?: string;
      /** The undo reports and refreshes once for its whole batch. */
      undo?: boolean;
    } = {},
  ): Promise<MutationOutcome | undefined> {
    if (action === "restore" || action === "delete") this.forgetTrashed(item, action === "delete");
    const order = ++this.trashOrder;
    const destinationId = options.destinationId ?? "";
    const destinationPath = options.dialog?.destinationPath;
    const linkURL = options.linkURL ?? "";
    const inSearch = this.isSearchActive();
    const targetView = inSearch ? this.state.search : this.state.directory;
    const targetFolderKey = inSearch ? SEARCH_SCOPE_KEY : this.key();
    const targetSearchKey = inSearch ? this.loadedSearchKey : "";
    const targetSort = this.currentSort();
    const prevItem: DriveItem = { ...item };
    // An undo leaves the list on screen, and any load of it, alone until it succeeds.
    const prevIndex = options.undo
      ? -1
      : targetView.items.findIndex((it) => it.id === item.id);
    const prevCachedItem = this.items.get(item.id);
    const list = this.listKey();
    const gen = (this.itemMutationGen.get(item.id) ?? 0) + 1;
    this.itemMutationGen.set(item.id, gen);

    const canPatchTargetView = () =>
      !inSearch ||
      (this.state.search === targetView &&
        this.loadedSearchKey === targetSearchKey);

    if (!options.undo) {
      if (inSearch) {
        this.cancelPendingSearch();
      } else {
        const currentQueryKey = this.queryKey(targetFolderKey, targetSort);
        this.requests.get(currentQueryKey)?.controller.abort();
        this.requests.delete(currentQueryKey);
      }
      targetView.refreshing = false;
      targetView.loadingMore = false;
    }

    if (options.dialog) {
      this.destinationSequence++;
      if (this.state.dialog === options.dialog) this.state.dialog = null;
    }

    const splicedOut =
      action === "trash" ||
      action === "restore" ||
      action === "delete" ||
      (!inSearch && action === "move" && destinationId !== prevItem.parentId);
    const patchedInSearchMove = inSearch && action === "move";

    if (action === "edit-link") {
      const patched: DriveItem = {
        ...prevItem,
        modifiedAt: new Date().toISOString(),
      };
      this.items.set(item.id, patched);
      this.pendingOptimistic.set(item.id, {
        gen,
        folderKey: targetFolderKey,
        action,
        kind: "patch",
        item: patched,
      });
      if (prevIndex !== -1) {
        targetView.items = targetView.items.map((it) =>
          it.id === item.id ? patched : it,
        );
      }
    } else if (patchedInSearchMove) {
      const patched: DriveItem = {
        ...prevItem,
        parentId: destinationId,
        path: buildMovedPath(destinationId, destinationPath, prevItem.name),
      };
      this.items.set(item.id, patched);
      this.pendingOptimistic.set(item.id, {
        gen,
        folderKey: targetFolderKey,
        action,
        kind: "patch",
        item: patched,
      });
      if (prevIndex !== -1) {
        targetView.items = targetView.items.map((it) =>
          it.id === item.id ? patched : it,
        );
      }
    } else if (splicedOut) {
      if (action === "delete") {
        this.items.delete(item.id);
      } else if (action === "move") {
        this.items.set(item.id, { ...prevItem, parentId: destinationId });
      } else {
        this.items.set(item.id, {
          ...prevItem,
          state: action === "trash" ? "trashed" : "active",
          trashedRootId: action === "trash" ? item.id : "",
        });
      }
      this.pendingOptimistic.set(item.id, {
        gen,
        folderKey: targetFolderKey,
        action,
        // Without an item, "patch" only marks an undo as pending and hides nothing.
        kind: options.undo ? "patch" : "remove",
      });
      if (prevIndex !== -1) {
        targetView.items = targetView.items.filter((it) => it.id !== item.id);
      }
    }

    const settleSuccess = (saved: DriveItem | null) => {
      if (this.pendingOptimistic.get(item.id)?.gen === gen) {
        this.pendingOptimistic.delete(item.id);
      }
      const isLatest = this.itemMutationGen.get(item.id) === gen;
      let resolvedSaved = saved;
      if (saved && !saved.path) {
        if (action === "edit-link" && prevItem.path) {
          resolvedSaved = { ...saved, path: prevItem.path };
        } else if (action === "move") {
          resolvedSaved = {
            ...saved,
            path: buildMovedPath(
              saved.parentId || destinationId,
              destinationPath,
              saved.name,
            ),
          };
        }
      }
      if (resolvedSaved && isLatest) {
        this.items.set(resolvedSaved.id, resolvedSaved);
        if (
          (action === "edit-link" || patchedInSearchMove) &&
          canPatchTargetView()
        ) {
          targetView.items = targetView.items.map((it) =>
            it.id === resolvedSaved.id ? resolvedSaved : it,
          );
        }
      }
      if (isLatest && (action === "trash" || action === "delete")) {
        void this.saves?.forgetRemoved(item);
      }
      if (options.undo) return;
      if (action === "trash") {
        this.offerTrashUndo({ item: prevItem, order, index: prevIndex, list });
      } else {
        const message =
          resolvedSaved && resolvedSaved.name !== prevItem.name
            ? t("drive.dialog.successRenamed", { name: resolvedSaved.name })
            : t("drive.dialog.success");
        this.state.notice = { kind: "success", message };
      }
      this.invalidate(
        [
          ...(inSearch ? [] : [targetFolderKey]),
          this.state.folderId,
          "root",
          "trash",
          prevItem.parentId,
          ...(action === "move" ? [destinationId] : []),
          ...(resolvedSaved ? [resolvedSaved.parentId] : []),
        ],
        true,
      );
    };

    let inTrash = false;
    try {
      const saved =
        action === "edit-link"
          ? await this.api.commitLink(item.id, linkURL, this.lifetime.signal)
          : await this.api.mutate(
              item.id,
              action,
              {
                ...(action === "move" ? { parentId: destinationId } : {}),
              },
              this.lifetime.signal,
            );
      if (this.lifetime.signal.aborted) return;
      settleSuccess(saved);
      return { ok: true, saved };
    } catch (error) {
      if (isAborted(error) || this.lifetime.signal.aborted) return;
      if (this.isUncertainDriveError(error)) {
        try {
          const latest = await this.api.item(item.id, this.lifetime.signal);
          if (this.lifetime.signal.aborted) return;
          if (this.itemMutationGen.get(item.id) !== gen) return;
          const applied =
            (action === "trash" && latest.state === "trashed") ||
            (action === "restore" && latest.state === "active") ||
            (action === "move" && latest.parentId === destinationId) ||
            (action === "edit-link" && latest.version !== prevItem.version);
          if (applied) {
            settleSuccess(latest);
            return { ok: true, saved: latest };
          }
          inTrash = latest.state === "trashed";
        } catch (checkError) {
          if (this.lifetime.signal.aborted) return;
          if (
            action === "delete" &&
            checkError instanceof DokodServerError &&
            checkError.reason === "DRIVE_ITEM_NOT_FOUND"
          ) {
            settleSuccess(null);
            return { ok: true, saved: null };
          }
        }
      } else {
        inTrash = !(error instanceof DokodServerError && error.reason === "DRIVE_ITEM_NOT_FOUND");
      }
      if (this.pendingOptimistic.get(item.id)?.gen === gen) {
        this.pendingOptimistic.delete(item.id);
      }
      if (this.itemMutationGen.get(item.id) !== gen) return;
      if (prevCachedItem) this.items.set(item.id, prevCachedItem);
      else this.items.delete(item.id);
      if (action === "edit-link" || patchedInSearchMove) {
        if (
          canPatchTargetView() &&
          targetView.items.some((it) => it.id === item.id)
        ) {
          targetView.items = targetView.items.map((it) =>
            it.id === item.id ? prevItem : it,
          );
        }
      } else if (
        splicedOut &&
        prevIndex !== -1 &&
        canPatchTargetView() &&
        !targetView.items.some((it) => it.id === item.id)
      ) {
        const next = [...targetView.items];
        next.splice(Math.min(prevIndex, next.length), 0, prevItem);
        targetView.items = next;
      }
      if (!options.undo) this.state.notice = { kind: "error", message: failure(error) };
      if (this.isSearchActive()) {
        const currentTrimmed = this.state.searchQuery.trim();
        if (
          !this.searchController &&
          this.searchTimer === null &&
          this.searchKey(currentTrimmed, this.currentSort()) !==
            this.loadedSearchKey
        ) {
          void this.runSearch(currentTrimmed, false, this.currentSort());
        }
      }
      return { ok: false, error, inTrash };
    }
  }
  openFile(item: DriveItem): void {
    if (item.kind === "folder") {
      this.openFolder(
        item.id,
        item.state === "trashed" || this.state.mode === "trash",
      );
      return;
    }
    if (item.contentSourceType === "link") {
      this.closePreview();
      void this.openLink(item);
      return;
    }
    this.previewRefreshed = false;
    this.loadPreview(item);
  }
  retryPreview(): void {
    const preview = this.state.preview;
    if (!preview || this.lifetime.signal.aborted) return;
    if (preview.url) {
      evictCachedFileContent(
        preview.url,
        driveRevisionContentCacheKey(preview.item.id, preview.source?.revisionId),
      );
    }
    this.previewRefreshed = false;
    this.loadPreview(preview.item, true);
  }
  private async openLink(item: DriveLinkFile): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    const external = this.navigation.opensExternally();
    const tab = external ? null : this.navigation.reserveLinkTab();
    if (!external && !tab) {
      this.state.notice = {
        kind: "warning",
        message: t("drive.dialog.popupBlocked"),
      };
      return;
    }
    const signal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(dokodRequestTimeoutMs),
    ]);
    const closeTab = () => tab?.close();
    signal.addEventListener("abort", closeTab, { once: true });
    try {
      const content = await this.api.content(item, false, signal);
      signal.throwIfAborted();
      if (tab) tab.navigate(content.url);
      else this.navigation.openExternal(content.url);
    } catch (error) {
      if (!signal.aborted) tab?.close();
      if (!this.lifetime.signal.aborted && !isAborted(error))
        this.state.notice = { kind: "error", message: failure(error) };
    } finally {
      signal.removeEventListener("abort", closeTab);
    }
  }

  prefetchRoot(trash: boolean): void {
    if (isSaveDataEnabled()) return;
    void this.load(trash ? "trash" : "root", false, false, trash ? defaultSort : this.state.sort, true);
  }

  prefetchFolder(item: DriveItem): void {
    if (
      this.lifetime.signal.aborted ||
      item.kind !== "folder" ||
      isSaveDataEnabled()
    ) {
      return;
    }
    const sort = this.state.sort;
    void this.load(item.id, false, false, sort, true);
  }

  prefetchFilePreview(
    item: DriveItem,
    options?: { readonly priority?: "high" | "idle" | "intent" },
  ): void {
    if (
      this.lifetime.signal.aborted ||
      item.kind !== "file" ||
      item.contentSourceType !== "resource" ||
      item.state === "trashed"
    ) {
      return;
    }
    const priority = options?.priority ?? "intent";
    if (priority !== "high" && isSaveDataEnabled()) return;
    if (priority === "idle" && shouldSkipBackgroundPreload()) return;
    if (!isPreviewImageResource(item.name, item.contentType)) {
      warmFileViewerForResource(item.name, item.contentType);
      void this.openPreviewSource(item.id)
        .then(async (source) => {
          if (this.lifetime.signal.aborted || source.accessMode !== "read") return;
          warmFileViewerForResource(source.name, source.contentType);
          if (priority !== "idle") {
            void prefetchFileContent({
              url: source.url,
              cacheKey: driveRevisionContentCacheKey(source.itemId, source.revisionId),
              fileName: source.name,
              mimeType: source.contentType,
              sizeBytes: source.size,
              priority,
              signal: this.lifetime.signal,
            });
          }
          const entry = this.sharedPreviewSourceCache.peekEntry(item.id);
          if (entry?.source !== source) return;
          entry.supported ??= await this.previews.supports(source.name, source.contentType);
          if (entry.supported && isWorkspaceHtmlFile(source.name, source.contentType) &&
              !entry.htmlEndpoint && BigInt(source.size) <= 64n * 1024n * 1024n) {
            const endpoint = await this.previews.htmlEndpoint(this.lifetime.signal);
            if (new URL(endpoint).origin !== new URL(source.url).origin) entry.htmlEndpoint = endpoint;
          }
        })
        .catch(() => {});
      return;
    }
    void this.openPreviewSource(item.id)
      .then((source) => {
        if (
          this.lifetime.signal.aborted ||
          source.accessMode !== "read" ||
          !isPreviewImageResource(source.name, source.contentType)
        ) {
          return;
        }
        const targetUrl =
          source.preview?.url && source.preview.url !== source.url
            ? source.preview.url
            : source.url;
        if (targetUrl) {
          void preloadChatImageUrl(targetUrl, {
            signal: this.lifetime.signal,
            priority,
          });
        }
      })
      .catch(() => {});
  }

  private scheduleIdleDirectoryImageWarm(items: readonly DriveItem[]): void {
    this.cancelIdleWarm?.();
    this.cancelIdleWarm = null;
    if (this.lifetime.signal.aborted || shouldSkipBackgroundPreload()) return;
    const imageItems = items
      .filter(
        (entry): entry is DriveResourceFile =>
          entry.kind === "file" &&
          entry.contentSourceType === "resource" &&
          entry.state !== "trashed" &&
          isPreviewImageResource(entry.name, entry.contentType),
      )
      .slice(0, MAX_IDLE_DIRECTORY_IMAGE_PRELOADS);
    if (imageItems.length === 0) return;
    const run = () => {
      this.cancelIdleWarm = null;
      if (this.lifetime.signal.aborted || shouldSkipBackgroundPreload()) return;
      for (const item of imageItems) {
        this.prefetchFilePreview(item, { priority: "idle" });
      }
    };
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(run, { timeout: 500 });
      this.cancelIdleWarm = () => window.cancelIdleCallback(handle);
    } else {
      const timer = setTimeout(run, 150);
      this.cancelIdleWarm = () => clearTimeout(timer);
    }
  }

  private openPreviewSource(
    itemId: string,
    force = false,
  ): Promise<Awaited<ReturnType<DrivePreviewPort["open"]>>> {
    return this.sharedPreviewSourceCache.getOrLoad(
      itemId,
      () => this.previews.open(itemId, this.lifetime.signal),
      force,
    );
  }

  private prefetchAdjacentPreviews(currentItemId: string): void {
    const previewable = this.activeView().items.filter(
      (entry): entry is DriveResourceFile =>
        entry.kind === "file" && entry.contentSourceType === "resource" && entry.state !== "trashed",
    );
    const index = previewable.findIndex((entry) => entry.id === currentItemId);
    if (index < 0) return;
    const offsets = [1, -1, 2, -2];
    for (const offset of offsets) {
      const neighbor = previewable[index + offset];
      if (!neighbor) continue;
      void this.openPreviewSource(neighbor.id)
        .then((source) => {
          if (
            !this.lifetime.signal.aborted &&
            source.accessMode === "read" &&
            isPreviewImageResource(source.name, source.contentType)
          ) {
            const targetUrl =
              source.preview?.url && source.preview.url !== source.url
                ? source.preview.url
                : source.url;
            if (targetUrl) {
              void preloadChatImageUrl(targetUrl, {
                signal: this.lifetime.signal,
                priority: "intent",
              });
            }
          }
        })
        .catch(() => {});
    }
  }

  private resetPreviewActive(): void {
    this.previewSequence++;
    this.previewController?.abort();
    this.previewController = null;
    this.previewSession?.dispose();
    this.previewSession = null;
  }

  private loadPreview(item: DriveResourceFile, force = false): void {
    this.resetPreviewActive();
    const controller = new AbortController();
    this.previewController = controller;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    const key = crypto.randomUUID(),
      sequence = this.previewSequence;

    if (item.state === "trashed") {
      this.state.preview = {
        item,
        key,
        source: null,
        htmlEndpoint: "",
        warnings: [],
        phase: "unsupported",
        loading: false,
        url: "",
        error: "",
      };
      return;
    }

    const entry = !force ? this.sharedPreviewSourceCache.peekEntry(item.id) : null;
    const cachedSource = entry?.source;
    if (
      cachedSource &&
      cachedSource.accessMode === "read" &&
      (isPreviewImageResource(cachedSource.name, cachedSource.contentType) ||
        (entry.supported && (!isWorkspaceHtmlFile(cachedSource.name, cachedSource.contentType) ||
          (entry.htmlEndpoint && BigInt(cachedSource.size) <= 64n * 1024n * 1024n &&
           new URL(entry.htmlEndpoint).origin !== new URL(cachedSource.url).origin))))
    ) {
      this.previewSession = new DrivePreviewSession(
        key,
        cachedSource,
        this.previews,
        signal,
        (message) => {
          if (
            this.state.preview?.key === key &&
            !this.state.preview.warnings.includes(message)
          )
            this.state.preview.warnings.push(message);
        },
      );
      this.state.preview = {
        item,
        key,
        source: cachedSource,
        htmlEndpoint: entry.htmlEndpoint ?? "",
        warnings: [],
        phase: "rendering",
        loading: false,
        url: cachedSource.url,
        thumbnailUrl:
          cachedSource.preview?.url && cachedSource.preview.url !== cachedSource.url
            ? cachedSource.preview.url
            : undefined,
        error: "",
      };
      this.prefetchAdjacentPreviews(item.id);
      return;
    }

    this.state.preview = {
      item,
      key,
      source: null,
      htmlEndpoint: "",
      warnings: [],
      phase: "loading_source",
      loading: true,
      url: "",
      error: "",
    };
    void this.openPreviewSource(item.id, force)
      .then(async (source) => {
        signal.throwIfAborted();
        const current = this.state.preview;
        if (
          !current ||
          current.key !== key ||
          sequence !== this.previewSequence
        )
          return;
        current.source = source;
        if (
          source.accessMode === "read" &&
          isJxlImageResource(source.name, source.contentType) &&
          peekNativeJxlSupport() === null
        ) {
          await detectNativeJxlSupport();
          signal.throwIfAborted();
          if (
            this.state.preview?.key !== key ||
            sequence !== this.previewSequence
          ) {
            return;
          }
        }
        const supported =
          source.accessMode === "read" &&
          (isPreviewImageResource(source.name, source.contentType) ||
            (await this.previews.supports(source.name, source.contentType)));
        signal.throwIfAborted();
        if (
          this.state.preview?.key !== key ||
          sequence !== this.previewSequence
        ) {
          return;
        }
        if (!supported) {
          current.phase = "unsupported";
          return;
        }
        if (isWorkspaceHtmlFile(source.name, source.contentType)) {
          if (BigInt(source.size) > 64n * 1024n * 1024n)
            throw new DriveViewError("DRIVE_PREVIEW_BUDGET_EXCEEDED");
          current.htmlEndpoint = await this.previews.htmlEndpoint(signal);
          if (
            new URL(current.htmlEndpoint).origin === new URL(source.url).origin
          )
            throw new DriveViewError("DRIVE_PREVIEW_UNAVAILABLE");
        }
        signal.throwIfAborted();
        this.previewSession = new DrivePreviewSession(
          key,
          source,
          this.previews,
          signal,
          (message) => {
            if (
              this.state.preview?.key === key &&
              !this.state.preview.warnings.includes(message)
            )
              this.state.preview.warnings.push(message);
          },
        );
        current.url = source.url;
        current.thumbnailUrl =
          source.preview?.url && source.preview.url !== source.url
            ? source.preview.url
            : undefined;
        current.phase = "rendering";
        this.prefetchAdjacentPreviews(item.id);
      })
      .catch((error) => {
        if (!signal.aborted && this.state.preview?.key === key) {
          this.state.preview.error = failure(error);
          this.state.preview.phase = "error";
        }
      })
      .finally(() => {
        if (this.state.preview?.key === key) this.state.preview.loading = false;
      });
  }
  preparePreviewHtml(
    key: string,
    source: string,
    signal: AbortSignal,
  ): Promise<PreparedFileViewerHtml> {
    if (this.previewSession?.key !== key)
      return Promise.reject(new DOMException("Preview closed", "AbortError"));
    if (this.state.preview?.key === key)
      this.state.preview.phase = "preparing_resources";
    return this.previewSession
      .prepareHtml(source, signal)
      .then((html) => {
        if (this.state.preview?.key === key)
          this.state.preview.phase = "rendering";
        return html;
      })
      .catch((error) => {
        this.failPreviewPreparation(key, error, signal);
        throw error;
      });
  }
  resolvePreviewImage(
    key: string,
    url: string,
    signal: AbortSignal,
  ): Promise<ResolvedFileViewerImage> {
    if (this.previewSession?.key !== key)
      return Promise.reject(new DOMException("Preview closed", "AbortError"));
    return this.previewSession.resolveImage(url, signal).catch((error) => {
      this.failPreviewPreparation(key, error, signal);
      throw error;
    });
  }
  private failPreviewPreparation(
    key: string,
    error: unknown,
    signal: AbortSignal,
  ): void {
    if (
      signal.aborted ||
      this.previewSession?.key !== key ||
      !this.state.preview
    )
      return;
    this.state.preview.phase = "error";
    this.state.preview.error = failure(error);
  }
  reportPreview(
    key: string,
    state: { ready?: boolean; error?: unknown },
  ): void {
    const preview = this.state.preview;
    if (!preview || preview.key !== key || this.lifetime.signal.aborted) return;
    if (state.error) {
      if (preview.phase === "error") return;
      const permanent =
        matchesDriveFailure(state.error,
          "DRIVE_PREVIEW_SOURCE_CHANGED",
          "DRIVE_PREVIEW_BUDGET_EXCEEDED",
          "DRIVE_PREVIEW_HTML_FAILED",
          "DRIVE_PREVIEW_RENDER_FAILED",
        );
      if (!permanent && !this.previewRefreshed) {
        this.previewRefreshed = true;
        this.loadPreview(preview.item, true);
        return;
      }
      preview.phase = "error";
      preview.error =
        (state.error instanceof DokodServerError || state.error instanceof DriveViewError || state.error instanceof DokodClientError)
          ? failure(state.error)
          : t("drive.preview.renderFailed");
    } else if (state.ready) preview.phase = "ready";
  }
  closePreview(): void {
    this.resetPreviewActive();
    this.state.preview = null;
  }
  download(item: DriveItem): void {
    if (
      this.lifetime.signal.aborted ||
      item.kind !== "file" ||
      item.contentSourceType !== "resource" ||
      this.state.downloadingIds[item.id]
    )
      return;
    this.state.downloadingIds[item.id] = true;
    const rpcSignal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(dokodRequestTimeoutMs),
    ]);
    void this.api
      .content(item, false, rpcSignal)
      .then((link) => {
        if (!this.lifetime.signal.aborted) {
          return this.navigation.download(link.url, item.name);
        }
      })
      .catch((error) => {
        if (!isAborted(error) && !this.lifetime.signal.aborted)
          this.state.notice = { kind: "error", message: failure(error) };
      })
      .finally(() => {
        delete this.state.downloadingIds[item.id];
      });
  }
  dispose(): void {
    this.sequence++;
    this.cancelIdleWarm?.();
    this.cancelIdleWarm = null;
    this.resetSearchState();
    this.cancelPreparingDrop();
    this.closePreview();
    this.lifetime.abort();
    this.stopUploads();
    this.stopSavedItems();
    if (this.restoredTimer !== null) clearTimeout(this.restoredTimer);
    for (const request of this.requests.values()) request.controller.abort();
    this.requests.clear();
    if (this.ownsPreviewSourceCache) {
      this.sharedPreviewSourceCache.dispose();
    }
  }
  private key(): string {
    return this.state.mode === "trash" && this.state.folderId === "root"
      ? "trash"
      : this.state.folderId;
  }
  private isSearchActive(): boolean {
    return this.state.mode === "files" && this.state.searchQuery.trim().length > 0;
  }
  private activeView(): DirectoryView {
    return this.isSearchActive() ? this.state.search : this.state.directory;
  }
  private searchKey(query: string, sort: DriveSort): string {
    return JSON.stringify([query, sort.order, sort.direction]);
  }
  private cancelSearchRequest(): void {
    this.searchSequence++;
    this.searchController?.abort();
    this.searchController = null;
  }
  private currentSort(): DriveSort {
    return this.state.canSort ? this.state.sort : defaultSort;
  }
  private queryKey(folder: string, sort: DriveSort): string {
    return JSON.stringify([folder, sort.order, sort.direction]);
  }
  private cacheItem(item: DriveItem): void {
    this.items.delete(item.id);
    this.items.set(item.id, item);
    if (this.items.size <= MAX_CACHED_ITEMS) return;
    for (const oldestId of this.items.keys()) {
      if (this.items.size <= MAX_CACHED_ITEMS) break;
      if (oldestId === item.id || this.pendingOptimistic.has(oldestId)) continue;
      this.items.delete(oldestId);
    }
  }
  private directory(folder: string, sort: DriveSort) {
    const key = this.queryKey(folder, sort);
    let cached = this.directories.get(key);
    if (cached) {
      // Touch LRU recency.
      this.directories.delete(key);
      this.directories.set(key, cached);
    } else {
      cached = { folder, sort: { ...sort }, view: proxy(emptyDirectory()) };
      this.directories.set(key, cached);
      const activeKey = this.queryKey(this.key(), this.currentSort());
      if (this.directories.size > MAX_CACHED_DIRECTORIES) {
        for (const oldestKey of this.directories.keys()) {
          if (this.directories.size <= MAX_CACHED_DIRECTORIES) break;
          if (oldestKey === key || oldestKey === activeKey) continue;
          this.directories.delete(oldestKey);
        }
      }
    }
    return cached;
  }
  // Refresh, optimistic edits and rollback replace the array. Only pagination
  // mutates it in place, so each cached directory and search owns its index.
  private readonly pageIndexes = new WeakMap<DriveItem[], Map<string, number>>();

  private applyPage(view: DirectoryView, folder: string, page: DriveItem[], more: boolean): void {
    for (const item of page) {
      if (!this.pendingOptimistic.has(item.id)) this.cacheItem(item);
    }
    const incoming = this.applyPendingOptimistic(folder, page);
    if (!more) {
      view.items = incoming;
      return;
    }
    const items = view.items;
    let positions = this.pageIndexes.get(items);
    if (!positions) {
      positions = new Map(items.map((item, index) => [item.id, index]));
      this.pageIndexes.set(items, positions);
    }
    for (const item of incoming) {
      const index = positions.get(item.id);
      if (index === undefined) {
        positions.set(item.id, items.length);
        items.push(item);
      } else {
        items[index] = item;
      }
    }
  }

  private applyPendingOptimistic(
    folder: string,
    items: DriveItem[],
  ): DriveItem[] {
    if (this.pendingOptimistic.size === 0) return items;
    const next: DriveItem[] = [];
    for (const item of items) {
      const pending = this.pendingOptimistic.get(item.id);
      if (!pending || pending.gen !== this.itemMutationGen.get(item.id)) {
        next.push(item);
        continue;
      }
      const isGlobalAction =
        pending.action === "trash" ||
        pending.action === "delete" ||
        pending.action === "edit-link";
      if (!isGlobalAction && pending.folderKey !== folder) {
        next.push(item);
        continue;
      }
      if (pending.kind === "remove") continue;
      next.push(pending.item ?? item);
    }
    return next;
  }
  private invalidate(keys: string[], silent = false): void {
    if (keys.includes("root")) this.invalidateRootPrewarm?.();
    for (const folder of new Set(keys)) {
      for (const [key, cached] of this.directories) {
        if (cached.folder !== folder) continue;
        this.requests.get(key)?.controller.abort();
        this.requests.delete(key);
        cached.view.loading = false;
        cached.view.refreshing = false;
        cached.view.loadingMore = false;
        // Retain visible rows during a refresh; cached variants become stale.
        if (cached.view !== this.state.directory) cached.view.loaded = false;
      }
      if (
        folder === this.key() &&
        (!this.isSearchActive() || this.state.directory.loaded)
      ) {
        void this.load(folder, false, true, this.currentSort(), silent);
      }
    }
    if (this.isSearchActive()) {
      void this.runSearch(
        this.state.searchQuery.trim(),
        false,
        this.currentSort(),
        silent,
      );
    }
  }
  private async runSearch(
    query: string,
    more: boolean,
    sort: DriveSort,
    silent = false,
  ): Promise<void> {
    if (this.lifetime.signal.aborted || !query || this.state.mode !== "files") {
      return;
    }
    if (searchQueryTooLong(query)) {
      this.cancelPendingSearch();
      this.loadedSearchKey = "";
      this.state.loadedSearchQuery = "";
      this.state.search = {
        ...emptyDirectory(),
        error: t("drive.validation.searchQueryTooLong"),
      };
      this.syncSearchProjection();
      return;
    }
    const view = this.state.search;
    const targetKey = this.searchKey(query, sort);
    if (more) {
      if (
        !view.loaded ||
        !view.nextCursor ||
        this.searchController ||
        this.searchTimer !== null ||
        targetKey !== this.loadedSearchKey
      ) {
        return;
      }
    } else {
      this.cancelPendingSearch();
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    this.lifetime.signal.addEventListener("abort", abort, { once: true });
    this.searchController = controller;
    const sequence = ++this.searchSequence;
    if (!silent) {
      if (more) {
        view.loadingMore = true;
        view.refreshing = false;
        view.error = "";
      } else {
        const hasVisibleResults = view.loaded && view.items.length > 0;
        if (!hasVisibleResults) {
          view.loaded = false;
          view.nextCursor = "";
        }
        view.loading = !hasVisibleResults;
        view.refreshing = hasVisibleResults;
        view.loadingMore = false;
        view.error = "";
      }
    }
    this.syncSearchProjection();
    try {
      const page = await this.api.search(
        {
          query,
          sort,
          pageSize: SEARCH_PAGE_SIZE,
          cursor: more ? view.nextCursor : undefined,
        },
        controller.signal,
      );
      controller.signal.throwIfAborted();
      if (sequence !== this.searchSequence || this.lifetime.signal.aborted) {
        return;
      }
      this.applyPage(view, SEARCH_SCOPE_KEY, page.items, more);
      view.nextCursor = page.nextCursor;
      view.loaded = true;
      view.error = "";
      this.loadedSearchKey = targetKey;
      this.state.loadedSearchQuery = query;
      this.syncSearchProjection();
    } catch (error) {
      if (
        !controller.signal.aborted &&
        !isAborted(error) &&
        !this.lifetime.signal.aborted &&
        sequence === this.searchSequence &&
        (!silent || !view.loaded)
      ) {
        if (!more && targetKey !== this.loadedSearchKey) {
          view.items = [];
          view.nextCursor = "";
          view.loaded = false;
          this.loadedSearchKey = "";
          this.state.loadedSearchQuery = "";
        }
        view.error = failure(error);
        this.syncSearchProjection();
      }
    } finally {
      if (this.searchController === controller) {
        this.searchController = null;
        view.loading = false;
        view.refreshing = false;
        view.loadingMore = false;
      }
      this.lifetime.signal.removeEventListener("abort", abort);
    }
  }
  private async load(
    folder: string,
    more: boolean,
    force: boolean,
    sort: DriveSort,
    silent = false,
  ): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    const cached = this.directory(folder, sort);
    const key = this.queryKey(folder, cached.sort);
    const view = cached.view;
    const running = this.requests.get(key);
    if (running) {
      if (!silent && !view.loaded) {
        view.loading = true;
        view.error = "";
      }
      return running.promise;
    }
    if (
      (!more && view.loaded && !force) ||
      (more && (!view.nextCursor || !view.loaded))
    )
      return;
    const controller = new AbortController(),
      abort = () => controller.abort();
    this.lifetime.signal.addEventListener("abort", abort, { once: true });
    if (!silent) {
      view.loading = !view.loaded;
      view.refreshing = view.loaded && !more;
      view.loadingMore = view.loaded && more;
      view.error = "";
    }
    const operation = { controller, promise: Promise.resolve() };
    const work = async () => {
      try {
        const page =
          folder === "trash"
            ? await this.api.trash(
                more ? view.nextCursor : "",
                controller.signal,
              )
            : await this.api.children(
                folder,
                more ? view.nextCursor : "",
                controller.signal,
                cached.sort,
              );
        controller.signal.throwIfAborted();
        this.applyPage(view, folder, page.items, more);
        view.nextCursor = page.nextCursor;
        view.loaded = true;
        view.error = "";
        if (!more && view === this.state.directory) {
          this.scheduleIdleDirectoryImageWarm(view.items);
        }
      } catch (error) {
        if (
          !controller.signal.aborted &&
          !isAborted(error) &&
          !this.lifetime.signal.aborted &&
          (!silent || (view === this.state.directory && !view.loaded))
        )
          view.error = failure(error);
      } finally {
        if (this.requests.get(key) === operation) {
          this.requests.delete(key);
          view.loading = false;
          view.refreshing = false;
          view.loadingMore = false;
        }
        this.lifetime.signal.removeEventListener("abort", abort);
      }
    };
    this.requests.set(key, operation);
    operation.promise = work();
    return operation.promise;
  }
  private cachedAncestors(id: string): { id: string; name: string }[] | null {
    const result: { id: string; name: string }[] = [];
    const seen = new Set<string>();
    let current = id;
    while (current && current !== "root") {
      if (seen.has(current) || seen.size > 128) return null;
      seen.add(current);
      const item = this.items.get(current);
      if (!item) return null;
      result.unshift({ id: item.id, name: item.name });
      current = item.parentId;
    }
    return result;
  }
  private async ancestors(id: string): Promise<{ id: string; name: string }[]> {
    const result: { id: string; name: string }[] = [],
      seen = new Set<string>();
    while (id && id !== "root") {
      if (seen.has(id) || seen.size > 128)
        throw new DriveViewError("INVALID_RESPONSE");
      seen.add(id);
      const item =
        this.items.get(id) ?? (await this.api.item(id, this.lifetime.signal));
      this.cacheItem(item);
      result.unshift({ id: item.id, name: item.name });
      id = item.parentId;
    }
    return result;
  }
  private async destination(id: string, more: boolean): Promise<void> {
    const dialog = this.state.dialog;
    if (
      !dialog ||
      (more && (!dialog.destinationCursor || dialog.destinationLoading))
    )
      return;
    const sequence = ++this.destinationSequence;
    dialog.destinationLoading = true;
    dialog.destinationError = "";
    try {
      const [page, crumbs] = await Promise.all([
        this.api.children(
          id,
          more ? dialog.destinationCursor : "",
          this.lifetime.signal,
        ),
        this.ancestors(id),
      ]);
      if (
        sequence !== this.destinationSequence ||
        this.state.dialog !== dialog ||
        this.lifetime.signal.aborted
      )
        return;
      const folders = page.items.filter(
        (it) => it.kind === "folder" && it.id !== dialog.item?.id,
      );
      dialog.destinationId = id;
      dialog.destinationPath = crumbs;
      dialog.destinationItems = more
        ? [...dialog.destinationItems, ...folders]
        : folders;
      dialog.destinationCursor = page.nextCursor;
    } catch (error) {
      if (
        sequence === this.destinationSequence &&
        this.state.dialog === dialog &&
        !isAborted(error) &&
        !this.lifetime.signal.aborted
      )
        dialog.destinationError = failure(error);
    } finally {
      if (
        sequence === this.destinationSequence &&
        !this.lifetime.signal.aborted
      )
        dialog.destinationLoading = false;
    }
  }
}
