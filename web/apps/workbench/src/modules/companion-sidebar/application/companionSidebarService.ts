import { proxy, snapshot } from "valtio/vanilla";
import type {
  CompanionSidebarCatalogEntry,
  CompanionSidebarCatalogItem,
  CompanionSidebarContent,
  CompanionSidebarScopeKey,
  CompanionSidebarSnapshot,
  ICompanionSidebar,
} from "../contract";

const MAX_HISTORY_DEPTH = 10;
const MAX_SUSPENDED_SCOPES = 6;

interface SuspendedScopeState {
  readonly open: boolean;
  readonly content: CompanionSidebarContent | null;
  readonly history: CompanionSidebarContent[];
}

/** Owns the account's single companion sidebar state, keyed by an opaque active scope key. */
export class CompanionSidebarService implements ICompanionSidebar {
  readonly _serviceBrand = undefined;
  readonly store = proxy<CompanionSidebarSnapshot>({
    scopeKey: null,
    open: false,
    openRevision: 0,
    content: null,
    canGoBack: false,
    catalog: [],
    panelElementId: "",
  });

  private readonly catalogs = new Map<
    string,
    {
      readonly items: CompanionSidebarCatalogEntry[];
      readonly openers: Map<string, () => void>;
      readonly locators: Map<string, () => void>;
    }
  >();
  private readonly suspendedScopes = new Map<string, SuspendedScopeState>();
  private history: CompanionSidebarContent[] = [];
  private readonly discardListeners = new Set<
    (content: CompanionSidebarContent, scopeKey?: CompanionSidebarScopeKey) => void
  >();
  private opener: HTMLElement | null = null;
  private pendingFocusRestore: HTMLElement | null = null;
  private readonly suspendedReasons = new Set<string>();
  private restoreScopeKey: CompanionSidebarScopeKey | null = null;
  private disposed = false;

  private resetSuspension(): void {
    this.suspendedReasons.clear();
    this.restoreScopeKey = null;
  }

  onContentDiscarded(
    listener: (content: CompanionSidebarContent, scopeKey?: CompanionSidebarScopeKey) => void,
  ): () => void {
    if (this.disposed) return () => {};
    this.discardListeners.add(listener);
    return () => {
      this.discardListeners.delete(listener);
    };
  }

  private emitDiscarded(
    content: CompanionSidebarContent | null | undefined,
    scopeKey?: CompanionSidebarScopeKey,
  ): void {
    if (!content) return;
    for (const listener of this.discardListeners) listener(content, scopeKey);
  }

  private isInsidePanel(element: HTMLElement | null): boolean {
    if (!element || !this.store.panelElementId || typeof document === "undefined") return false;
    const panel = document.getElementById(this.store.panelElementId);
    return Boolean(panel?.contains(element));
  }

  private resolveExternalOpener(explicit?: HTMLElement | null): HTMLElement | null {
    const candidate =
      explicit !== undefined
        ? explicit
        : typeof document !== "undefined" && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    if (!candidate || this.isInsidePanel(candidate)) return null;
    return candidate;
  }

  setScope(scopeKey: CompanionSidebarScopeKey | null): void {
    const normalized = scopeKey?.trim() || null;
    if (this.disposed || normalized === this.store.scopeKey) return;
    this.resetSuspension();
    const previousScope = this.store.scopeKey;
    if (previousScope && (this.store.open || this.store.content || this.history.length > 0)) {
      this.suspendedScopes.delete(previousScope);
      this.suspendedScopes.set(previousScope, {
        open: this.store.open,
        content: this.store.content,
        history: [...this.history],
      });
      while (this.suspendedScopes.size > MAX_SUSPENDED_SCOPES) {
        const oldestKey = this.suspendedScopes.keys().next().value;
        if (oldestKey === undefined) break;
        const evicted = this.suspendedScopes.get(oldestKey);
        this.suspendedScopes.delete(oldestKey);
        if (evicted) {
          this.emitDiscarded(evicted.content, oldestKey);
          for (const item of evicted.history) this.emitDiscarded(item, oldestKey);
        }
      }
    }
    this.opener = null;
    this.pendingFocusRestore = null;
    const restored = normalized ? this.suspendedScopes.get(normalized) : undefined;
    if (normalized && restored) {
      this.suspendedScopes.delete(normalized);
      this.history = [...restored.history];
      this.store.open = restored.open;
      this.store.content = restored.content;
      this.store.canGoBack = this.history.length > 0;
    } else {
      this.history = [];
      this.store.open = false;
      this.store.content = null;
      this.store.canGoBack = false;
    }
    this.store.scopeKey = normalized;
    this.store.catalog = normalized ? [...(this.catalogs.get(normalized)?.items ?? [])] : [];
  }

  dropScope(scopeKey: CompanionSidebarScopeKey): void {
    const normalized = scopeKey?.trim() || null;
    if (this.disposed || !normalized) return;
    if (this.restoreScopeKey === normalized) {
      this.resetSuspension();
    }
    this.catalogs.delete(normalized);
    const suspended = this.suspendedScopes.get(normalized);
    if (suspended) {
      this.suspendedScopes.delete(normalized);
      this.emitDiscarded(suspended.content, normalized);
      for (const item of suspended.history) this.emitDiscarded(item, normalized);
    }
    if (this.store.scopeKey === normalized) {
      this.clearContent();
      this.store.catalog = [];
    }
  }

  setPanelElementId(id: string): void {
    if (!this.disposed) this.store.panelElementId = id;
  }

  setCatalog(scopeKey: CompanionSidebarScopeKey, items: readonly CompanionSidebarCatalogItem[]): () => void {
    if (this.disposed || !scopeKey) return () => {};
    const openers = new Map<string, () => void>();
    const locators = new Map<string, () => void>();
    const entries: CompanionSidebarCatalogEntry[] = items.map((item) => {
      openers.set(item.key, item.open);
      if (item.locate) locators.set(item.key, item.locate);
      return {
        key: item.key,
        kind: item.kind,
        title: item.title,
        subtitle: item.subtitle,
        ...(item.attachmentId ? { attachmentId: item.attachmentId } : {}),
        ...(item.fileName ? { fileName: item.fileName } : {}),
        ...(item.mimeType ? { mimeType: item.mimeType } : {}),
        ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
        ...(item.messageId ? { messageId: item.messageId } : {}),
        ...(item.createdAtMs !== undefined ? { createdAtMs: item.createdAtMs } : {}),
        ...(item.locate ? { canLocate: true } : {}),
      };
    });
    const record = { items: entries, openers, locators };
    this.catalogs.set(scopeKey, record);
    if (this.store.scopeKey === scopeKey && !sameCatalogEntries(this.store.catalog, entries)) {
      this.store.catalog = [...entries];
    }
    return () => {
      if (this.catalogs.get(scopeKey) !== record) return;
      this.catalogs.delete(scopeKey);
      if (this.store.scopeKey === scopeKey && this.store.catalog.length > 0) {
        this.store.catalog = [];
      }
    };
  }

  openCatalogItem(itemKey: string): void {
    if (this.disposed || !this.store.scopeKey) return;
    const record = this.catalogs.get(this.store.scopeKey);
    record?.openers.get(itemKey)?.();
  }

  locateCatalogItem(itemKey: string): void {
    if (this.disposed || !this.store.scopeKey) return;
    const record = this.catalogs.get(this.store.scopeKey);
    record?.locators.get(itemKey)?.();
  }

  open<TKind extends string, TPayload>(
    scopeKey: CompanionSidebarScopeKey,
    content: CompanionSidebarContent<TKind, TPayload>,
    options?: { opener?: HTMLElement | null },
  ): boolean {
    if (this.disposed || !scopeKey || this.store.scopeKey !== scopeKey) return false;
    // Content a temporary pane is hiding is still open to the user, so Back returns to it.
    const retained = this.store.open || this.restoreScopeKey === scopeKey;
    this.resetSuspension();
    const wasOpen = this.store.open;
    const previous = this.store.content;
    const discarded: CompanionSidebarContent[] = [];
    if (retained && previous) {
      if (previous.tabbed && content.tabbed) {
        if (previous !== content) discarded.push(previous);
      } else if (previous.kind !== content.kind || previous.key !== content.key) {
        this.history.push(previous);
        if (this.history.length > MAX_HISTORY_DEPTH) {
          const evicted = this.history.shift();
          if (evicted) discarded.push(evicted);
        }
      } else if (previous !== content) {
        discarded.push(previous);
      }
    } else {
      if (previous && previous !== content) {
        discarded.push(previous);
      }
      if (this.history.length > 0) {
        discarded.push(...this.history);
        this.history = [];
      }
    }
    const externalOpener = this.resolveExternalOpener(options?.opener);
    if (!wasOpen) {
      this.opener = externalOpener;
    } else if (externalOpener) {
      this.opener = externalOpener;
    }
    this.pendingFocusRestore = null;
    this.store.content = content;
    this.store.open = true;
    this.store.openRevision++;
    this.store.canGoBack = this.history.length > 0;
    for (const item of discarded) {
      this.emitDiscarded(item, scopeKey);
    }
    return true;
  }

  update<TKind extends string, TPayload>(
    scopeKey: CompanionSidebarScopeKey,
    content: CompanionSidebarContent<TKind, TPayload>,
  ): boolean {
    if (this.disposed || !scopeKey || this.store.scopeKey !== scopeKey) return false;
    if (!this.store.content || this.store.content.kind !== content.kind || this.store.content.key !== content.key) {
      return false;
    }
    this.store.content = content;
    return true;
  }

  show(scopeKey: CompanionSidebarScopeKey, options?: { opener?: HTMLElement | null }): void {
    if (this.disposed || !scopeKey || this.store.scopeKey !== scopeKey) return;
    this.resetSuspension();
    const externalOpener = this.resolveExternalOpener(options?.opener);
    if (!this.store.open) {
      this.opener = externalOpener;
    } else if (externalOpener) {
      this.opener = externalOpener;
    }
    this.pendingFocusRestore = null;
    this.store.open = true;
    this.store.openRevision++;
  }

  showHome(): void {
    if (this.disposed || !this.store.scopeKey) return;
    this.resetSuspension();
    const activeScope = this.store.scopeKey;
    const previous = this.store.content;
    const oldHistory = this.history;
    this.history = [];
    this.pendingFocusRestore = null;
    this.store.content = null;
    this.store.open = true;
    this.store.openRevision++;
    this.store.canGoBack = false;
    this.emitDiscarded(previous, activeScope);
    for (const item of oldHistory) this.emitDiscarded(item, activeScope);
  }

  peekBack(): CompanionSidebarContent | null {
    return this.history.at(-1) ?? null;
  }

  back(): boolean {
    if (this.disposed || !this.store.scopeKey) return false;
    const previous = this.history.pop();
    if (!previous) return false;
    const activeScope = this.store.scopeKey;
    const discarded = this.store.content;
    this.resetSuspension();
    this.pendingFocusRestore = null;
    this.store.content = previous;
    this.store.open = true;
    this.store.canGoBack = this.history.length > 0;
    if (discarded && discarded !== previous) {
      this.emitDiscarded(discarded, activeScope);
    }
    return true;
  }

  remove(scopeKey: CompanionSidebarScopeKey, content: Pick<CompanionSidebarContent, "kind" | "key">): void {
    if (this.disposed || !scopeKey || this.store.scopeKey !== scopeKey) return;
    const matches = (item: CompanionSidebarContent) => item.kind === content.kind && item.key === content.key;
    const discarded = this.history.filter(matches);
    this.history = this.history.filter((item) => !matches(item));
    const active = this.store.content;
    if (active && matches(active)) {
      discarded.push(active);
      const previous = this.history.pop() ?? null;
      this.store.content = previous;
      if (!previous) this.close({ restoreFocus: true });
    }
    this.store.canGoBack = this.history.length > 0;
    for (const item of discarded) this.emitDiscarded(item, scopeKey);
  }

  close(options?: { restoreFocus?: boolean }): void {
    this.resetSuspension();
    this.pendingFocusRestore = options?.restoreFocus ? this.opener : null;
    this.opener = null;
    this.store.open = false;
  }

  suspend(reason: string): boolean {
    const key = reason.trim();
    if (this.disposed || !key || !this.store.scopeKey) return false;
    if (this.store.open) {
      this.restoreScopeKey = this.store.scopeKey;
      this.suspendedReasons.add(key);
      this.pendingFocusRestore = null;
      this.store.open = false;
      return true;
    }
    if (this.restoreScopeKey !== null && this.restoreScopeKey === this.store.scopeKey) {
      this.suspendedReasons.add(key);
      return true;
    }
    return false;
  }

  resume(reason: string): boolean {
    const key = reason.trim();
    if (!key || !this.suspendedReasons.has(key)) return false;
    this.suspendedReasons.delete(key);
    if (this.suspendedReasons.size > 0) return false;
    const targetScope = this.restoreScopeKey;
    this.restoreScopeKey = null;
    if (!this.disposed && targetScope && this.store.scopeKey === targetScope && !this.store.open) {
      this.store.open = true;
      return true;
    }
    return false;
  }

  clearSuspend(reason: string): void {
    const key = reason.trim();
    if (!key || !this.suspendedReasons.has(key)) return;
    this.suspendedReasons.delete(key);
    if (this.suspendedReasons.size === 0) {
      this.restoreScopeKey = null;
    }
  }

  flushFocusRestore(): void {
    const target = this.pendingFocusRestore;
    this.pendingFocusRestore = null;
    if (target?.isConnected) {
      target.focus({ preventScroll: true });
    }
  }

  toggle(scopeKey: CompanionSidebarScopeKey, options?: { opener?: HTMLElement | null }): void {
    if (this.isOpenFor(scopeKey)) {
      this.close();
    } else {
      this.show(scopeKey, options);
    }
  }

  isOpenFor(scopeKey: CompanionSidebarScopeKey | null): boolean {
    return Boolean(scopeKey && this.store.open && this.store.scopeKey === scopeKey);
  }

  findRetainedContent(
    scopeKey: CompanionSidebarScopeKey,
    content: Pick<CompanionSidebarContent, "kind" | "key">,
  ): CompanionSidebarContent | null {
    if (this.disposed || !scopeKey) return null;
    const matches = (item: CompanionSidebarContent | null | undefined): item is CompanionSidebarContent =>
      Boolean(item && item.kind === content.kind && item.key === content.key);
    const findIn = (
      active: CompanionSidebarContent | null,
      history: readonly CompanionSidebarContent[],
    ): CompanionSidebarContent | null => {
      if (matches(active)) return snapshot(active) as CompanionSidebarContent;
      for (let i = history.length - 1; i >= 0; i -= 1) {
        const entry = history[i];
        if (matches(entry)) return snapshot(entry) as CompanionSidebarContent;
      }
      return null;
    };
    if (this.store.scopeKey === scopeKey) {
      return findIn(this.store.content, this.history);
    }
    const suspended = this.suspendedScopes.get(scopeKey);
    if (!suspended) return null;
    return findIn(suspended.content, suspended.history);
  }

  private clearContent(): void {
    this.resetSuspension();
    const activeScope = this.store.scopeKey ?? undefined;
    const previous = this.store.content;
    const oldHistory = this.history;
    this.history = [];
    this.opener = null;
    this.pendingFocusRestore = null;
    this.store.open = false;
    this.store.content = null;
    this.store.canGoBack = false;
    this.emitDiscarded(previous, activeScope);
    for (const item of oldHistory) this.emitDiscarded(item, activeScope);
  }

  dispose(): void {
    this.clearContent();
    const suspendedEntries = [...this.suspendedScopes.entries()];
    this.suspendedScopes.clear();
    for (const [key, suspended] of suspendedEntries) {
      this.emitDiscarded(suspended.content, key);
      for (const item of suspended.history) this.emitDiscarded(item, key);
    }
    this.discardListeners.clear();
    this.catalogs.clear();
    this.store.catalog = [];
    this.store.scopeKey = null;
    this.store.panelElementId = "";
    this.disposed = true;
  }
}

function sameCatalogEntries(
  a: readonly CompanionSidebarCatalogEntry[],
  b: readonly CompanionSidebarCatalogEntry[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.key !== right.key ||
      left.kind !== right.kind ||
      left.title !== right.title ||
      left.subtitle !== right.subtitle ||
      left.attachmentId !== right.attachmentId ||
      left.fileName !== right.fileName ||
      left.mimeType !== right.mimeType ||
      left.imageUrl !== right.imageUrl ||
      left.messageId !== right.messageId ||
      left.createdAtMs !== right.createdAtMs ||
      left.canLocate !== right.canLocate
    ) {
      return false;
    }
  }
  return true;
}
