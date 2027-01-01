import { createDecorator } from "@dokod/infra/di";
import type { ReactNode } from "react";
import type { CompanionWidthTier } from "../../shared/companionLayoutGeometry";

export type CompanionSidebarScopeKey = string;

export interface CompanionSidebarContent<
  TKind extends string = string,
  TPayload = unknown,
> {
  readonly kind: TKind;
  readonly key: string;
  readonly payload: TPayload;
  /** Belongs to the row of opened tabs: another such content takes its place, and Back skips it. */
  readonly tabbed?: boolean;
}

export interface CompanionSidebarCatalogEntry {
  readonly attachmentId?: string;
  readonly key: string;
  readonly kind: string;
  readonly title: string;
  readonly subtitle: string;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly imageUrl?: string;
  readonly messageId?: string;
  readonly createdAtMs?: number;
  readonly canLocate?: boolean;
}

export interface CompanionSidebarCatalogItem extends CompanionSidebarCatalogEntry {
  open(): void;
  locate?(): void;
}

export interface CompanionSidebarSnapshot {
  scopeKey: CompanionSidebarScopeKey | null;
  open: boolean;
  /** Explicit requests to open or reveal content, including the already visible item. */
  openRevision: number;
  content: CompanionSidebarContent | null;
  canGoBack: boolean;
  catalog: CompanionSidebarCatalogEntry[];
  panelElementId: string;
}

export interface ICompanionSidebar {
  readonly _serviceBrand: undefined;
  readonly store: CompanionSidebarSnapshot;
  setScope(scopeKey: CompanionSidebarScopeKey | null): void;
  /** Drops a retired scope's suspended content, history, and catalog entries immediately. */
  dropScope(scopeKey: CompanionSidebarScopeKey): void;
  setPanelElementId(id: string): void;
  setCatalog(scopeKey: CompanionSidebarScopeKey, items: readonly CompanionSidebarCatalogItem[]): () => void;
  openCatalogItem(key: string): void;
  locateCatalogItem(key: string): void;
  open<TKind extends string, TPayload>(
    scopeKey: CompanionSidebarScopeKey,
    content: CompanionSidebarContent<TKind, TPayload>,
    options?: { opener?: HTMLElement | null },
  ): boolean;
  update<TKind extends string, TPayload>(
    scopeKey: CompanionSidebarScopeKey,
    content: CompanionSidebarContent<TKind, TPayload>,
  ): boolean;
  show(scopeKey: CompanionSidebarScopeKey, options?: { opener?: HTMLElement | null }): void;
  showHome(): void;
  /** The content `back()` would return to. */
  peekBack(): CompanionSidebarContent | null;
  back(): boolean;
  /** Drops content the user closed. When it is on screen, shows what was under it or closes the sidebar. */
  remove(scopeKey: CompanionSidebarScopeKey, content: Pick<CompanionSidebarContent, "kind" | "key">): void;
  close(options?: { restoreFocus?: boolean }): void;
  /** Temporarily hides an open sidebar (or chains onto an active suspension in the same scope) without discarding its content. */
  suspend(reason: string): boolean;
  /** Releases one suspension reason; reopens the sidebar once all reasons clear in the same scope. */
  resume(reason: string): boolean;
  /** Drops one suspension reason without reopening the sidebar. */
  clearSuspend(reason: string): void;
  /** Runs deferred focus restoration once the host commits the closed state and clears main `inert`. */
  flushFocusRestore(): void;
  toggle(scopeKey: CompanionSidebarScopeKey, options?: { opener?: HTMLElement | null }): void;
  isOpenFor(scopeKey: CompanionSidebarScopeKey | null): boolean;
  /** Returns the most recent surviving content entry matching `(scopeKey, kind, key)` across active content, back-history, or suspended scope state. */
  findRetainedContent(
    scopeKey: CompanionSidebarScopeKey,
    content: Pick<CompanionSidebarContent, "kind" | "key">,
  ): CompanionSidebarContent | null;
  /** Subscribes to content entries evicted from active view and back-history. */
  onContentDiscarded(
    listener: (content: CompanionSidebarContent, scopeKey?: CompanionSidebarScopeKey) => void,
  ): () => void;
}

export const ICompanionSidebar = createDecorator<ICompanionSidebar>("companion-sidebar");

export interface CompanionSidebarRenderProps<TPayload = unknown> {
  readonly scopeKey: CompanionSidebarScopeKey;
  readonly content: CompanionSidebarContent<string, TPayload>;
  /** False from the moment the sidebar closes, also while the content still fades out. */
  readonly visible: boolean;
  readonly compact: boolean;
  readonly overlay: boolean;
  readonly maximized: boolean;
  readonly canGoBack: boolean;
  readonly toggleMaximized: () => void;
  readonly showHome: () => void;
  readonly back: () => void;
  readonly close: (options?: { restoreFocus?: boolean }) => void;
}

export interface CompanionSidebarContentConfig<
  TKind extends string = string,
  TPayload = any,
> {
  readonly kind: TKind;
  readonly label: () => string;
  readonly handleLabel?: () => string;
  readonly widthTier?: CompanionWidthTier;
  readonly minWidth?: number;
  /** Keep the panel mounted while collapsed in the same scope (e.g. iframe/doc). Defaults to false. */
  readonly keepMountedWhenCollapsed?: boolean;
  /** Shows the host's row of opened tabs above this content, which then leaves maximizing and collapsing to it. */
  readonly withTabStrip?: boolean;
  /** Invoked when the sidebar closes or switches away from this content item. */
  readonly onDeactivate?: () => void;
  readonly render: (props: CompanionSidebarRenderProps<TPayload>) => ReactNode;
}

export interface CompanionSidebarHomeConfig {
  readonly label: () => string;
  readonly handleLabel?: () => string;
  readonly widthTier?: CompanionWidthTier;
  readonly minWidth?: number;
  /** Same as for content: the row above the home view maximizes and collapses the sidebar. */
  readonly withTabStrip?: boolean;
  readonly render: (props: {
    readonly scopeKey: CompanionSidebarScopeKey;
    readonly compact: boolean;
    readonly overlay: boolean;
    readonly maximized: boolean;
    readonly toggleMaximized: () => void;
    readonly close: (options?: { restoreFocus?: boolean }) => void;
  }) => ReactNode;
}

/** What the row of opened tabs needs to control the sidebar around it. */
export interface CompanionSidebarTabStripProps {
  /** Names the sidebar in the labels of its controls. */
  readonly label: string;
  readonly compact: boolean;
  readonly maximized: boolean;
  readonly toggleMaximized: () => void;
  readonly close: (options?: { restoreFocus?: boolean }) => void;
}

export function defineSidebarContentConfig<TKind extends string, TPayload>(
  config: CompanionSidebarContentConfig<TKind, TPayload>,
): CompanionSidebarContentConfig<TKind, TPayload> {
  return config;
}
