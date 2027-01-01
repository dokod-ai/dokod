import { IntentRead } from "../../../shared/intentRead";
import {
  DokodRequestError, DokodServerError, dokodRequestTimeoutMs,
  type InboxArchiveBatchInput,
  type InboxAsset,
  type InboxChatContextMessage,
  type InboxClient,
  type InboxConnectorStatus,
  type InboxItem,
  type InboxItemState,
  type InboxNoteInput,
  type InboxPullRequest,
  type InboxQuoteAttachment,
  type InboxRefreshMode,
  type InboxSaveMessageInput,
  type ThreadClient,
} from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import {
  markInboxHasArchivedFlag,
  readInboxHasArchivedFlag,
} from "../../../shared/uxDiscoveryGuidance";
import { preloadChatImageUrl } from "../../../shared/chat/imagePreloadCache";
import { isSaveDataEnabled, shouldSkipBackgroundPreload } from "../../../shared/fileContentPreloadCache";
import { downloadFileFromUrl } from "../../../shared/fileDownload";
import { readLocalReadCache, writeLocalReadCache } from "../../../shared/localReadCache";
import { observeDocumentVisibility } from "../../../shared/useVisibleInterval";
import type { AgentWorkbenchService } from "../../agent/contract";
import { isPreviewImageResource, type DriveViewerAttachmentResolver } from "../../drive/contract";
import { ARCHIVE_UNDO_MS, ArchiveUndoHistory, archiveUndoKey, type ArchiveUndoPrompt } from "../domain/archiveUndo";
import { isActionableSignalItem, navigableInboxItems, pullRequestRefKey } from "../domain/inbox";
import type {
  PullRequestObservedOptions,
  PullRequestObserver,
  PullRequestViewerService,
} from "./pull-request-viewer-service";

const UNSUPPORTED_INLINE_IMAGE_EXT = /\.(?:heic|heif|tiff?)$/iu;

function isImageLikeAsset(name: string, mimeType: string): boolean {
  const normalized = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return normalized.startsWith("image/") || UNSUPPORTED_INLINE_IMAGE_EXT.test(name.trim());
}

export interface InboxArrivalBatch {
  readonly seq: number;
  readonly newIds: readonly string[];
  readonly updatedIds: readonly string[];
}

export interface InboxAssetPreview {
  readonly quote?: InboxQuoteAttachment;
  readonly itemId: string;
  readonly asset: InboxAsset;
  readonly url: string;
  readonly previewUrl?: string;
  readonly previewFailed?: boolean;
  readonly loading?: boolean;
  readonly loadFailed?: boolean;
  readonly unsupported?: boolean;
  readonly error?: string;
  readonly mimeType: string;
  readonly name: string;
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
}

interface CachedInboxAssetContent {
  readonly url: string;
  readonly previewUrl?: string;
  readonly expiresAt: number;
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
}

interface InboxChatImages {
  readonly itemId: string;
  readonly previews: Partial<Record<string, string | null>>;
}

export interface InboxItemCacheEntry {
  readonly status: "loading" | "ready" | "not-found" | "error";
  readonly item?: InboxItem;
}

interface InboxViewSnapshot {
  items: InboxItem[];
  nextCursor: string;
  knownSignatures: Map<string, string>;
  hydratedBaseline: boolean;
}

interface CachedInboxPage {
  readonly items: InboxItem[];
  readonly connectors: InboxConnectorStatus[];
  readonly nextCursor: string;
}

const inboxRefreshIntervalMs = 2 * 60 * 1000;
const pageSize = 50;
/** How often a prompt held open by the pointer is checked after the normal undo window. */
const archivePromptCheckMs = 250;
const maxInboxBatchTargets = 200;
const MAX_BY_ID_ENTRIES = 300;
const ASSET_URL_CACHE_TTL_MS = 10 * 60 * 1000;
const ASSET_PRESIGN_SAFETY_MARGIN_MS = 60 * 1000;
const MAX_CACHED_ASSET_URLS = 64;
const MAX_FAILED_ASSET_PREVIEWS = 128;
const MAX_ITEM_PREFETCH_IMAGES = 4;
const MAX_SAVED_MESSAGE_THREADS = 32;
const savedMessageRecheckDelayMs = 1_000;

function computeAssetCacheExpiresAt(
  expiresAt?: string,
  previewExpiresAt?: string,
  now = Date.now(),
): number {
  const candidates: number[] = [];
  for (const raw of [expiresAt, previewExpiresAt]) {
    if (!raw) continue;
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      candidates.push(parsed - ASSET_PRESIGN_SAFETY_MARGIN_MS);
    }
  }
  if (candidates.length > 0) {
    return Math.min(...candidates);
  }
  return now + ASSET_URL_CACHE_TTL_MS;
}

function toastPrompt(toastId: string | number): ArchiveUndoPrompt {
  return {
    isOpen: () => toast.getToasts().some(shown => shown.id === toastId),
    close: () => toast.dismiss(toastId),
  };
}

function formatError(error: unknown, fallback: string): string {
  if (error instanceof DokodServerError) {
    if (error.reason === "UNAUTHENTICATED") return t("assistant.errors.unauthenticatedRefresh");
    if (error.reason === "INBOX_ASSET_UNAVAILABLE") return t("assistant.inbox.errors.assetUnavailable");
    return errorMessage(error, fallback);
  }
  return errorMessage(error, fallback);
}

function itemActivitySignature(item: InboxItem): string {
  const signature = `${item.occurredAt}|${item.updatedAt}`;
  return item.group ? `${signature}|${item.group.memberCount}|${item.group.newestMemberAt}` : signature;
}

function groupIntentKey(item: InboxItem): string {
  return JSON.stringify([item.id, item.group?.groupKey, itemActivitySignature(item)]);
}

function archiveBatchInput(ids: readonly string[], groups: ReadonlyMap<string, string | undefined>): InboxArchiveBatchInput {
  const itemIds: string[] = [];
  const groupKeys = new Set<string>();
  for (const id of ids) {
    const key = groups.get(id);
    if (key) groupKeys.add(key);
    else itemIds.push(id);
  }
  return { itemIds, groupKeys: [...groupKeys] };
}

function compareInboxPinnedOrder(left: InboxItem, right: InboxItem): number {
  const leftTime = Date.parse(left.occurredAt || left.updatedAt || "");
  const rightTime = Date.parse(right.occurredAt || right.updatedAt || "");
  const normalizedLeft = Number.isFinite(leftTime) ? leftTime : 0;
  const normalizedRight = Number.isFinite(rightTime) ? rightTime : 0;
  if (normalizedRight !== normalizedLeft) return normalizedRight - normalizedLeft;
  return right.id.localeCompare(left.id);
}

/**
 * Owns Inbox state. Reading and refreshing Inbox never activates or renews
 * any sandbox; connector sync uses dokod-managed credentials and Redis cooldowns.
 */
export class InboxService {
  declare readonly _serviceBrand: undefined;
  readonly store = proxy({
    itemState: "active" as InboxItemState,
    phase: "loading" as "loading" | "ready" | "error",
    items: [] as InboxItem[],
    pinnedItems: [] as InboxItem[],
    pinnedLoaded: false,
    hasArchived: false,
    byId: {} as Record<string, InboxItemCacheEntry>,
    connectors: [] as InboxConnectorStatus[],
    nextCursor: "",
    loadingMore: false,
    refreshing: false,
    refreshSeq: 0,
    error: "",
    archivingIds: [] as string[],
    bulkArchiving: false,
    enteringIds: [] as string[],
    pulsingIds: [] as string[],
    lastArrival: null as InboxArrivalBatch | null,
    selectedId: null as string | null,
    assetBusyKey: "",
    preview: null as InboxAssetPreview | null,
    chatImages: null as InboxChatImages | null,
    savedMessageItemIds: {} as Record<string, Record<string, string>>,
    savingMessageKeys: [] as string[],
    /** Advances when the Inbox changed; open conversations then resolve their saved messages again. */
    savedMessageRevision: 0,
  });

  private readonly lifetime = new AbortController();
  private autoRefreshInFlight: Promise<void> | null = null;
  private visibleWatchers = 0;
  private readonly pullRequestObservers = new Set<PullRequestObserver>();
  private readonly pullRequestsRemovedObservers = new Set<(refKeys: ReadonlySet<string>) => void>();
  private readonly pendingGets = new Map<string, Promise<void>>();
  /** `assetBusyKey` moves on to the next asset asked for, while this one is still being fetched or saved. */
  private readonly savingAssets = new Set<string>();
  private readonly assetUrlCache = new Map<string, CachedInboxAssetContent>();
  private readonly inflightAssetUrls = new Map<string, { work: Promise<CachedInboxAssetContent>; signal: AbortSignal }>();
  private readonly failedAssetPreviews = new Set<string>();
  private readonly archiving = new Set<string>();
  private readonly pinning = new Set<string>();
  private groupReadSequence = 0;
  private readonly groupReads = new Map<string, { sequence: number; pinChanged: boolean }>();
  private readonly optimisticPinState = new Map<string, { readonly item: InboxItem; readonly pinned: boolean }>();
  private pinnedCommittedEpoch = 0;
  private readonly markingRead = new Set<string>();
  private readonly previewAutoRetried = new Set<string>();
  private readonly knownSignatures = new Map<string, string>();
  private readonly transientTimers = new Set<ReturnType<typeof setTimeout>>();
  private hydratedBaseline = false;
  private lockedOrderIds: string[] | null = null;
  private latestServerItems: InboxItem[] | null = null;
  private activeSnapshot: InboxViewSnapshot | null = null;
  private archivedSnapshot: InboxViewSnapshot | null = null;
  private readonly deferredArrivalIds = new Set<string>();
  private arrivalSeq = 0;
  private loadPromise: Promise<void> | null = null;
  private queuedReload = false;
  private pinnedLoadPromise: Promise<void> | null = null;
  private queuedPinnedReload = false;
  private pinnedRefreshEpoch = 0;
  private pinnedProbeWatchers = 0;
  private pinnedProbeTimer: ReturnType<typeof setTimeout> | undefined;
  private pinnedProbeScheduledPromise: Promise<void> | null = null;
  private pinnedProbeScheduledResolve: (() => void) | null = null;
  private pinnedProbePromise: Promise<void> | null = null;
  private probePendingRerun = false;
  private probePendingRerunOptions:
    | {
        readonly debounceMs?: number;
        readonly cooldownMs?: number;
        readonly now?: () => number;
      }
    | undefined;
  private pinnedProbeVisibilityUnsub: (() => void) | null = null;
  private lastPinnedProbeAt = 0;
  private queuedSurfaceError = false;
  private queuedErrorSource: "load" | "refresh" = "load";
  private lastErrorAction: "load" | "refresh" | "loadMore" | "asset" | null = null;
  private pendingReloadAfterBulk = false;
  private listMutationEpoch = 0;
  private realtimeDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  private realtimeDebounceResolvers: (() => void)[] = [];
  private cacheHydrationAttempted = false;
  private readonly savedMessageOpSeq = new Map<string, number>();
  private readonly savedMessageThreadOrder: string[] = [];
  private savedMessageWatchers = 0;
  private releaseSavedMessageWatch: (() => void) | null = null;
  private savedMessageRecheckTimer: ReturnType<typeof setTimeout> | undefined;
  private savedMessageRecheckOnVisible = false;

  constructor(
    private readonly client: InboxClient,
    private readonly pullRequestViewer: Pick<PullRequestViewerService, "store" | "open" | "close">,
    private readonly accountId = "",
    private readonly threadAttachments?: Pick<ThreadClient, "attachment">,
  ) {
    this.store.hasArchived = readInboxHasArchivedFlag(this.accountId);
  }

  private bumpSavedMessageOpSeq(threadId: string, messageId: string): void {
    const key = `${threadId}\u0000${messageId}`;
    this.savedMessageOpSeq.set(key, (this.savedMessageOpSeq.get(key) ?? 0) + 1);
  }

  private touchSavedMessageThread(threadId: string): void {
    const idx = this.savedMessageThreadOrder.indexOf(threadId);
    if (idx >= 0) this.savedMessageThreadOrder.splice(idx, 1);
    this.savedMessageThreadOrder.push(threadId);
    while (this.savedMessageThreadOrder.length > MAX_SAVED_MESSAGE_THREADS) {
      const evicted = this.savedMessageThreadOrder.shift();
      if (!evicted || evicted === threadId) continue;
      delete this.store.savedMessageItemIds[evicted];
      const prefix = `${evicted}\u0000`;
      for (const key of this.savedMessageOpSeq.keys()) {
        if (key.startsWith(prefix)) this.savedMessageOpSeq.delete(key);
      }
    }
  }

  private syncSavedMessageForItem(item: InboxItem | undefined, activeOverride?: boolean): void {
    if (!item || item.originKind !== "user" || !item.originThreadId) return;
    const quote = item.facts.ownerNote?.quote;
    if (!quote || quote.scope !== "message" || !quote.messageId) return;
    const active = activeOverride ?? (item.state === "active" && !this.archiving.has(item.id));
    const threadId = item.originThreadId;
    const messageId = quote.messageId;
    const current = this.store.savedMessageItemIds[threadId];
    if (active) {
      this.bumpSavedMessageOpSeq(threadId, messageId);
      this.touchSavedMessageThread(threadId);
      if (current?.[messageId] === item.id) return;
      this.store.savedMessageItemIds[threadId] = {
        ...(current ?? {}),
        [messageId]: item.id,
      };
    } else if (current && current[messageId] === item.id) {
      this.bumpSavedMessageOpSeq(threadId, messageId);
      const next = { ...current };
      delete next[messageId];
      this.store.savedMessageItemIds[threadId] = next;
    }
  }

  private clearSavedMessagesByItemIds(itemIds: ReadonlySet<string>): void {
    for (const [threadId, map] of Object.entries(this.store.savedMessageItemIds)) {
      let changed = false;
      const next: Record<string, string> = {};
      for (const [messageId, itemId] of Object.entries(map)) {
        if (itemIds.has(itemId)) {
          changed = true;
          this.bumpSavedMessageOpSeq(threadId, messageId);
        } else {
          next[messageId] = itemId;
        }
      }
      if (changed) {
        this.store.savedMessageItemIds[threadId] = next;
      }
    }
  }

  /**
   * Keeps saved-message markers current while a conversation is open, whether or
   * not the Inbox list is loaded. Conversations share one subscription.
   */
  watchSavedMessages(realtime: Pick<AgentWorkbenchService, "onRealtimeHint">): () => void {
    if (this.lifetime.signal.aborted) return () => {};
    this.savedMessageWatchers += 1;
    if (!this.releaseSavedMessageWatch) {
      const recheck = () => this.recheckSavedMessages();
      const releaseHint = realtime.onRealtimeHint("dokod.inbox.changed", { apply: recheck, reread: recheck });
      const releaseVisibility = observeDocumentVisibility((visible) => {
        if (!visible || !this.savedMessageRecheckOnVisible) return;
        this.savedMessageRecheckOnVisible = false;
        this.store.savedMessageRevision += 1;
      });
      this.releaseSavedMessageWatch = () => {
        releaseHint();
        releaseVisibility();
      };
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.savedMessageWatchers -= 1;
      if (this.savedMessageWatchers === 0) this.stopSavedMessageWatch();
    };
  }

  private stopSavedMessageWatch(): void {
    this.releaseSavedMessageWatch?.();
    this.releaseSavedMessageWatch = null;
    clearTimeout(this.savedMessageRecheckTimer);
    this.savedMessageRecheckTimer = undefined;
    this.savedMessageRecheckOnVisible = false;
  }

  /** Merges a burst of changes into one recheck; a hidden page rechecks once it is visible again. */
  private recheckSavedMessages(): void {
    if (!this.releaseSavedMessageWatch || this.savedMessageRecheckTimer !== undefined) return;
    this.savedMessageRecheckTimer = setTimeout(() => {
      this.savedMessageRecheckTimer = undefined;
      if (this.isDocumentHiddenForProbe()) this.savedMessageRecheckOnVisible = true;
      else this.store.savedMessageRevision += 1;
    }, savedMessageRecheckDelayMs);
  }

  async resolveSavedMessages(threadId: string, messageIds: readonly string[]): Promise<boolean> {
    const { signal } = this.lifetime;
    const trimmedThreadId = threadId.trim();
    if (signal.aborted || !trimmedThreadId || messageIds.length === 0) return false;
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of messageIds) {
      const id = raw.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      unique.push(id);
    }
    if (unique.length === 0) return true;
    const seqAtStart = new Map<string, number>();
    for (const id of unique) {
      seqAtStart.set(id, this.savedMessageOpSeq.get(`${trimmedThreadId}\u0000${id}`) ?? 0);
    }
    try {
      const resolvedMap = new Map<string, string>();
      for (let offset = 0; offset < unique.length; offset += maxInboxBatchTargets) {
        if (signal.aborted) return false;
        const batch = unique.slice(offset, offset + maxInboxBatchTargets);
        const notes = await this.client.batchResolveNotes(
          { threadId: trimmedThreadId, messageIds: batch },
          signal,
        );
        if (signal.aborted) return false;
        for (const note of notes) {
          if (note.messageId && note.itemId && !this.archiving.has(note.itemId)) {
            resolvedMap.set(note.messageId, note.itemId);
          }
        }
      }
      const next = { ...(this.store.savedMessageItemIds[trimmedThreadId] ?? {}) };
      for (const id of unique) {
        const opKey = `${trimmedThreadId}\u0000${id}`;
        if ((this.savedMessageOpSeq.get(opKey) ?? 0) !== seqAtStart.get(id)) continue;
        if (this.store.savingMessageKeys.includes(`${trimmedThreadId}:${id}`)) continue;
        const itemId = resolvedMap.get(id);
        if (itemId) next[id] = itemId;
        else delete next[id];
      }
      this.store.savedMessageItemIds[trimmedThreadId] = next;
      this.touchSavedMessageThread(trimmedThreadId);
      return true;
    } catch {
      // Non-critical status hydration; callers may retry on subsequent updates.
      return false;
    }
  }

  async createNote(input: InboxNoteInput): Promise<InboxItem | null> {
    const { signal } = this.lifetime;
    const title = input.title.trim();
    if (signal.aborted || !title) return null;
    const trimmedBody = input.body !== undefined ? input.body.trim() : "";
    const existingIds = new Set(this.store.items.map(item => item.id));
    const startedAtMs = Date.now();
    const applyCreated = (saved: InboxItem): InboxItem => {
      this.listMutationEpoch += 1;
      this.store.byId[saved.id] = { status: "ready", item: saved };
      if (this.store.itemState === "active") {
        const existingIndex = this.store.items.findIndex(item => item.id === saved.id);
        if (existingIndex >= 0) {
          const next = [...this.store.items];
          next[existingIndex] = saved;
          this.store.items = next;
        } else {
          this.store.items = [saved, ...this.store.items];
        }
      }
      this.syncPinnedItem(saved);
      this.pruneById();
      void this.reloadSilent();
      return saved;
    };
    try {
      const saved = await this.client.createNote(
        {
          ...input,
          title,
          ...(input.body !== undefined ? { body: trimmedBody } : {}),
        },
        signal,
      );
      if (signal.aborted) return null;
      return applyCreated(saved);
    } catch (error) {
      if (signal.aborted) return null;
      if (error instanceof DokodRequestError && error.uncertain) {
        try {
          const page = await this.client.list({ state: "active", pageSize: 20 }, signal);
          if (signal.aborted) return null;
          const expectedAssetCount = input.assets?.length ?? 0;
          const firstInputAsset = input.assets?.[0];
          const recovered = page.items.find((item) => {
            if (existingIds.has(item.id)) return false;
            const note = item.facts.ownerNote;
            if (!note) return false;
            if (note.title.trim() !== title) return false;
            if ((note.body ?? "").trim() !== trimmedBody) return false;
            const createdMs = Date.parse(item.createdAt);
            if (!Number.isNaN(createdMs) && createdMs < startedAtMs - 15_000) return false;
            const noteAssets = note.assets ?? [];
            if (noteAssets.length !== expectedAssetCount) return false;
            if (!firstInputAsset) return true;
            const firstSaved = noteAssets[0];
            if (!firstSaved || firstSaved.type !== firstInputAsset.type) return false;
            if (firstInputAsset.type === "external_link") {
              return (
                firstSaved.url === firstInputAsset.url &&
                (firstSaved.label ?? "") === (firstInputAsset.label ?? "")
              );
            }
            if (firstInputAsset.type === "drive_item") {
              return firstSaved.driveItemId === firstInputAsset.driveItemId;
            }
            if (firstInputAsset.type === "resource") {
              return firstSaved.resourceId === firstInputAsset.resourceId;
            }
            return true;
          });
          if (recovered) {
            return applyCreated(recovered);
          }
        } catch {
          // Fall through to explicit error surface below.
        }
      }
      toast.error(formatError(error, t("assistant.inbox.errors.updateNoteFailed")));
      return null;
    }
  }

  async saveMessage(input: InboxSaveMessageInput): Promise<InboxItem | null> {
    const { signal } = this.lifetime;
    const threadId = input.threadId.trim();
    const messageId = input.messageId.trim();
    if (signal.aborted || !threadId || !messageId) return null;
    const isExcerpt = Boolean(input.excerpt);
    const busyKey = isExcerpt ? `${threadId}:${messageId}:excerpt` : `${threadId}:${messageId}`;
    if (!isExcerpt && this.store.savingMessageKeys.includes(busyKey)) return null;
    if (!isExcerpt) this.bumpSavedMessageOpSeq(threadId, messageId);
    this.store.savingMessageKeys = [...this.store.savingMessageKeys, busyKey];
    const applySaved = (saved: InboxItem): InboxItem => {
      this.listMutationEpoch += 1;
      this.store.byId[saved.id] = { status: "ready", item: saved };
      this.syncSavedMessageForItem(saved, true);
      if (this.store.itemState === "active") {
        const existingIndex = this.store.items.findIndex(item => item.id === saved.id);
        if (existingIndex >= 0) {
          const next = [...this.store.items];
          next[existingIndex] = saved;
          this.store.items = next;
        } else {
          this.store.items = [saved, ...this.store.items];
        }
      }
      this.syncPinnedItem(saved);
      this.pruneById();
      void this.reloadSilent();
      return saved;
    };
    try {
      const saved = await this.client.saveMessage({ ...input, threadId, messageId }, signal);
      if (signal.aborted) return null;
      return applySaved(saved);
    } catch (error) {
      if (signal.aborted) return null;
      if (!isExcerpt && error instanceof DokodRequestError && error.uncertain) {
        try {
          const notes = await this.client.batchResolveNotes(
            { threadId, messageIds: [messageId] },
            signal,
          );
          if (signal.aborted) return null;
          const matched = notes.find(note => note.messageId === messageId);
          if (matched?.itemId) {
            const recovered = await this.client.get(matched.itemId, signal);
            if (!signal.aborted) return applySaved(recovered);
          }
        } catch {
          // Fall through to explicit error surface below.
        }
      }
      toast.error(formatError(error, t("assistant.inbox.errors.saveMessageFailed")));
      return null;
    } finally {
      if (!signal.aborted) {
        this.store.savingMessageKeys = this.store.savingMessageKeys.filter(key => key !== busyKey);
      }
    }
  }

  async updateNoteBody(
    itemId: string,
    body: string,
  ): Promise<{ readonly ok: boolean; readonly item?: InboxItem; readonly error?: string }> {
    const { signal } = this.lifetime;
    if (signal.aborted || !itemId) return { ok: false };
    try {
      const updated = await this.client.update(itemId, { body }, signal);
      if (signal.aborted) return { ok: false };
      this.listMutationEpoch += 1;
      this.store.byId[updated.id] = { status: "ready", item: updated };
      const idx = this.store.items.findIndex(item => item.id === updated.id);
      if (idx >= 0) {
        const next = [...this.store.items];
        next[idx] = updated;
        this.store.items = next;
      }
      this.syncPinnedItem(updated);
      return { ok: true, item: updated };
    } catch (error) {
      if (signal.aborted) return { ok: false };
      if (error instanceof DokodRequestError && error.uncertain) {
        try {
          const latest = await this.client.get(itemId, signal);
          if (!signal.aborted && (latest.facts.ownerNote?.body ?? "") === body.trim()) {
            this.store.byId[latest.id] = { status: "ready", item: latest };
            const idx = this.store.items.findIndex(item => item.id === latest.id);
            if (idx >= 0) {
              const next = [...this.store.items];
              next[idx] = latest;
              this.store.items = next;
            }
            this.syncPinnedItem(latest);
            return { ok: true, item: latest };
          }
        } catch {
          // Fall through to report explicit error.
        }
      }
      const message = formatError(error, t("assistant.inbox.errors.updateNoteFailed"));
      return { ok: false, error: message };
    }
  }

  createQuoteAttachmentPreviewResolver(attachment: InboxQuoteAttachment): DriveViewerAttachmentResolver {
    const attachmentKey = `inbox-quote-att:${attachment.id}`;
    const fallbackName = attachment.name || t("assistant.inbox.previewFallbackName");
    const fallbackMime = attachment.mimeType ?? "";
    const unavailableError = () => new Error(t("assistant.inbox.errors.quoteAttachmentUnavailable"));
    const resolve = async (download: boolean, signal: AbortSignal) => {
      if (!this.threadAttachments) throw unavailableError();
      try {
        const result = await this.threadAttachments.attachment(attachment.id, signal, download ? { download: true } : undefined);
        if (!result.downloadUrl) throw unavailableError();
        return result;
      } catch (error) {
        if (error instanceof DokodServerError && (error.reason === "NOT_FOUND" || error.reason === "RESOURCE_NOT_FOUND" || error.reason === "RESOURCE_DELETED")) {
          throw unavailableError();
        }
        throw error;
      }
    };
    return {
      store: {
        items: {
          [attachmentKey]: {
            name: fallbackName,
            mimeType: fallbackMime,
          },
        },
      },
      peekContent: () => null,
      resolveDownload: async (_id, signal) => {
        const result = await resolve(true, signal);
        return { url: result.downloadUrl, fileName: result.name || fallbackName };
      },
      resolveContent: async (_id, signal) => {
        const result = await resolve(false, signal);
        return {
          url: result.downloadUrl,
          previewUrl: result.preview?.url,
          fileName: result.name || fallbackName,
          mimeType: result.mimeType || fallbackMime,
        };
      },
    };
  }

  async openQuoteAttachment(
    itemId: string,
    attachment: InboxQuoteAttachment,
    mode: "inline" | "download",
  ): Promise<void> {
    const { signal } = this.lifetime;
    const key = `quote:${itemId}:${attachment.id}:${mode}`;
    if (signal.aborted || this.store.assetBusyKey === key) return;
    const name = attachment.name || t("assistant.inbox.previewFallbackName");
    const mimeType = attachment.mimeType ?? "";
    if (!this.threadAttachments) {
      toast.error(t("assistant.inbox.errors.quoteAttachmentUnavailable"));
      return;
    }
    this.store.assetBusyKey = key;
    try {
      const resolved = await this.threadAttachments.attachment(
        attachment.id,
        signal,
        mode === "download" ? { download: true } : undefined,
      );
      if (signal.aborted) return;
      if (!resolved.downloadUrl) {
        toast.error(t("assistant.inbox.errors.quoteAttachmentUnavailable"));
        return;
      }
      if (mode === "inline" && isImageLikeAsset(name, mimeType)) {
        const asset: InboxAsset = {
          id: attachment.id,
          type: "resource",
          name,
          mimeType,
        };
        this.store.preview = {
          itemId,
          asset,
          quote: attachment,
          url: resolved.downloadUrl,
          previewUrl: resolved.preview?.url,
          loading: false,
          loadFailed: false,
          unsupported: !isPreviewImageResource(name, mimeType),
          error: "",
          mimeType,
          name,
          width: resolved.width,
          height: resolved.height,
          durationMs: resolved.durationMs,
        };
        return;
      }
      await downloadFileFromUrl(resolved.downloadUrl, resolved.name || name);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DokodServerError && (error.reason === "NOT_FOUND" || error.reason === "RESOURCE_NOT_FOUND" || error.reason === "RESOURCE_DELETED")) {
        toast.error(t("assistant.inbox.errors.quoteAttachmentUnavailable"));
      } else {
        toast.error(formatError(error, t("assistant.inbox.errors.openAssetFailed")));
      }
    } finally {
      if (!signal.aborted && this.store.assetBusyKey === key) this.store.assetBusyKey = "";
    }
  }

  private notifyPullRequestObserved(
    pr: InboxPullRequest,
    options?: PullRequestObservedOptions,
  ): void {
    for (const observer of [...this.pullRequestObservers]) {
      observer(pr, options);
    }
  }

  private reportPullRequestItem(item: InboxItem, options?: { readonly authoritative?: boolean }): void {
    if (this.pullRequestObservers.size === 0) return;
    if (item.facts.pullRequest) {
      this.notifyPullRequestObserved(item.facts.pullRequest, { item, ...options });
    }
    if (item.group?.members) {
      for (const member of item.group.members) {
        if (member.facts.pullRequest) {
          this.notifyPullRequestObserved(member.facts.pullRequest, { item: member, ...options });
        }
      }
    }
  }

  /** A removed item goes back on screen only when the active list is the one shown. */
  private canRestoreToShownList(item: InboxItem | undefined): item is InboxItem {
    return item !== undefined && this.store.itemState === "active";
  }

  private resetListForQuery(): void {
    this.store.phase = "loading";
    this.store.items = [];
    this.store.nextCursor = "";
    this.store.error = "";
    this.lastErrorAction = null;
    this.store.lastArrival = null;
    this.store.enteringIds = [];
    this.store.pulsingIds = [];
    this.knownSignatures.clear();
    this.hydratedBaseline = false;
    this.lockedOrderIds = null;
    this.latestServerItems = null;
    this.deferredArrivalIds.clear();
    this.cacheHydrationAttempted = false;
  }

  load(): Promise<void> {
    const itemState = this.store.itemState;
    if (this.store.phase === "ready") return this.reloadSilent();
    if (
      this.accountId &&
      itemState === "active" &&
      !this.cacheHydrationAttempted &&
      !this.hydratedBaseline &&
      this.store.items.length === 0
    ) {
      this.cacheHydrationAttempted = true;
      void readLocalReadCache<CachedInboxPage>(this.accountId, "inbox", "items").then((cached) => {
        if (
          !cached || itemState !== this.store.itemState ||
          this.lifetime.signal.aborted ||
          this.hydratedBaseline ||
          this.listMutationEpoch !== 0 ||
          this.store.items.length > 0
        ) {
          return;
        }
        const items = Array.isArray(cached.items) ? cached.items.filter(item => !this.archiving.has(item.id)) : [];
        if (items.length === 0 && (!Array.isArray(cached.connectors) || cached.connectors.length === 0)) {
          return;
        }
        this.store.items = items;
        this.seedItems(items);
        this.store.connectors = Array.isArray(cached.connectors) ? [...cached.connectors] : [];
        this.store.nextCursor = typeof cached.nextCursor === "string" ? cached.nextCursor : "";
        // Keep hydratedBaseline=false so the first authoritative network response
        // establishes the baseline without flashing stale arrival badges.
        this.store.phase = "ready";
      });
    }
    return this.fetchFirstPage({ showLoading: true, surfaceError: true, errorSource: "load" });
  }

  private syncPinnedItem(updated: InboxItem): void {
    const existingIndex = this.store.pinnedItems.findIndex(item => item.id === updated.id);
    const shouldInclude =
      updated.state === "active" &&
      updated.pinned === true &&
      !this.archiving.has(updated.id);
    if (!shouldInclude) {
      if (existingIndex >= 0) {
        this.store.pinnedItems = this.store.pinnedItems.filter(item => item.id !== updated.id);
      }
      return;
    }
    const next = [...this.store.pinnedItems];
    if (existingIndex >= 0) {
      next[existingIndex] = updated;
    } else {
      next.push(updated);
    }
    next.sort(compareInboxPinnedOrder);
    this.store.pinnedItems = next;
  }

  // The rail can confirm individual pin changes, but a partial or grouped
  // page cannot prove that a missing item left the account-wide Pin Hub.
  private reconcileListedPins(listed: readonly InboxItem[], completeActiveList: boolean): void {
    const pins = new Map(this.store.pinnedItems.map(item => [item.id, item]));
    let changed = false;
    if (completeActiveList && !listed.some(item => item.group)) {
      const present = new Set(listed.map(item => item.id));
      for (const item of this.latestServerItems ?? this.store.items) {
        if (item.pinned && !item.group && !present.has(item.id) && !this.optimisticPinState.has(item.id)) {
          if (pins.delete(item.id)) changed = true;
        }
      }
    }
    for (const item of listed) {
      if (this.optimisticPinState.has(item.id)) continue;
      const previous = pins.get(item.id);
      if (previous && Date.parse(previous.updatedAt) > Date.parse(item.updatedAt)) continue;
      if (!item.pinned || item.state !== "active") {
        if (pins.delete(item.id)) changed = true;
      } else if (!previous || previous.updatedAt !== item.updatedAt) {
        // The hub always shows flat items, even when the rail groups them.
        pins.set(item.id, item.group ? { ...item, group: undefined } : item);
        changed = true;
      }
    }
    if (changed) {
      this.store.pinnedItems = [...pins.values()].sort(compareInboxPinnedOrder);
      this.pinnedRefreshEpoch += 1;
    }
  }

  /** Loads all active pinned inbox items once for the unified Pin Hub (independent of right-rail pagination). */
  ensurePinnedLoaded(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.store.pinnedLoaded) return Promise.resolve();
    if (this.pinnedLoadPromise) return this.pinnedLoadPromise;
    return this.reloadPinnedItems();
  }

  /**
   * Registers an active visible Pin Hub watcher for closed-empty realtime
   * probes. When the last watcher leaves/hides, any queued debounce/cooldown
   * timer and pending rerun are canceled immediately.
   */
  acquirePinnedProbeWatcher(): () => void {
    let released = false;
    this.pinnedProbeWatchers += 1;
    return () => {
      if (released) return;
      released = true;
      this.pinnedProbeWatchers = Math.max(0, this.pinnedProbeWatchers - 1);
      if (this.pinnedProbeWatchers === 0) {
        this.clearPendingPinnedProbe();
      }
    };
  }

  /** Cancels any pending lightweight closed-state pinned probe and resolves waiters. */
  private clearPendingPinnedProbe(): void {
    if (this.pinnedProbeTimer !== undefined) {
      clearTimeout(this.pinnedProbeTimer);
      this.pinnedProbeTimer = undefined;
    }
    if (this.pinnedProbeVisibilityUnsub) {
      this.pinnedProbeVisibilityUnsub();
      this.pinnedProbeVisibilityUnsub = null;
    }
    this.probePendingRerun = false;
    this.probePendingRerunOptions = undefined;
    const resolve = this.pinnedProbeScheduledResolve;
    this.pinnedProbeScheduledResolve = null;
    this.pinnedProbeScheduledPromise = null;
    resolve?.();
  }

  private isDocumentHiddenForProbe(): boolean {
    return (
      typeof document !== "undefined" &&
      (document.hidden === true || document.visibilityState === "hidden")
    );
  }

  private deferPinnedProbeUntilVisible(options?: {
    readonly debounceMs?: number;
    readonly cooldownMs?: number;
    readonly now?: () => number;
  }): void {
    if (this.lifetime.signal.aborted || typeof document === "undefined") return;
    if (this.pinnedProbeVisibilityUnsub) {
      this.pinnedProbeVisibilityUnsub();
      this.pinnedProbeVisibilityUnsub = null;
    }
    const onVisibilityChange = () => {
      if (this.isDocumentHiddenForProbe()) return;
      if (this.pinnedProbeVisibilityUnsub) {
        this.pinnedProbeVisibilityUnsub();
        this.pinnedProbeVisibilityUnsub = null;
      }
      if (
        this.lifetime.signal.aborted ||
        this.pinnedLoadPromise ||
        this.store.pinnedItems.length > 0
      ) {
        return;
      }
      void this.schedulePinnedProbe(options);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    this.pinnedProbeVisibilityUnsub = () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }

  /**
   * Lightweight, singleton-coalesced single-page probe used when the Pin Hub
   * pill is closed and empty (`counts.all === 0`). Debounces and rate-limits
   * generic `dokod.inbox.changed` bursts to avoid 20-page reload storms while
   * still surfacing a 0→1 pinned inbox item created in another tab/client.
   */
  probePinnedPresenceFromRealtime(options?: {
    readonly debounceMs?: number;
    readonly cooldownMs?: number;
    readonly now?: () => number;
  }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.pinnedLoadPromise) {
      this.probePendingRerun = true;
      this.probePendingRerunOptions = options;
      return this.pinnedLoadPromise.then(
        () => this.pinnedProbeScheduledPromise ?? undefined,
      );
    }
    if (this.pinnedProbePromise) {
      this.probePendingRerun = true;
      this.probePendingRerunOptions = options;
      return this.pinnedProbePromise.then(
        () => this.pinnedProbeScheduledPromise ?? undefined,
      );
    }
    if (this.pinnedProbeTimer !== undefined) {
      return this.pinnedProbeScheduledPromise ?? Promise.resolve();
    }
    return this.schedulePinnedProbe(options);
  }

  private schedulePinnedProbe(options?: {
    readonly debounceMs?: number;
    readonly cooldownMs?: number;
    readonly now?: () => number;
  }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.pinnedProbeTimer !== undefined) {
      return this.pinnedProbeScheduledPromise ?? Promise.resolve();
    }

    const nowFn = options?.now ?? Date.now;
    const debounceMs = Math.max(0, options?.debounceMs ?? 400);
    const cooldownMs = Math.max(0, options?.cooldownMs ?? 10_000);
    const elapsed =
      this.lastPinnedProbeAt > 0
        ? Math.max(0, nowFn() - this.lastPinnedProbeAt)
        : Infinity;
    const delayMs = Math.max(
      debounceMs,
      elapsed < cooldownMs ? cooldownMs - elapsed : 0,
    );

    const scheduled = new Promise<void>((resolve) => {
      this.pinnedProbeScheduledResolve = resolve;
      this.pinnedProbeTimer = setTimeout(() => {
        this.pinnedProbeTimer = undefined;
        this.pinnedProbeScheduledResolve = null;
        this.pinnedProbeScheduledPromise = null;
        if (this.lifetime.signal.aborted) {
          resolve();
          return;
        }
        if (this.isDocumentHiddenForProbe()) {
          this.deferPinnedProbeUntilVisible(options);
          resolve();
          return;
        }
        if (this.pinnedLoadPromise) {
          void this.pinnedLoadPromise.finally(resolve);
          return;
        }
        const run = this.runSinglePagePinnedProbe(nowFn);
        this.pinnedProbePromise = run;
        void run.finally(() => {
          if (this.pinnedProbePromise === run) this.pinnedProbePromise = null;
          if (
            this.probePendingRerun &&
            !this.lifetime.signal.aborted &&
            !this.pinnedLoadPromise &&
            this.store.pinnedItems.length === 0
          ) {
            const rerunOptions = this.probePendingRerunOptions;
            this.probePendingRerun = false;
            this.probePendingRerunOptions = undefined;
            void this.schedulePinnedProbe(rerunOptions);
          } else {
            this.probePendingRerun = false;
            this.probePendingRerunOptions = undefined;
          }
          resolve();
        });
      }, delayMs);
    });
    this.pinnedProbeScheduledPromise = scheduled;
    return scheduled;
  }

  private async runSinglePagePinnedProbe(nowFn: () => number): Promise<void> {
    const { signal } = this.lifetime;
    if (signal.aborted) return;
    const startRefreshEpoch = this.pinnedRefreshEpoch;
    const startCommittedEpoch = this.pinnedCommittedEpoch;
    this.probePendingRerun = false;
    let requestAttempted = false;
    try {
      requestAttempted = true;
      const page = await this.client.list(
        { state: "active", pinnedOnly: true, pageSize: 20 },
        signal,
      );
      if (signal.aborted) return;
      this.lastPinnedProbeAt = nowFn();
      if (
        this.pinnedLoadPromise ||
        this.pinnedRefreshEpoch !== startRefreshEpoch ||
        this.pinnedCommittedEpoch !== startCommittedEpoch
      ) {
        return;
      }

      const collectedById = new Map<string, InboxItem>();
      for (const item of page.items) {
        if (!item.id || collectedById.has(item.id)) continue;
        if (item.state !== "active" || !item.pinned) continue;
        collectedById.set(item.id, item);
      }

      const collected: InboxItem[] = [];
      for (const item of collectedById.values()) {
        if (this.archiving.has(item.id)) continue;
        const optimistic = this.optimisticPinState.get(item.id);
        if (optimistic) {
          if (!optimistic.pinned) continue;
          collected.push(optimistic.item);
          continue;
        }
        collected.push(item);
        this.store.byId[item.id] = { status: "ready", item };
      }
      for (const [id, optimistic] of this.optimisticPinState) {
        if (!optimistic.pinned || this.archiving.has(id) || collectedById.has(id)) continue;
        if (optimistic.item.state === "active") {
          collected.push(optimistic.item);
        }
      }
      collected.sort(compareInboxPinnedOrder);
      this.store.pinnedItems = collected;
      this.store.pinnedLoaded = true;

      if (
        page.nextCursor &&
        collected.length > 0 &&
        !signal.aborted &&
        this.pinnedRefreshEpoch === startRefreshEpoch
      ) {
        await this.reloadPinnedItems();
      }
    } catch {
      // Silent background probe; explicit actions surface their own errors.
    } finally {
      if (requestAttempted && !signal.aborted) {
        this.lastPinnedProbeAt = nowFn();
      }
    }
  }

  /** Refreshes the dedicated all-account pinned inbox items list via `pinnedOnly=true` pagination. */
  reloadPinnedItems(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    this.pinnedRefreshEpoch += 1;
    this.clearPendingPinnedProbe();
    if (this.pinnedLoadPromise) {
      this.queuedPinnedReload = true;
      return this.pinnedLoadPromise;
    }
    let run!: Promise<void>;
    run = (async () => {
      const { signal } = this.lifetime;
      try {
        let staleRetries = 0;
        do {
          this.queuedPinnedReload = false;
          const startCommittedEpoch = this.pinnedCommittedEpoch;
          const collectedById = new Map<string, InboxItem>();
          let cursor = "";
          for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
            if (signal.aborted) return;
            const page = await this.client.list(
              { state: "active", pinnedOnly: true, pageSize: 100, cursor: cursor || undefined },
              signal,
            );
            if (signal.aborted) return;
            for (const item of page.items) {
              if (!item.id || collectedById.has(item.id)) continue;
              if (item.state !== "active" || !item.pinned) continue;
              collectedById.set(item.id, item);
            }
            if (!page.nextCursor || page.nextCursor === cursor) break;
            cursor = page.nextCursor;
          }
          // If a local pin/archive mutation settled while this fetch was in-flight,
          // discard the stale snapshot and re-read once for fresh server truth.
          if (this.pinnedCommittedEpoch !== startCommittedEpoch && staleRetries < 3) {
            staleRetries += 1;
            this.queuedPinnedReload = true;
            continue;
          }
          // Reconcile server snapshot against any still in-flight optimistic archive/pin actions.
          const collected: InboxItem[] = [];
          for (const item of collectedById.values()) {
            if (this.archiving.has(item.id)) continue;
            const optimistic = this.optimisticPinState.get(item.id);
            if (optimistic) {
              if (!optimistic.pinned) continue;
              collected.push(optimistic.item);
              continue;
            }
            // pinnedOnly returns flat rows. Detail and right-rail reads own byId.
            collected.push(item);
          }
          for (const [id, optimistic] of this.optimisticPinState) {
            if (!optimistic.pinned || this.archiving.has(id) || collectedById.has(id)) continue;
            if (optimistic.item.state === "active") {
              collected.push(optimistic.item);
            }
          }
          const wasPinnedLoaded = this.store.pinnedLoaded;
          collected.sort(compareInboxPinnedOrder);
          this.store.pinnedItems = collected;
          this.store.pinnedLoaded = true;
          if (wasPinnedLoaded) {
            this.lastPinnedProbeAt = Date.now();
          }
        } while (this.queuedPinnedReload && !signal.aborted);
      } catch {
        // Silent background sync; explicit actions surface their own errors.
      } finally {
        if (this.pinnedLoadPromise === run) {
          this.pinnedLoadPromise = null;
          if (
            this.probePendingRerun &&
            !signal.aborted &&
            this.store.pinnedItems.length === 0 &&
            this.pinnedProbeWatchers > 0
          ) {
            const rerunOptions = this.probePendingRerunOptions;
            this.probePendingRerun = false;
            this.probePendingRerunOptions = undefined;
            void this.schedulePinnedProbe(rerunOptions);
          } else {
            this.probePendingRerun = false;
            this.probePendingRerunOptions = undefined;
          }
        }
      }
    })();
    this.pinnedLoadPromise = run;
    return run;
  }

  private capturePinState(id: string) {
    const find = (items?: readonly InboxItem[] | null) => items?.find(item => item.id === id);
    const view = this.viewSnapshotKey(this.store.itemState);
    const listed = find(this.store.items)?.pinned;
    const latest = find(this.latestServerItems)?.pinned;
    // Switching views during the write moves the current list into a snapshot.
    const snapshots = {
      active: find(this.activeSnapshot?.items)?.pinned,
      archived: find(this.archivedSnapshot?.items)?.pinned,
    };
    snapshots[view] = latest ?? listed;
    return {
      detail: this.store.byId[id]?.item?.pinned,
      hub: find(this.store.pinnedItems),
      view, listed, latest, snapshots,
    };
  }

  private patchItemInPlace(
    updated: InboxItem,
    mode: "pin" | "replace" = "replace",
    rollback?: ReturnType<InboxService["capturePinState"]>,
    emitPrObserved = true,
  ): void {
    const merge = (existing: InboxItem, previous?: boolean) => {
      if (mode === "replace") return updated;
      if (rollback) return previous === undefined ? existing : { ...existing, pinned: previous };
      return {
        ...existing,
        pinned: updated.pinned,
        updatedAt: !this.optimisticPinState.has(updated.id) && Date.parse(updated.updatedAt) > Date.parse(existing.updatedAt)
          ? updated.updatedAt : existing.updatedAt,
      };
    };
    const patch = (items: InboxItem[], state: InboxItemState, previous?: boolean): InboxItem[] => {
      const index = items.findIndex(item => item.id === updated.id);
      if (index < 0) return items;
      const next = [...items];
      const merged = merge(items[index]!, previous);
      const matches = merged.state === state;
      if (matches) next[index] = merged;
      else next.splice(index, 1);
      return next;
    };
    const read = this.groupReads.get(updated.id);
    if (read && mode === "pin") read.pinChanged = true;
    const cached = this.store.byId[updated.id];
    if (mode === "replace") this.store.byId[updated.id] = { status: "ready", item: updated };
    else if (cached?.item) this.store.byId[updated.id] = { ...cached, item: merge(cached.item, rollback?.detail) };
    if (mode === "replace" && emitPrObserved) this.reportPullRequestItem(updated);
    const view = this.viewSnapshotKey(this.store.itemState);
    const listed = rollback?.view === view ? rollback.listed : rollback?.snapshots[view];
    this.store.items = patch(this.store.items, this.store.itemState, listed);
    const hub = this.store.pinnedItems.find(item => item.id === updated.id);
    this.syncPinnedItem(rollback
      ? rollback.hub ?? { ...updated, pinned: false }
      : hub ? merge(hub) : updated);
    if (this.latestServerItems !== null) {
      const latest = rollback?.view === view ? rollback.latest : rollback?.snapshots[view];
      this.latestServerItems = patch(this.latestServerItems, this.store.itemState, latest);
    }
    if (this.activeSnapshot !== null) {
      this.activeSnapshot.items = patch(this.activeSnapshot.items, "active", rollback?.snapshots.active);
    }
    if (this.archivedSnapshot !== null) {
      this.archivedSnapshot.items = patch(this.archivedSnapshot.items, "archived", rollback?.snapshots.archived);
    }
  }

  private viewSnapshotKey(itemState: InboxItemState): "active" | "archived" {
    return itemState === "archived" ? "archived" : "active";
  }

  private getViewSnapshot(key: "active" | "archived"): InboxViewSnapshot | null {
    return key === "archived" ? this.archivedSnapshot : this.activeSnapshot;
  }

  private setViewSnapshot(key: "active" | "archived", snapshot: InboxViewSnapshot | null): void {
    if (key === "archived") this.archivedSnapshot = snapshot;
    else this.activeSnapshot = snapshot;
  }

  private saveCurrentViewSnapshot(): void {
    if (
      this.store.phase !== "ready" &&
      this.store.items.length === 0 &&
      !this.hydratedBaseline
    ) {
      return;
    }
    const key = this.viewSnapshotKey(this.store.itemState);
    const sourceItems = this.latestServerItems ?? this.store.items;
    const filtered =
      key === "archived"
        ? [...sourceItems]
        : sourceItems.filter(item => !this.archiving.has(item.id));
    this.setViewSnapshot(key, {
      items: filtered,
      nextCursor: this.store.nextCursor,
      knownSignatures: new Map(this.knownSignatures),
      hydratedBaseline: this.hydratedBaseline,
    });
  }

  private restoreViewSnapshot(key: "active" | "archived"): boolean {
    const snap = this.getViewSnapshot(key);
    if (snap === null) return false;
    this.setViewSnapshot(key, null);
    this.store.items =
      key === "archived"
        ? [...snap.items]
        : snap.items.filter(item => !this.archiving.has(item.id));
    this.store.nextCursor = snap.nextCursor;
    this.store.error = "";
    this.lastErrorAction = null;
    this.store.lastArrival = null;
    this.store.enteringIds = [];
    this.store.pulsingIds = [];
    this.knownSignatures.clear();
    for (const [id, sig] of snap.knownSignatures) {
      this.knownSignatures.set(id, sig);
    }
    this.hydratedBaseline = snap.hydratedBaseline;
    this.lockedOrderIds = null;
    this.latestServerItems = null;
    this.deferredArrivalIds.clear();
    this.store.phase = "ready";
    return true;
  }

  private cacheActivePage(items: readonly InboxItem[], connectors: readonly InboxConnectorStatus[], nextCursor: string): void {
    if (!this.accountId) return;
    writeLocalReadCache<CachedInboxPage>(this.accountId, "inbox", "items", {
      items: items.slice(0, pageSize),
      connectors: [...connectors],
      nextCursor,
    });
  }

  selectItemState(itemState: InboxItemState): void {
    if (itemState === this.store.itemState) return;
    this.saveCurrentViewSnapshot();

    this.store.itemState = itemState;

    const targetKey = this.viewSnapshotKey(this.store.itemState);
    const restored = this.restoreViewSnapshot(targetKey);
    if (!restored) {
      this.resetListForQuery();
    }
    if (itemState === "archived" && this.pendingArchives.size > 0) {
      void this.flushPendingArchives().then(() => {
        if (!this.lifetime.signal.aborted && itemState === this.store.itemState) {
          void (restored ? this.reloadSilent() : this.load());
        }
      });
      return;
    }
    void (restored ? this.reloadSilent() : this.load());
  }

  async setPinned(item: InboxItem): Promise<void> {
    const { signal } = this.lifetime;
    if (signal.aborted || !item.id || this.pinning.has(item.id)) return;
    // Toggle the state displayed by the caller. The other projection may be stale.
    const previous = this.capturePinState(item.id);
    const nextPinned = !item.pinned;
    const optimisticItem = { ...item, pinned: nextPinned };
    this.pinning.add(item.id);
    this.optimisticPinState.set(item.id, { item: optimisticItem, pinned: nextPinned });
    this.store.error = "";
    this.lastErrorAction = null;
    this.patchItemInPlace(optimisticItem, "pin");

    try {
      const saved = await this.client.update(item.id, { pinned: nextPinned }, signal);
      if (signal.aborted) return;
      this.optimisticPinState.delete(item.id);
      this.pinnedCommittedEpoch += 1;
      this.patchItemInPlace(saved, "pin");
      this.pruneById();
      // Pinning moves the item in the Server order and its folding.
      void this.reloadSilent();
    } catch (error) {
      if (signal.aborted) return;
      let restoredFromServer: InboxItem | undefined;
      if (error instanceof DokodRequestError && error.uncertain) {
        restoredFromServer = await this.client.get(item.id, signal).catch(() => undefined);
        if (signal.aborted) return;
      }
      this.optimisticPinState.delete(item.id);
      this.pinnedCommittedEpoch += 1;
      if (restoredFromServer) {
        this.patchItemInPlace(restoredFromServer, "pin");
        if (restoredFromServer.pinned === nextPinned) {
          void this.reloadSilent();
          return;
        }
      } else {
        this.patchItemInPlace(item, "pin", previous);
      }
      const message = formatError(error, t("assistant.inbox.pinFailed"));
      toast.error(message);
    } finally {
      this.optimisticPinState.delete(item.id);
      this.pinning.delete(item.id);
    }
  }

  reportAssetPreviewLoaded(itemId: string, assetId: string): void {
    this.previewAutoRetried.delete(`${itemId}:${assetId}`);
    const preview = this.store.preview;
    if (preview && preview.itemId === itemId && preview.asset.id === assetId && (preview.loading || preview.loadFailed || preview.error)) {
      this.store.preview = { ...preview, loading: false, loadFailed: false, error: "" };
    }
  }

  reportAssetPreviewLoadError(itemId: string, assetId: string, failedUrl?: string): void {
    const preview = this.store.preview;
    if (!preview || preview.itemId !== itemId || preview.asset.id !== assetId || preview.loading || preview.loadFailed || preview.unsupported) {
      return;
    }
    const assetKey = `${itemId}:${assetId}`;
    // If the CDN preview URL failed, fall back to the signed original URL first
    // before spending a re-sign round-trip.
    if (
      preview.previewUrl &&
      !preview.previewFailed &&
      (!failedUrl || failedUrl === preview.previewUrl)
    ) {
      this.failedAssetPreviews.delete(assetKey);
      this.failedAssetPreviews.add(assetKey);
      while (this.failedAssetPreviews.size > MAX_FAILED_ASSET_PREVIEWS) {
        const oldest = this.failedAssetPreviews.values().next().value;
        if (oldest === undefined) break;
        this.failedAssetPreviews.delete(oldest);
      }
      this.store.preview = {
        ...preview,
        previewFailed: true,
        loading: false,
        loadFailed: false,
        error: "",
      };
      return;
    }
    this.assetUrlCache.delete(`${itemId}:${assetId}:inline`);
    if (!this.previewAutoRetried.has(assetKey)) {
      this.previewAutoRetried.add(assetKey);
      void this.openResourceAsset(itemId, preview.asset, "inline", { autoRetry: true });
      return;
    }
    this.store.preview = { ...preview, loading: false, loadFailed: true };
  }
  reloadSilent(): Promise<void> {
    return this.fetchFirstPage({ showLoading: false });
  }

  /** Retries the most recent failed user-visible Inbox action (manual refresh, pagination, or initial load). */
  retry(): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.lastErrorAction === "refresh") {
      return this.refresh();
    }
    if (this.lastErrorAction === "loadMore" && this.store.nextCursor) {
      return this.loadMore();
    }
    this.store.error = "";
    this.lastErrorAction = null;
    return this.fetchFirstPage({
      showLoading: this.store.items.length === 0,
      surfaceError: true,
      errorSource: "load",
    });
  }

  private cancelPendingRealtimeReload(): boolean {
    if (this.realtimeDebounceTimer === undefined) return false;
    clearTimeout(this.realtimeDebounceTimer);
    this.realtimeDebounceTimer = undefined;
    const resolvers = this.realtimeDebounceResolvers.splice(0);
    for (const done of resolvers) done();
    return true;
  }

  /**
   * Reloads the committed Inbox snapshot after a realtime invalidation or WS
   * reconnect. Pure dokod read: never triggers external connector syncs or
   * wakes a sandbox. Coalesces rapid bursts with a short trailing debounce; if
   * a read is already in flight, one follow-up pass runs right after so no
   * committed change is dropped.
   */
  reloadFromRealtime(options?: {
    readonly shouldRun?: () => boolean;
    readonly onDeferred?: () => void;
  }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.store.bulkArchiving) {
      this.pendingReloadAfterBulk = true;
      return Promise.resolve();
    }
    if (this.loadPromise) {
      this.queuedReload = true;
      return this.loadPromise;
    }
    if (this.realtimeDebounceTimer !== undefined) {
      clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = undefined;
    }
    return new Promise<void>((resolve) => {
      this.realtimeDebounceResolvers.push(resolve);
      this.realtimeDebounceTimer = setTimeout(() => {
        this.realtimeDebounceTimer = undefined;
        const flushResolvers = () => {
          const resolvers = this.realtimeDebounceResolvers.splice(0);
          for (const done of resolvers) done();
        };
        if (this.lifetime.signal.aborted) {
          flushResolvers();
          return;
        }
        if (options?.shouldRun && !options.shouldRun()) {
          options.onDeferred?.();
          flushResolvers();
          return;
        }
        if (this.store.bulkArchiving) {
          this.pendingReloadAfterBulk = true;
          flushResolvers();
          return;
        }
        // Pin Hub owns its visible refresh and closed empty-state probe.
        void this.fetchFirstPage({ showLoading: false }).finally(flushResolvers);
      }, 250);
    });
  }

  private fetchFirstPage(options: {
    showLoading: boolean;
    surfaceError?: boolean;
    errorSource?: "load" | "refresh";
  }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.loadPromise) {
      this.queuedReload = true;
      if (options.surfaceError) {
        this.queuedSurfaceError = true;
        if (options.errorSource === "refresh") {
          this.queuedErrorSource = "refresh";
        }
      }
      return this.loadPromise;
    }
    let run!: Promise<void>;
    run = (async () => {
      const { signal } = this.lifetime;
      let showLoadingNow = options.showLoading;
      let surfaceErrorNow = options.surfaceError ?? options.showLoading;
      let errorSourceNow: "load" | "refresh" = options.errorSource ?? "load";
      try {
        while (!signal.aborted) {
          this.queuedReload = false;
          if (this.queuedSurfaceError) {
            surfaceErrorNow = true;
            if (this.queuedErrorSource === "refresh") {
              errorSourceNow = "refresh";
            }
            this.queuedSurfaceError = false;
            this.queuedErrorSource = "load";
          }
          if (showLoadingNow) {
            if (this.store.items.length === 0) this.store.phase = "loading";
            this.store.error = "";
            this.lastErrorAction = null;
          }
          const epochBefore = this.listMutationEpoch;
          const pinEpoch = this.pinnedCommittedEpoch;
          const refreshEpoch = this.pinnedRefreshEpoch;
          const itemState = this.store.itemState;
          let page;
          try {
            page = await this.client.list({ state: itemState, pageSize }, signal);
          } catch (error) {
            if (signal.aborted) return;
            if (itemState !== this.store.itemState) {
              showLoadingNow = false;
              surfaceErrorNow = false;
              errorSourceNow = "load";
              continue;
            }
            if (this.queuedReload) {
              // Pass 1 failed; preserve surfaceErrorNow / errorSourceNow so a
              // trailing silent reload cannot swallow a manual refresh error.
              showLoadingNow = false;
              continue;
            }
            if (!surfaceErrorNow && this.store.phase === "ready") return;
            this.lastErrorAction = errorSourceNow;
            this.store.error = formatError(
              error,
              t(
                errorSourceNow === "refresh"
                  ? "assistant.inbox.errors.refreshFailed"
                  : "assistant.inbox.errors.loadFailed",
              ),
            );
            if (this.store.phase === "loading") this.store.phase = "error";
            return;
          }
          if (itemState !== this.store.itemState) {
            showLoadingNow = false;
            surfaceErrorNow = false;
            errorSourceNow = "load";
            continue;
          }
          if (signal.aborted) return;
          if (this.listMutationEpoch !== epochBefore) {
            showLoadingNow = false;
            continue;
          }
          const listedItems = itemState === "active"
            ? page.items.filter(item => !this.archiving.has(item.id))
            : [...page.items];
          const previousPullRequestRefs = new Set<string>();
          for (const item of this.store.items) {
            const pr = item.facts.pullRequest;
            if (pr && !this.archiving.has(item.id)) {
              previousPullRequestRefs.add(pullRequestRefKey(pr.repository, pr.number));
            }
          }
          let actionableNewIds: string[] = [];
          if (itemState === "active") {
            this.cacheActivePage(listedItems, page.connectors, page.nextCursor ?? "");
            actionableNewIds = this.reconcileArrivals(listedItems);
          }
          if (
            this.store.pinnedLoaded && !this.pinnedLoadPromise &&
            pinEpoch === this.pinnedCommittedEpoch && refreshEpoch === this.pinnedRefreshEpoch
          ) {
            this.reconcileListedPins(listedItems, itemState === "active" && !page.nextCursor);
          }
          // Keep the cached server page factual. Only the live rail and detail
          // should reflect a pin that is still awaiting acknowledgement.
          if (this.optimisticPinState.size) {
            for (const [index, item] of listedItems.entries()) {
              const pending = this.optimisticPinState.get(item.id);
              if (pending) listedItems[index] = { ...item, pinned: pending.pinned };
            }
          }
          this.applyListedItems(listedItems, actionableNewIds);
          this.seedItems(listedItems);
          if (previousPullRequestRefs.size > 0 && this.pullRequestsRemovedObservers.size > 0) {
            for (const item of listedItems) {
              const pr = item.facts.pullRequest;
              if (pr) previousPullRequestRefs.delete(pullRequestRefKey(pr.repository, pr.number));
            }
            if (previousPullRequestRefs.size > 0) {
              for (const observer of [...this.pullRequestsRemovedObservers]) {
                observer(previousPullRequestRefs);
              }
            }
          }
          this.store.connectors = [...page.connectors];
          this.store.nextCursor = page.nextCursor ?? "";
          this.store.phase = "ready";
          this.store.error = "";
          this.lastErrorAction = null;
          if (
            this.store.selectedId &&
            !this.store.items.some(item => item.id === this.store.selectedId) &&
            !this.store.byId[this.store.selectedId]
          ) {
            this.store.selectedId = null;
            this.releaseOrderLock();
          }
          if (!this.queuedReload) break;
          showLoadingNow = false;
          surfaceErrorNow = false;
          errorSourceNow = "load";
        }
      } finally {
        this.queuedReload = false;
        this.queuedSurfaceError = false;
        this.queuedErrorSource = "load";
        this.loadPromise = null;
      }
    })();
    this.loadPromise = run;
    return run;
  }

  // A refresh, view switch or order-lock transition replaces the array.
  // The locked projection and the server order can have different members.
  private readonly pageIndexes = new WeakMap<InboxItem[], {
    ids: Set<string>;
    groups: Set<string>;
  }>();

  private appendPage(items: InboxItem[], page: readonly InboxItem[]): InboxItem[] {
    let index = this.pageIndexes.get(items);
    if (!index) {
      index = { ids: new Set(), groups: new Set() };
      for (const item of items) {
        index.ids.add(item.id);
        if (item.group) index.groups.add(item.group.groupKey);
      }
      this.pageIndexes.set(items, index);
    }
    const appended: InboxItem[] = [];
    for (const item of page) {
      if (index.ids.has(item.id) || (item.group && index.groups.has(item.group.groupKey))) continue;
      index.ids.add(item.id);
      if (item.group) index.groups.add(item.group.groupKey);
      appended.push(item);
    }
    items.push(...appended);
    return appended;
  }

  async loadMore(): Promise<void> {
    const { signal } = this.lifetime;
    if (signal.aborted || this.store.loadingMore || !this.store.nextCursor) return;
    this.store.loadingMore = true;
    this.store.error = "";
    this.lastErrorAction = null;
    const itemState = this.store.itemState;
    const cursor = this.store.nextCursor;
    const epochBefore = this.listMutationEpoch;
    try {
      const page = await this.client.list({ state: itemState, pageSize, cursor }, signal);
      if (signal.aborted || itemState !== this.store.itemState || cursor !== this.store.nextCursor) return;
      let listed = page.items.filter(item => (itemState !== "active" || !this.archiving.has(item.id)));
      if (epochBefore !== this.listMutationEpoch) {
        listed = listed.map(item => {
          const cached = this.store.byId[item.id]?.item;
          return cached && Date.parse(cached.updatedAt) >= Date.parse(item.updatedAt) ? cached : item;
        }).filter(item => item.state === itemState);
      }
      const appended = this.appendPage(this.store.items, listed);
      if (itemState === "active") {
        for (const item of appended) {
          this.knownSignatures.set(item.id, itemActivitySignature(item));
        }
      }
      if (this.lockedOrderIds !== null) {
        this.lockedOrderIds.push(...appended.map(item => item.id));
      }
      if (this.latestServerItems !== null) {
        this.appendPage(this.latestServerItems, listed);
      }
      this.seedItems(appended);
      this.store.nextCursor = page.nextCursor ?? "";
    } catch (error) {
      if (!signal.aborted && itemState === this.store.itemState) {
        this.lastErrorAction = "loadMore";
        this.store.error = formatError(error, t("assistant.inbox.errors.loadMoreFailed"));
      }
    } finally {
      if (!signal.aborted) this.store.loadingMore = false;
    }
  }

  /** Starts the refresh signal while the Inbox pane and document are visible. */
  watchVisible(options?: {
    readonly deferAutoRefreshMs?: number;
    readonly deferAutoRefreshUntil?: Promise<void>;
  }): () => void {
    const deferMs = Math.max(0, options?.deferAutoRefreshMs ?? 0);
    const deferUntil = options?.deferAutoRefreshUntil;
    let disposed = false;
    let countingVisible = false;
    let gateSettled = !deferUntil;
    let deferredRefreshTimer: ReturnType<typeof setTimeout> | undefined;
    let initialAutoRefreshTriggered = false;
    let interval: ReturnType<typeof setInterval> | undefined;

    const setVisible = (next: boolean) => {
      if (countingVisible === next) return;
      countingVisible = next;
      this.visibleWatchers += next ? 1 : -1;
    };

    const ensureFreshSnapshot = () => {
      if (disposed || this.lifetime.signal.aborted) return;
      this.cancelPendingRealtimeReload();
      if (this.store.phase === "loading") {
        if (!this.loadPromise) void this.load();
        return;
      }
      // Re-opening the right rail or returning from hidden/another surface
      // must refresh the dokod snapshot silently (coalescing only with an
      // already in-flight list read) so connector refresh cooldown never leaves
      // stale items on screen. Cancelling any pending realtime debounce timer
      // avoids a duplicate list read 250ms later; Pin Hub owns its own refresh.
      if (!this.loadPromise) {
        void this.reloadSilent();
      }
    };

    const stop = () => {
      if (deferredRefreshTimer !== undefined) {
        clearTimeout(deferredRefreshTimer);
        deferredRefreshTimer = undefined;
      }
      clearInterval(interval);
      interval = undefined;
    };
    const startPeriodicRefresh = () => {
      if (disposed || this.lifetime.signal.aborted || interval !== undefined) return;
      initialAutoRefreshTriggered = true;
      void this.startAutoRefresh();
      interval = setInterval(() => { void this.startAutoRefresh(); }, inboxRefreshIntervalMs);
    };
    const scheduleAutoRefresh = () => {
      if (disposed || this.lifetime.signal.aborted) return;
      if (document.visibilityState !== "visible") return;
      if (interval !== undefined || deferredRefreshTimer !== undefined) return;
      if (!gateSettled) return;
      if (deferMs > 0 && !initialAutoRefreshTriggered) {
        deferredRefreshTimer = setTimeout(() => {
          deferredRefreshTimer = undefined;
          if (!disposed && !this.lifetime.signal.aborted && document.visibilityState === "visible") {
            startPeriodicRefresh();
          }
        }, deferMs);
      } else {
        startPeriodicRefresh();
      }
    };
    if (deferUntil) {
      void deferUntil.then(
        () => {
          gateSettled = true;
          scheduleAutoRefresh();
        },
        () => {
          gateSettled = true;
          scheduleAutoRefresh();
        },
      );
    }
    const visibilityChanged = (visible: boolean) => {
      if (!visible) {
        setVisible(false);
        stop();
      } else {
        setVisible(true);
        ensureFreshSnapshot();
        scheduleAutoRefresh();
      }
    };
    const unsubscribe = observeDocumentVisibility(visibilityChanged);
    visibilityChanged(document.visibilityState === "visible");
    return () => {
      disposed = true;
      setVisible(false);
      unsubscribe();
      stop();
    };
  }

  private startAutoRefresh(): Promise<void> {
    if (this.autoRefreshInFlight) return this.autoRefreshInFlight;
    // Keep an admitted auto refresh bound to service lifetime rather than pane
    // visibility so switching tabs stops future intervals without aborting the
    // sync that already claimed the server cooldown window.
    const task = this.runRefresh("auto", this.lifetime.signal).finally(() => {
      if (this.autoRefreshInFlight === task) this.autoRefreshInFlight = null;
    });
    this.autoRefreshInFlight = task;
    return task;
  }

  async refresh(): Promise<void> {
    const { signal } = this.lifetime;
    if (signal.aborted || this.store.refreshing) return;
    this.store.refreshSeq += 1;
    this.store.refreshing = true;
    this.store.error = "";
    this.lastErrorAction = null;
    try {
      await this.runRefresh("manual", signal);
    } catch (error) {
      if (!signal.aborted) {
        this.lastErrorAction = "refresh";
        this.store.error = formatError(error, t("assistant.inbox.errors.refreshFailed"));
      }
    } finally {
      if (!signal.aborted) this.store.refreshing = false;
    }
  }

  private async runRefresh(mode: InboxRefreshMode, signal: AbortSignal): Promise<void> {
    let throttled = false;
    try {
      const result = await this.client.refresh(mode, signal);
      throttled = result?.throttled === true;
    } catch (error) {
      if (mode === "manual") throw error;
    }
    if (signal.aborted) return;
    if (mode === "manual") {
      await Promise.all([
        this.fetchFirstPage({
          showLoading: this.store.phase !== "ready",
          surfaceError: true,
          errorSource: "refresh",
        }),
        this.store.pinnedLoaded ? this.reloadPinnedItems() : Promise.resolve(),
      ]);
      return;
    }
    if (throttled && (this.store.phase === "ready" || this.loadPromise !== null)) {
      return;
    }
    if (this.visibleWatchers <= 0) {
      return;
    }
    await this.load();
  }

  readonly archiveUndo = new ArchiveUndoHistory();

  private readonly pendingArchives = new Map<
    string,
    {
      timer: ReturnType<typeof setTimeout> | undefined;
      groupKey?: string;
      index: number;
      previousItem: InboxItem | undefined;
      previousById: InboxItemCacheEntry | undefined;
      reopen: () => void;
      prompt: ArchiveUndoPrompt;
    }
  >();
  private bulkArchiveSeq = 0;
  private pendingBulkArchive: {
    id: number;
    timer: ReturnType<typeof setTimeout> | undefined;
    targets: string[];
    groupKeys: ReadonlyMap<string, string | undefined>;
    indexById: Map<string, number>;
    previousItemById: Map<string, InboxItem | undefined>;
    previousCacheById: Map<string, InboxItemCacheEntry | undefined>;
    reopen: () => void;
    prompt: ArchiveUndoPrompt;
  } | null = null;
  /** Where the last archive or Undo left the drawer. Anything else in it was opened by the user. */
  private drawerLeftAt: string | null = null;

  private async flushPendingArchives(): Promise<void> {
    const commits: Promise<void>[] = [];
    if (this.pendingArchives.size > 0) {
      const entries = [...this.pendingArchives.entries()];
      this.pendingArchives.clear();
      for (const [itemId, pending] of entries) {
        clearTimeout(pending.timer);
        pending.prompt.close();
        this.archiveUndo.withdraw(archiveUndoKey(itemId));
        commits.push(this.commitArchive(itemId, pending.groupKey, pending.index, pending.previousItem, pending.previousById));
      }
    }
    if (this.pendingBulkArchive) {
      const bulk = this.pendingBulkArchive;
      this.pendingBulkArchive = null;
      clearTimeout(bulk.timer);
      this.archiveUndo.withdraw("inbox-batch");
      bulk.prompt.close();
      commits.push(this.commitBulkArchive(bulk));
    }
    if (commits.length > 0) {
      await Promise.all(commits);
    }
  }

  /** An archive reaches the server once its prompt is gone, so that Undo works for as long as it shows. */
  private commitAfterPrompt(pending: { timer: ReturnType<typeof setTimeout> | undefined; readonly prompt: ArchiveUndoPrompt }, commit: () => void, delay = ARCHIVE_UNDO_MS): void {
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => {
      // Prompts stand still on a hidden page, which may never be shown again.
      if (pending.prompt.isOpen() && globalThis.document?.visibilityState !== "hidden") {
        this.commitAfterPrompt(pending, commit, archivePromptCheckMs);
        return;
      }
      pending.prompt.close();
      commit();
    }, delay);
  }

  /** What the drawer shows: an Inbox item ID, or the key of a pull request opened from elsewhere. */
  private shownInDrawer(): string | null {
    const pullRequest = this.pullRequestViewer.store.active;
    return this.store.selectedId ?? pullRequest?.sourceInboxItemId ?? pullRequest?.key ?? null;
  }

  /** Moves the drawer from an archived item to `nextId`, or closes it. Returns what Undo calls to open the item again. */
  private leaveArchived(archivedIds: ReadonlySet<string>, nextId: string | null): () => void {
    const itemId = this.shownInDrawer();
    if (!itemId || !archivedIds.has(itemId)) return () => {};
    const { preview } = this.store;
    this.pullRequestViewer.close();
    this.select(nextId);
    this.drawerLeftAt = nextId;
    return () => {
      if (this.store.itemState !== "active" || this.shownInDrawer() !== this.drawerLeftAt) return;
      this.select(itemId);
      this.store.preview = preview;
      this.drawerLeftAt = itemId;
    };
  }

  private undoPendingBulkArchive(batchId: number): boolean {
    const bulk = this.pendingBulkArchive;
    if (!bulk || bulk.id !== batchId) return false;
    clearTimeout(bulk.timer);
    this.archiveUndo.withdraw("inbox-batch");
    bulk.prompt.close();
    this.pendingBulkArchive = null;
    const targetSet = new Set(bulk.targets);
    for (const id of bulk.targets) {
      this.archiving.delete(id);
    }
    this.store.archivingIds = this.store.archivingIds.filter(id => !targetSet.has(id));
    this.pinnedCommittedEpoch += 1;
    this.restoreBulkTargets(bulk, bulk.targets);
    bulk.reopen();
    return true;
  }

  private undoPendingArchive(itemId: string): boolean {
    const entry = this.pendingArchives.get(itemId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    entry.prompt.close();
    this.archiveUndo.withdraw(archiveUndoKey(itemId));
    this.pendingArchives.delete(itemId);
    this.archiving.delete(itemId);
    this.store.archivingIds = this.store.archivingIds.filter(id => id !== itemId);
    this.pinnedCommittedEpoch += 1;
    if (this.canRestoreToShownList(entry.previousItem) && entry.index >= 0 && !this.store.items.some(item => item.id === itemId)) {
      const next = [...this.store.items];
      next.splice(Math.min(entry.index, next.length), 0, entry.previousItem);
      this.store.items = next;
      if (this.lockedOrderIds !== null && !this.lockedOrderIds.includes(itemId)) {
        const nextOrder = [...this.lockedOrderIds];
        nextOrder.splice(Math.min(entry.index, nextOrder.length), 0, itemId);
        this.lockedOrderIds = nextOrder;
      }
      if (this.latestServerItems !== null && !this.latestServerItems.some(item => item.id === itemId)) {
        const nextLatest = [...this.latestServerItems];
        nextLatest.splice(Math.min(entry.index, nextLatest.length), 0, entry.previousItem);
        this.latestServerItems = nextLatest;
      }
    }
    if (entry.previousById) {
      this.store.byId[itemId] = entry.previousById;
    } else {
      delete this.store.byId[itemId];
    }
    if (entry.previousItem) {
      this.syncPinnedItem(entry.previousItem);
      this.syncSavedMessageForItem(entry.previousItem, true);
    }
    entry.reopen();
    return true;
  }

  private async commitArchive(
    itemId: string,
    groupKey: string | undefined,
    index: number,
    previousItem: InboxItem | undefined,
    previousById: InboxItemCacheEntry | undefined,
  ): Promise<void> {
    const { signal } = this.lifetime;
    try {
      const archived = await this.client.archive(itemId, signal, groupKey);
      if (signal.aborted) return;
      this.listMutationEpoch += 1;
      this.pinnedCommittedEpoch += 1;
      this.store.hasArchived = true;
      markInboxHasArchivedFlag(this.accountId);
      if (this.store.itemState === "active") {
        this.store.items = this.store.items.filter(item => item.id !== itemId);
        if (this.lockedOrderIds !== null) {
          this.lockedOrderIds = this.lockedOrderIds.filter(id => id !== itemId);
        }
        if (this.latestServerItems !== null) {
          this.latestServerItems = this.latestServerItems.filter(item => item.id !== itemId);
        }
      }
      this.store.byId[itemId] = { status: "ready", item: archived };
      if (this.store.selectedId === itemId) {
        this.store.selectedId = null;
        this.releaseOrderLock();
      }
      if (this.store.preview?.itemId === itemId) this.store.preview = null;
      this.pruneById();
    } catch (error) {
      if (signal.aborted) return;
      let restoreItem: InboxItem | undefined = previousItem;
      let restoreById: InboxItemCacheEntry | undefined = previousById;
      if (error instanceof DokodRequestError && error.uncertain) {
        try {
          const latest = await this.client.get(itemId, signal);
          if (signal.aborted) return;
          if (latest.state === "archived") {
            this.listMutationEpoch += 1;
            this.pinnedCommittedEpoch += 1;
            this.store.hasArchived = true;
            markInboxHasArchivedFlag(this.accountId);
            this.store.byId[itemId] = { status: "ready", item: latest };
            return;
          }
          restoreItem = latest;
          restoreById = { status: "ready", item: latest };
        } catch (readError) {
          if (signal.aborted) return;
          if (readError instanceof DokodServerError && readError.reason === "NOT_FOUND") {
            this.listMutationEpoch += 1;
            this.pinnedCommittedEpoch += 1;
            this.store.byId[itemId] = { status: "not-found" };
            return;
          }
        }
      }
      // Clear archiving marker BEFORE restoring pinnedItems so syncPinnedItem is not blocked.
      this.archiving.delete(itemId);
      this.store.archivingIds = this.store.archivingIds.filter(id => id !== itemId);
      this.pinnedCommittedEpoch += 1;
      if (this.canRestoreToShownList(restoreItem) && index >= 0 && !this.store.items.some(item => item.id === itemId)) {
        const next = [...this.store.items];
        next.splice(Math.min(index, next.length), 0, restoreItem);
        this.store.items = next;
        if (this.lockedOrderIds !== null && !this.lockedOrderIds.includes(itemId)) {
          const nextOrder = [...this.lockedOrderIds];
          nextOrder.splice(Math.min(index, nextOrder.length), 0, itemId);
          this.lockedOrderIds = nextOrder;
        }
        if (this.latestServerItems !== null && !this.latestServerItems.some(item => item.id === itemId)) {
          const nextLatest = [...this.latestServerItems];
          nextLatest.splice(Math.min(index, nextLatest.length), 0, restoreItem);
          this.latestServerItems = nextLatest;
        }
      }
      if (restoreById) {
        this.store.byId[itemId] = restoreById;
      } else {
        delete this.store.byId[itemId];
      }
      if (restoreItem) {
        this.syncPinnedItem(restoreItem);
        this.syncSavedMessageForItem(restoreItem, true);
      }
      const message = formatError(error, t("assistant.inbox.errors.archiveFailed"));
      toast.error(message);
      if (error instanceof DokodServerError && error.reason === "ABORTED") {
        this.recheckSavedMessages();
        void this.reloadFromRealtime();
      }
    } finally {
      this.archiving.delete(itemId);
      if (!signal.aborted) this.store.archivingIds = this.store.archivingIds.filter(id => id !== itemId);
    }
  }

  /** `prompt` is the caller's own notice to undo from; without one a toast shows. */
  async archive(itemId: string, groupKey?: string, prompt?: ArchiveUndoPrompt): Promise<void> {
    const { signal } = this.lifetime;
    if (signal.aborted || !itemId || this.archiving.has(itemId)) {
      prompt?.close();
      if (!this.pendingArchives.has(itemId)) this.archiveUndo.withdraw(archiveUndoKey(itemId));
      return;
    }
    const index = this.store.items.findIndex(item => item.id === itemId);
    const previousItem = index >= 0 ? this.store.items[index]! : this.store.byId[itemId]?.item;
    const previousById = this.store.byId[itemId];
    const navBefore = navigableInboxItems(this.store.items, itemId);
    const navIndex = navBefore.findIndex(item => item.id === itemId);
    const nextItem = navIndex >= 0 ? navBefore[navIndex + 1] ?? navBefore[navIndex - 1] : undefined;

    this.archiving.add(itemId);
    this.store.archivingIds = [...this.store.archivingIds, itemId];
    this.clearSavedMessagesByItemIds(new Set([itemId]));
    this.store.error = "";
    this.lastErrorAction = null;
    if (index >= 0) {
      this.store.items = this.store.items.filter(item => item.id !== itemId);
    }
    if (this.store.pinnedItems.some(item => item.id === itemId)) {
      this.store.pinnedItems = this.store.pinnedItems.filter(item => item.id !== itemId);
    }
    if (this.lockedOrderIds !== null) {
      this.lockedOrderIds = this.lockedOrderIds.filter(id => id !== itemId);
    }
    if (this.latestServerItems !== null) {
      this.latestServerItems = this.latestServerItems.filter(item => item.id !== itemId);
    }
    if (this.activeSnapshot !== null) {
      this.activeSnapshot.items = this.activeSnapshot.items.filter(item => item.id !== itemId);
    }
    if (previousItem) {
      this.store.byId[itemId] = { status: "ready", item: { ...previousItem, state: "archived" } };
    }
    const reopen = this.leaveArchived(new Set([itemId]), nextItem?.id ?? null);

    const pending = {
      timer: undefined as ReturnType<typeof setTimeout> | undefined,
      groupKey,
      index,
      previousItem,
      previousById,
      reopen,
      prompt: prompt ?? toastPrompt(
        toast(t("assistant.inbox.archiveTooltip"), {
          duration: ARCHIVE_UNDO_MS,
          action: {
            label: t("common.actions.undo"),
            onClick: () => this.undoPendingArchive(itemId),
          },
        }),
      ),
    };
    this.pendingArchives.set(itemId, pending);
    this.archiveUndo.offer(archiveUndoKey(itemId), () => this.undoPendingArchive(itemId));
    this.commitAfterPrompt(pending, () => {
      if (this.pendingArchives.get(itemId) !== pending) return;
      this.pendingArchives.delete(itemId);
      this.archiveUndo.withdraw(archiveUndoKey(itemId));
      void this.commitArchive(itemId, groupKey, index, previousItem, previousById);
    });
  }

  async archiveMany(items: readonly (Pick<InboxItem, "id" | "group"> & { readonly pinned?: boolean })[]): Promise<void> {
    const { signal } = this.lifetime;
    if (signal.aborted || this.store.bulkArchiving) return;
    if (this.pendingBulkArchive) {
      const prevBulk = this.pendingBulkArchive;
      this.pendingBulkArchive = null;
      clearTimeout(prevBulk.timer);
      this.archiveUndo.withdraw("inbox-batch");
      prevBulk.prompt.close();
      await this.commitBulkArchive(prevBulk);
      if (signal.aborted || this.store.itemState !== "active") return;
    }
    const groupKeys = new Map<string, string | undefined>();
    for (const item of items) {
      const id = item.id.trim();
      if (!id || groupKeys.has(id) || this.archiving.has(id)) continue;
      // Bulk archive skips pinned items to stay consistent with backend ArchiveBatch.
      const known = this.store.items.find(existing => existing.id === id) ?? this.store.byId[id]?.item;
      if (item.pinned === true || known?.pinned === true) continue;
      groupKeys.set(id, item.group?.groupKey);
    }
    const targets = [...groupKeys.keys()];
    if (targets.length === 0) return;

    const targetSet = new Set(targets);
    const indexById = new Map<string, number>();
    const previousItemById = new Map<string, InboxItem | undefined>();
    const previousCacheById = new Map<string, InboxItemCacheEntry | undefined>();

    this.store.items.forEach((item, idx) => {
      if (targetSet.has(item.id)) {
        indexById.set(item.id, idx);
        previousItemById.set(item.id, item);
      }
    });
    for (const id of targets) {
      previousCacheById.set(id, this.store.byId[id]);
      if (!previousItemById.has(id)) {
        previousItemById.set(id, this.store.byId[id]?.item);
      }
    }

    for (const id of targets) {
      this.archiving.add(id);
    }
    this.store.archivingIds = [...this.store.archivingIds, ...targets];
    this.clearSavedMessagesByItemIds(targetSet);
    this.store.error = "";
    this.lastErrorAction = null;
    this.store.items = this.store.items.filter(item => !targetSet.has(item.id));
    if (this.store.pinnedItems.some(item => targetSet.has(item.id))) {
      this.store.pinnedItems = this.store.pinnedItems.filter(item => !targetSet.has(item.id));
    }
    if (this.lockedOrderIds !== null) {
      this.lockedOrderIds = this.lockedOrderIds.filter(id => !targetSet.has(id));
    }
    if (this.latestServerItems !== null) {
      this.latestServerItems = this.latestServerItems.filter(item => !targetSet.has(item.id));
    }
    if (this.activeSnapshot !== null) {
      this.activeSnapshot.items = this.activeSnapshot.items.filter(item => !targetSet.has(item.id));
    }
    for (const id of targets) {
      const prev = previousItemById.get(id);
      if (prev) {
        this.store.byId[id] = { status: "ready", item: { ...prev, state: "archived" } };
      }
    }
    const reopen = this.leaveArchived(targetSet, null);

    const batchId = ++this.bulkArchiveSeq;
    const pending = {
      id: batchId,
      timer: undefined as ReturnType<typeof setTimeout> | undefined,
      targets,
      groupKeys,
      indexById,
      previousItemById,
      previousCacheById,
      reopen,
      prompt: toastPrompt(
        toast(t("assistant.inbox.archivedManyToast", { count: targets.length }), {
          duration: ARCHIVE_UNDO_MS,
          action: {
            label: t("common.actions.undo"),
            onClick: () => this.undoPendingBulkArchive(batchId),
          },
        }),
      ),
    };
    this.pendingBulkArchive = pending;
    this.archiveUndo.offer("inbox-batch", () => this.undoPendingBulkArchive(batchId));
    this.commitAfterPrompt(pending, () => {
      if (this.pendingBulkArchive !== pending) return;
      this.pendingBulkArchive = null;
      this.archiveUndo.withdraw("inbox-batch");
      void this.commitBulkArchive(pending);
    });
  }

  private restoreBulkTargets(
    bulk: NonNullable<InboxService["pendingBulkArchive"]>,
    targets: readonly string[],
  ): void {
    const restorable = targets
      .map(id => ({
        id,
        index: bulk.indexById.get(id) ?? -1,
        item: bulk.previousItemById.get(id),
        byId: bulk.previousCacheById.get(id),
      }))
      .sort((a, b) => a.index - b.index);
    const existingIds = new Set(this.store.items.map(item => item.id));
    const next = [...this.store.items];
    for (const entry of restorable) {
      if (this.canRestoreToShownList(entry.item) && entry.index >= 0 && !existingIds.has(entry.id)) {
        next.splice(Math.min(entry.index, next.length), 0, entry.item);
        existingIds.add(entry.id);
      }
      if (entry.byId) {
        this.store.byId[entry.id] = entry.byId;
      } else {
        delete this.store.byId[entry.id];
      }
      if (entry.item) {
        this.syncPinnedItem(entry.item);
        this.syncSavedMessageForItem(entry.item, true);
      }
    }
    this.store.items = next;
  }

  private async rereadActiveArchiveTargets(
    ids: readonly string[],
    groups: ReadonlyMap<string, string | undefined>,
    lifetime: AbortSignal,
  ): Promise<string[]> {
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(dokodRequestTimeoutMs)]);
    const page = await this.client.list({ state: "active", pageSize: 100 }, signal);
    const itemIds = new Set(page.items.map(item => item.id));
    const groupKeys = new Set(page.items.map(item => item.group?.groupKey).filter(Boolean));
    return ids.filter(id => itemIds.has(id) || groupKeys.has(groups.get(id) ?? ""));
  }

  private async commitBulkArchive(bulk: NonNullable<InboxService["pendingBulkArchive"]>): Promise<void> {
    const { signal } = this.lifetime;
    if (signal.aborted) return;
    const { targets, groupKeys } = bulk;
    const targetSet = new Set(targets);
    const failed: string[] = [];
    let firstError: unknown;
    this.store.bulkArchiving = true;
    this.pendingReloadAfterBulk = false;

    try {
      for (let offset = 0; offset < targets.length; offset += maxInboxBatchTargets) {
        const ids = targets.slice(offset, offset + maxInboxBatchTargets);
        let stillActive: string[] = [];
        try {
          await this.client.archiveBatch(archiveBatchInput(ids, groupKeys), signal);
        } catch (error) {
          if (signal.aborted) return;
          stillActive = ids;
          if (error instanceof DokodRequestError && error.uncertain) {
            try {
              stillActive = await this.rereadActiveArchiveTargets(ids, groupKeys, signal);
            } catch {}
          }
          if (stillActive.length > 0) {
            failed.push(...stillActive);
            firstError ??= error;
          }
        }
        if (signal.aborted) return;
        const failedIds = new Set(stillActive);
        for (const id of ids) {
          if (!failedIds.has(id)) delete this.store.byId[id];
        }
      }

      this.listMutationEpoch += 1;
      this.pinnedCommittedEpoch += 1;
      if (targets.length > 0 && failed.length < targets.length) {
        this.store.hasArchived = true;
        markInboxHasArchivedFlag(this.accountId);
      }
      if (failed.length > 0) {
        // Clear archiving markers for failed targets BEFORE restoring pinnedItems so syncPinnedItem is not blocked.
        const failedSet = new Set(failed);
        for (const id of failed) this.archiving.delete(id);
        this.store.archivingIds = this.store.archivingIds.filter(id => !failedSet.has(id));
        this.restoreBulkTargets(bulk, failed);
        toast.error(formatError(firstError, t("assistant.inbox.errors.archiveAllFailed")));
      }
    } finally {
      for (const id of targets) this.archiving.delete(id);
      if (!signal.aborted) {
        this.store.archivingIds = this.store.archivingIds.filter(id => !targetSet.has(id));
        this.store.bulkArchiving = false;
        const aborted = firstError instanceof DokodServerError && firstError.reason === "ABORTED";
        if (aborted) this.recheckSavedMessages();
        const shouldReload = this.pendingReloadAfterBulk || failed.length < targets.length || aborted;
        this.pendingReloadAfterBulk = false;
        if (shouldReload) void this.reloadFromRealtime();
      }
    }
  }

  private patchUnread(previous: InboxItem, unread: boolean): void {
    const patch = (item: InboxItem): InboxItem =>
      item.id === previous.id && item.state === previous.state &&
      itemActivitySignature(item) === itemActivitySignature(previous) ? { ...item, unread } : item;
    this.store.items = this.store.items.map(patch);
    this.store.pinnedItems = this.store.pinnedItems.map(patch);
    if (this.latestServerItems) this.latestServerItems = this.latestServerItems.map(patch);
    if (this.activeSnapshot) this.activeSnapshot.items = this.activeSnapshot.items.map(patch);
    if (this.archivedSnapshot) this.archivedSnapshot.items = this.archivedSnapshot.items.map(patch);
    const cached = this.store.byId[previous.id];
    if (cached?.item) {
      const item = patch(cached.item);
      if (item !== cached.item && cached.status !== "loading") this.store.byId[previous.id] = { ...cached, item };
    }
  }

  async markRead(itemId: string): Promise<void> {
    const { signal } = this.lifetime;
    const blocked = () => signal.aborted || this.markingRead.has(itemId) || this.archiving.has(itemId);
    if (blocked()) return;
    const loading = this.pendingGets.get(itemId);
    if (loading) await loading;
    if (blocked()) return;
    const item = this.store.items.find(candidate => candidate.id === itemId) ?? this.store.byId[itemId]?.item;
    if (!item?.unread) return;

    const key = item.group?.groupKey;
    this.markingRead.add(itemId);
    this.patchUnread(item, false);
    try {
      await this.client.markRead({ itemIds: [itemId], groupKeys: key ? [key] : undefined }, signal);
      if (signal.aborted) return;
      this.listMutationEpoch += 1;
      if (this.store.itemState === "active" && this.store.phase === "ready") {
        this.cacheActivePage(this.latestServerItems ?? this.store.items, this.store.connectors, this.store.nextCursor);
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DokodRequestError && error.uncertain) {
        try {
          const latest = await this.client.get(itemId, signal);
          if (signal.aborted) return;
          this.listMutationEpoch += 1;
          if (!this.archiving.has(itemId)) this.patchItemInPlace(latest);
          if (!latest.unread) return;
        } catch (readError) {
          if (signal.aborted) return;
          if (readError instanceof DokodServerError && readError.reason === "NOT_FOUND") {
            void this.reloadFromRealtime();
            return;
          }
          this.patchUnread(item, true);
        }
      } else {
        this.patchUnread(item, true);
      }
      toast.error(formatError(error, t("assistant.inbox.errors.markReadFailed")));
    } finally {
      this.markingRead.delete(itemId);
    }
  }

  /** Opens an Inbox item, a pull request in its viewer and anything else in the detail drawer; null closes the latter. */
  select(itemId: string | null): void {
    if (itemId) {
      // The list keeps its order while one of its items is open.
      if (this.lockedOrderIds === null && this.store.items.some(item => item.id === itemId)) {
        this.lockedOrderIds = this.store.items.map(item => item.id);
      }
      const known = this.store.byId[itemId]?.item ?? this.store.items.find(item => item.id === itemId);
      const pullRequest = known?.facts.pullRequest;
      if (pullRequest) {
        this.store.selectedId = null;
        this.store.preview = null;
        this.pullRequestViewer.open(pullRequest.repository, pullRequest.number, "summary", { sourceInboxItemId: itemId });
        return;
      }
      this.store.selectedId = itemId;
      if (this.store.preview && this.store.preview.itemId !== itemId) {
        this.store.preview = null;
      }
      this.ensureItem(itemId);
      void this.markRead(itemId);
      this.prefetchItemImageAssets(itemId, "idle");
      void this.loadGroupMembers(itemId);
      return;
    }
    this.store.selectedId = null;
    this.store.preview = null;
    this.releaseOrderLock();
  }

  onPullRequestObserved(observer: PullRequestObserver): () => void {
    this.pullRequestObservers.add(observer);
    return () => {
      this.pullRequestObservers.delete(observer);
    };
  }

  onPullRequestsRemovedFromList(observer: (refKeys: ReadonlySet<string>) => void): () => void {
    this.pullRequestsRemovedObservers.add(observer);
    return () => {
      this.pullRequestsRemovedObservers.delete(observer);
    };
  }

  applyPullRequestItem(item: InboxItem): void {
    const current = this.store.byId[item.id]?.item;
    if (current?.facts.pullRequest?.merged && !item.facts.pullRequest?.merged) {
      return;
    }
    const terminalMerge = Boolean(item.facts.pullRequest?.merged && !current?.facts.pullRequest?.merged);
    if (!current || terminalMerge || Date.parse(current.updatedAt) <= Date.parse(item.updatedAt)) {
      if (!current || terminalMerge || current.updatedAt !== item.updatedAt || current.state !== item.state) {
        this.listMutationEpoch += 1;
      }
      this.patchItemInPlace(item, "replace", undefined, false);
      if (this.knownSignatures.has(item.id)) this.knownSignatures.set(item.id, itemActivitySignature(item));
      if (this.store.itemState === "active" && this.store.phase === "ready") {
        this.cacheActivePage(this.latestServerItems ?? this.store.items, this.store.connectors, this.store.nextCursor);
      } else if (this.activeSnapshot !== null) {
        this.cacheActivePage(this.activeSnapshot.items, this.store.connectors, this.activeSnapshot.nextCursor);
      }
    }
  }

  /** Ensures one Inbox item is cached for mention chips and detail views. Pure dokod read; never wakes a sandbox. */
  ensureItem(itemId: string): void {
    const trimmed = itemId.trim();
    if (!trimmed || this.lifetime.signal.aborted) return;
    const existing = this.store.byId[trimmed];
    if (existing?.item || existing?.status === "not-found" || this.pendingGets.has(trimmed)) return;
    const active = this.store.items.find(item => item.id === trimmed);
    if (active) {
      this.store.byId[trimmed] = { status: "ready", item: active };
      return;
    }
    this.store.byId[trimmed] = { status: "loading" };
    const loading = this.store.byId[trimmed];
    let run!: Promise<void>;
    run = (async () => {
      try {
        const detail = await this.client.get(trimmed, this.lifetime.signal);
        if (this.lifetime.signal.aborted || this.store.byId[trimmed] !== loading) return;
        this.store.byId[trimmed] = { status: "ready", item: detail };
        this.pruneById();
      } catch (error) {
        if (this.lifetime.signal.aborted || this.store.byId[trimmed] !== loading) return;
        if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
          this.store.byId[trimmed] = { status: "not-found" };
        } else {
          this.store.byId[trimmed] = { status: "error" };
        }
      } finally {
        this.pendingGets.delete(trimmed);
      }
    })();
    this.pendingGets.set(trimmed, run);
  }

  private readonly groupIntent = new IntentRead<InboxItem>();

  preloadItem(itemId: string): void {
    if (this.lifetime.signal.aborted || isSaveDataEnabled()) return;
    this.prefetchItemImageAssets(itemId, "intent");
    const item = this.store.byId[itemId]?.item;
    if (item?.group && !item.facts.pullRequest && !this.groupReads.has(itemId)) {
      this.groupIntent.warm(groupIntentKey(item), signal => this.client.get(itemId, signal));
    }
  }

  private async loadGroupMembers(itemId: string): Promise<void> {
    const { signal } = this.lifetime;
    const entry = this.store.byId[itemId];
    if (!entry?.item?.group || entry.item.facts.pullRequest || entry.status === "loading" || signal.aborted) return;
    const sequence = ++this.groupReadSequence;
    const read = { sequence, pinChanged: false };
    this.groupReads.set(itemId, read);
    this.store.byId[itemId] = { status: "loading", item: entry.item };
    const current = () => {
      const cached = this.store.byId[itemId];
      if (!signal.aborted && this.groupReads.get(itemId)?.sequence === sequence && cached?.status === "loading") {
        return cached.item;
      }
    };
    try {
      const result = this.groupIntent.read(groupIntentKey(entry.item), signal, () => this.client.get(itemId, signal));
      const detail = result instanceof Promise ? await result : result;
      const latest = current();
      if (!latest) return;
      if (Date.parse(detail.updatedAt) < Date.parse(latest.updatedAt)) {
        this.store.byId[itemId] = { status: "ready", item: latest };
        return;
      }
      const newer = Date.parse(detail.updatedAt) > Date.parse(latest.updatedAt);
      const pinned = this.optimisticPinState.get(itemId)?.pinned ??
        (newer && !read.pinChanged ? detail.pinned : latest.pinned);
      this.store.byId[itemId] = {
        status: "ready",
        item: { ...detail, pinned, updatedAt: newer ? detail.updatedAt : latest.updatedAt },
      };
    } catch (error) {
      const latest = current();
      if (!latest) return;
      this.store.byId[itemId] = error instanceof DokodServerError && error.reason === "NOT_FOUND"
        ? { status: "not-found" }
        : { status: "error", item: latest };
    } finally {
      if (this.groupReads.get(itemId)?.sequence === sequence) this.groupReads.delete(itemId);
    }
  }

  private seedItems(items: readonly InboxItem[]): void {
    for (const item of items) {
      const group = item.group;
      const cached = this.store.byId[item.id]?.item;
      const seeded = group && cached?.group?.groupKey === group.groupKey &&
          itemActivitySignature(cached) === itemActivitySignature(item)
        ? { ...item, group: { ...group, members: group.members ?? cached.group.members } }
        : item;
      this.store.byId[item.id] = { status: "ready", item: seeded };
      this.reportPullRequestItem(seeded);
      this.syncSavedMessageForItem(seeded);
      if (item.id === this.store.selectedId) void this.loadGroupMembers(item.id);
    }
    this.pruneById();
  }

  /** Bounds `store.byId` by evicting archived and non-active entries beyond MAX_BY_ID_ENTRIES. */
  private pruneById(): void {
    const keys = Object.keys(this.store.byId);
    if (keys.length <= MAX_BY_ID_ENTRIES) return;
    const pinned = new Set<string>();
    for (const item of this.store.items) pinned.add(item.id);
    if (this.store.selectedId) pinned.add(this.store.selectedId);
    if (this.store.preview?.itemId) pinned.add(this.store.preview.itemId);
    for (const id of this.pendingArchives.keys()) pinned.add(id);
    for (const id of this.archiving) pinned.add(id);

    let excess = keys.length - MAX_BY_ID_ENTRIES;
    // Pass 1: evict archived / not-found entries first.
    for (const id of keys) {
      if (excess <= 0) return;
      if (pinned.has(id)) continue;
      const entry = this.store.byId[id];
      if (entry?.status === "not-found" || entry?.item?.state === "archived") {
        delete this.store.byId[id];
        excess -= 1;
      }
    }
    // Pass 2: evict oldest non-pinned entries if still over cap.
    for (const id of keys) {
      if (excess <= 0) return;
      if (pinned.has(id) || !(id in this.store.byId)) continue;
      delete this.store.byId[id];
      excess -= 1;
    }
  }

  private applyListedItems(listedItems: InboxItem[], actionableNewIds: readonly string[]): void {
    if (this.lockedOrderIds === null) {
      this.latestServerItems = null;
      this.deferredArrivalIds.clear();
      this.store.items = listedItems;
      return;
    }

    this.latestServerItems = listedItems;
    const listedById = new Map(listedItems.map(item => [item.id, item]));
    const currentById = new Map(this.store.items.map(item => [item.id, item]));
    const lockedSet = new Set(this.lockedOrderIds);
    const stabilized: InboxItem[] = [];
    for (const id of this.lockedOrderIds) {
      if (this.archiving.has(id)) continue;
      const item = listedById.get(id) ?? currentById.get(id);
      if (item) stabilized.push(item);
    }
    for (const id of actionableNewIds) {
      if (!lockedSet.has(id)) {
        this.deferredArrivalIds.add(id);
      }
    }
    this.store.items = stabilized;
  }

  releaseOrderLock(): void {
    this.lockedOrderIds = null;
    if (this.latestServerItems === null) {
      this.deferredArrivalIds.clear();
      return;
    }
    const nextItems = this.latestServerItems.filter(item => !this.archiving.has(item.id));
    const nextIds = new Set(nextItems.map(item => item.id));
    const deferred = [...this.deferredArrivalIds].filter(id => nextIds.has(id));
    this.latestServerItems = null;
    this.deferredArrivalIds.clear();
    this.store.items = nextItems;
    if (deferred.length > 0) {
      this.arrivalSeq += 1;
      this.store.lastArrival = {
        seq: this.arrivalSeq,
        newIds: deferred,
        updatedIds: [],
      };
    }
  }

  private reconcileArrivals(activeItems: readonly InboxItem[]): string[] {
    if (!this.hydratedBaseline) {
      this.hydratedBaseline = true;
      for (const item of activeItems) {
        this.knownSignatures.set(item.id, itemActivitySignature(item));
      }
      return [];
    }

    const activeActionableSet = new Set<string>();
    const newIds: string[] = [];
    const updatedIds: string[] = [];

    for (const item of activeItems) {
      const nextSig = itemActivitySignature(item);
      const prevSig = this.knownSignatures.get(item.id);
      this.knownSignatures.set(item.id, nextSig);
      if (!isActionableSignalItem(item) || !item.unread) continue;

      activeActionableSet.add(item.id);
      if (prevSig === undefined) {
        newIds.push(item.id);
      } else if (prevSig !== nextSig) {
        updatedIds.push(item.id);
      }
    }

    if (newIds.length === 0 && updatedIds.length === 0) return [];

    if (newIds.length > 0) {
      const enteringSet = new Set([...this.store.enteringIds.filter(id => activeActionableSet.has(id)), ...newIds]);
      this.store.enteringIds = [...enteringSet];
      this.scheduleTransient(() => {
        const remove = new Set(newIds);
        this.store.enteringIds = this.store.enteringIds.filter(id => !remove.has(id));
      }, 1_800);
    }

    if (updatedIds.length > 0) {
      const pulsingSet = new Set([...this.store.pulsingIds.filter(id => activeActionableSet.has(id)), ...updatedIds]);
      this.store.pulsingIds = [...pulsingSet];
      this.scheduleTransient(() => {
        const remove = new Set(updatedIds);
        this.store.pulsingIds = this.store.pulsingIds.filter(id => !remove.has(id));
      }, 1_000);
    }

    this.arrivalSeq += 1;
    this.store.lastArrival = {
      seq: this.arrivalSeq,
      newIds,
      updatedIds,
    };
    return newIds;
  }

  private scheduleTransient(callback: () => void, delayMs: number): void {
    const timer = setTimeout(() => {
      this.transientTimers.delete(timer);
      if (!this.lifetime.signal.aborted) callback();
    }, delayMs);
    this.transientTimers.add(timer);
  }

  closePreview(): void {
    this.previewAutoRetried.clear();
    this.store.preview = null;
  }

  watchChatImages(itemId: string, messages: readonly InboxChatContextMessage[]): (() => void) | undefined {
    const assetIds = new Set<string>();
    for (const message of messages) {
      for (const part of message.parts ?? []) {
        if (part.imageAssetId) assetIds.add(part.imageAssetId);
      }
    }
    if (assetIds.size === 0 || this.lifetime.signal.aborted) return;

    this.store.chatImages = { itemId, previews: {} };
    const { previews } = this.store.chatImages;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    for (const assetId of assetIds) {
      const cached = this.peekCachedAssetContent(`${itemId}:${assetId}:inline`);
      if (cached) {
        previews[assetId] = cached.url;
        continue;
      }
      void this.resolveCachedAssetContent(itemId, assetId, "inline", false, signal)
        .then(content => content.url || null, () => null)
        .then(url => {
          if (!signal.aborted) previews[assetId] = url;
        });
    }
    return () => controller.abort();
  }

  private peekCachedAssetContent(cacheKey: string): CachedInboxAssetContent | null {
    const cached = this.assetUrlCache.get(cacheKey);
    if (!cached) return null;
    if (Date.now() >= cached.expiresAt) {
      this.assetUrlCache.delete(cacheKey);
      return null;
    }
    this.assetUrlCache.delete(cacheKey);
    this.assetUrlCache.set(cacheKey, cached);
    return cached;
  }

  private resolveCachedAssetContent(
    itemId: string,
    assetId: string,
    mode: "inline" | "download",
    forceRefresh = false,
    signal = this.lifetime.signal,
  ): Promise<CachedInboxAssetContent> {
    const cacheKey = `${itemId}:${assetId}:${mode}`;
    if (forceRefresh) {
      this.assetUrlCache.delete(cacheKey);
    } else {
      const cached = this.peekCachedAssetContent(cacheKey);
      if (cached) return Promise.resolve(cached);
      const inflight = this.inflightAssetUrls.get(cacheKey);
      if (inflight && !inflight.signal.aborted) return inflight.work;
    }
    const work = this.client
      .assetContentURL(itemId, assetId, mode, signal)
      .then((content) => {
        const previewUrl =
          content.preview?.url && content.preview.url !== content.url
            ? content.preview.url
            : undefined;
        const resolved: CachedInboxAssetContent = {
          url: content.url,
          previewUrl,
          expiresAt: computeAssetCacheExpiresAt(
            content.expiresAt,
            previewUrl ? content.preview?.expiresAt : undefined,
          ),
          width: content.width,
          height: content.height,
          durationMs: content.durationMs,
        };
        if (!signal.aborted && resolved.url && resolved.expiresAt > Date.now()) {
          this.assetUrlCache.delete(cacheKey);
          this.assetUrlCache.set(cacheKey, resolved);
          while (this.assetUrlCache.size > MAX_CACHED_ASSET_URLS) {
            const oldest = this.assetUrlCache.keys().next().value;
            if (!oldest) break;
            this.assetUrlCache.delete(oldest);
          }
        }
        return resolved;
      });
    this.inflightAssetUrls.set(cacheKey, { work, signal });
    void work
      .finally(() => {
        if (this.inflightAssetUrls.get(cacheKey)?.work === work) {
          this.inflightAssetUrls.delete(cacheKey);
        }
      })
      .catch(() => {});
    return work;
  }

  prefetchResourceAsset(
    itemId: string,
    asset: InboxAsset,
    priority: "high" | "idle" | "intent" = "intent",
  ): void {
    if (this.lifetime.signal.aborted || asset.type !== "resource") return;
    if (priority !== "high" && isSaveDataEnabled()) return;
    if (priority === "idle" && shouldSkipBackgroundPreload()) return;
    const mimeType = asset.mimeType ?? "";
    const name = asset.name || asset.label || "";
    if (!isPreviewImageResource(name, mimeType)) return;
    const assetKey = `${itemId}:${asset.id}`;
    void this.resolveCachedAssetContent(itemId, asset.id, "inline")
      .then((content) => {
        if (this.lifetime.signal.aborted || !content.url) return;
        const targetUrl =
          !this.failedAssetPreviews.has(assetKey) && content.previewUrl
            ? content.previewUrl
            : content.url;
        void preloadChatImageUrl(targetUrl, {
          signal: this.lifetime.signal,
          priority,
        });
      })
      .catch(() => {});
  }

  prefetchItemImageAssets(
    itemId: string,
    priority: "idle" | "intent" = "idle",
  ): void {
    if (this.lifetime.signal.aborted) return;
    if (isSaveDataEnabled()) return;
    if (priority === "idle" && shouldSkipBackgroundPreload()) return;
    const item =
      this.store.byId[itemId]?.item ??
      this.store.items.find((entry) => entry.id === itemId);
    const assets =
      item?.facts.ownerNote?.assets ??
      item?.facts.guestNote?.assets ??
      item?.facts.agentPost?.assets;
    if (!assets?.length) return;
    let count = 0;
    for (const asset of assets) {
      if (count >= MAX_ITEM_PREFETCH_IMAGES) break;
      if (asset.type !== "resource") continue;
      const mimeType = asset.mimeType ?? "";
      const name = asset.name || asset.label || "";
      if (!isPreviewImageResource(name, mimeType)) continue;
      count += 1;
      this.prefetchResourceAsset(itemId, asset, priority);
    }
  }

  isImageAsset(name: string, mimeType: string): boolean {
    return isImageLikeAsset(name, mimeType);
  }

  createAssetPreviewResolver(itemId: string, asset: InboxAsset): DriveViewerAttachmentResolver {
    const attachmentKey = `inbox:${itemId}:${asset.id}`;
    const cacheKey = `${itemId}:${asset.id}:inline`;
    const fallbackName = asset.name || asset.label || t("assistant.inbox.previewFallbackName");
    const fallbackMime = asset.mimeType ?? "";
    const resourceId = asset.resourceId ?? "";
    const toContent = (content: CachedInboxAssetContent) => ({
      url: content.url,
      previewUrl: content.previewUrl,
      fileName: fallbackName,
      mimeType: fallbackMime,
      resourceId: resourceId || undefined,
    });
    return {
      store: {
        items: {
          [attachmentKey]: {
            name: fallbackName,
            mimeType: fallbackMime,
            sizeBytes: asset.sizeBytes,
            resourceId: resourceId || undefined,
          },
        },
      },
      peekContent: () => {
        const cached = this.peekCachedAssetContent(cacheKey);
        return cached ? toContent(cached) : null;
      },
      resolveDownload: async (_id, signal) => {
        const { url } = await this.client.assetContentURL(itemId, asset.id, "download", signal);
        return { url, fileName: fallbackName };
      },
      resolveContent: async (_id, signal, options) => {
        const work = this.resolveCachedAssetContent(
          itemId,
          asset.id,
          "inline",
          Boolean(options?.forceRefresh),
        );
        const resolved = await new Promise<CachedInboxAssetContent>((resolve, reject) => {
          if (signal.aborted) {
            reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
            return;
          }
          const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
          signal.addEventListener("abort", onAbort, { once: true });
          work.then(
            (val) => {
              signal.removeEventListener("abort", onAbort);
              resolve(val);
            },
            (err) => {
              signal.removeEventListener("abort", onAbort);
              reject(err);
            },
          );
        });
        return toContent(resolved);
      },
    };
  }

  async openResourceAsset(
    itemId: string,
    asset: InboxAsset,
    mode: "inline" | "download",
    options?: { autoRetry?: boolean },
  ): Promise<void> {
    const { signal } = this.lifetime;
    const key = `${itemId}:${asset.id}:${mode}`;
    if (signal.aborted || this.store.assetBusyKey === key || this.savingAssets.has(key)) return;
    void this.markRead(itemId);
    const mimeType = asset.mimeType ?? "";
    const name = asset.name || asset.label || t("assistant.inbox.previewFallbackName");
    if (mode === "inline" && isImageLikeAsset(name, mimeType) && !isPreviewImageResource(name, mimeType)) {
      this.previewAutoRetried.delete(`${itemId}:${asset.id}`);
      this.store.error = "";
      this.store.preview = {
        itemId,
        asset,
        url: "",
        loading: false,
        loadFailed: false,
        unsupported: true,
        error: "",
        mimeType,
        name,
      };
      return;
    }
    const assetKey = `${itemId}:${asset.id}`;
    if (mode === "inline" && !options?.autoRetry) {
      this.previewAutoRetried.delete(assetKey);
      if (isImageLikeAsset(name, mimeType)) {
        const cached = this.peekCachedAssetContent(key);
        if (cached) {
          const previewFailed = this.failedAssetPreviews.has(assetKey);
          this.store.error = "";
          this.store.preview = {
            itemId,
            asset,
            url: cached.url,
            previewUrl: cached.previewUrl,
            previewFailed,
            loading: false,
            loadFailed: false,
            unsupported: false,
            error: "",
            mimeType,
            name,
            width: cached.width,
            height: cached.height,
            durationMs: cached.durationMs,
          };
          return;
        }
      }
    }
    const existingPreview = this.store.preview;
    const refreshingOpenPreview =
      mode === "inline" &&
      existingPreview?.itemId === itemId &&
      existingPreview.asset.id === asset.id;
    if (refreshingOpenPreview && existingPreview) {
      this.store.preview = { ...existingPreview, loading: true, loadFailed: false, error: "" };
    }
    this.store.assetBusyKey = key;
    this.store.error = "";
    const previews = mode === "inline" && isImageLikeAsset(name, mimeType);
    if (!previews) this.savingAssets.add(key);
    try {
      const resolved = await this.resolveCachedAssetContent(itemId, asset.id, mode, Boolean(options?.autoRetry));
      if (signal.aborted) return;
      if (previews) {
        const previewFailed = this.failedAssetPreviews.has(assetKey);
        this.store.preview = {
          itemId,
          asset,
          url: resolved.url,
          previewUrl: resolved.previewUrl,
          previewFailed,
          loading: false,
          loadFailed: false,
          unsupported: false,
          error: "",
          mimeType,
          name,
          width: resolved.width,
          height: resolved.height,
          durationMs: resolved.durationMs,
        };
        return;
      }
      await downloadFileFromUrl(resolved.url, name);
    } catch (error) {
      if (!signal.aborted) {
        const message = formatError(error, t("assistant.inbox.errors.openAssetFailed"));
        const currentPreview = this.store.preview;
        if (
          mode === "inline" &&
          currentPreview?.itemId === itemId &&
          currentPreview.asset.id === asset.id
        ) {
          this.store.preview = {
            ...currentPreview,
            loading: false,
            loadFailed: true,
            error: message,
          };
        } else {
          this.lastErrorAction = "asset";
          this.store.error = message;
          toast.error(message);
        }
      }
    } finally {
      this.savingAssets.delete(key);
      if (!signal.aborted && this.store.assetBusyKey === key) this.store.assetBusyKey = "";
    }
  }

  dispose(): void {
    this.cancelPendingRealtimeReload();
    this.stopSavedMessageWatch();
    this.clearPendingPinnedProbe();
    this.pullRequestObservers.clear();
    this.pullRequestsRemovedObservers.clear();
    this.assetUrlCache.clear();
    this.inflightAssetUrls.clear();
    this.archiveUndo.clear();
    for (const [itemId, pending] of this.pendingArchives) {
      clearTimeout(pending.timer);
      pending.prompt.close();
      void this.client.archive(itemId, new AbortController().signal, pending.groupKey).catch(() => undefined);
    }
    this.pendingArchives.clear();
    if (this.pendingBulkArchive) {
      clearTimeout(this.pendingBulkArchive.timer);
      this.pendingBulkArchive.prompt.close();
      const { targets, groupKeys } = this.pendingBulkArchive;
      for (let offset = 0; offset < targets.length; offset += maxInboxBatchTargets) {
        const body = archiveBatchInput(targets.slice(offset, offset + maxInboxBatchTargets), groupKeys);
        void this.client.archiveBatch(body, new AbortController().signal).catch(() => undefined);
      }
      this.pendingBulkArchive = null;
    }
    for (const timer of this.transientTimers) {
      clearTimeout(timer);
    }
    this.transientTimers.clear();
    this.pinning.clear();
    this.groupIntent.clear();
    this.groupReads.clear();
    this.optimisticPinState.clear();
    this.previewAutoRetried.clear();
    this.activeSnapshot = null;
    this.archivedSnapshot = null;
    this.lifetime.abort();
  }
}
