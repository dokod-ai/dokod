import type { SearchSourceItem } from "@dokod/sdk";
import { createDecorator } from "@dokod/infra/di";
import type { WorkbenchSurface } from "../agent/contract";
import type { PaletteAction } from "./domain/actions";
import type { PaletteOutputItem } from "./domain/paletteOutputs";
import type { PalettePreviewPayload } from "./ports/searchApi";

export type { PalettePreviewPayload } from "./ports/searchApi";

export type PaletteTab = "tasks" | "outputs" | "sources" | "actions" | "archived";
export const PALETTE_TABS: readonly PaletteTab[] = [
  "tasks",
  "outputs",
  "sources",
  "actions",
  "archived",
];

export type PaletteItem =
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly threadId: string;
      readonly title: string;
      /** True when the underlying Thread title is empty and `title` is a display fallback. */
      readonly untitled?: boolean;
      /** Original handoff title when the task Thread has since been renamed. */
      readonly initialTitle?: string;
      /** Thread origin from dokod (e.g. "router" for assistant main/side conversations). */
      readonly threadOrigin?: string;
      /** Where the terms matched in the body, empty for a title match or a recent Thread. */
      readonly snippet: string;
      readonly messageId?: string;
      /** Matched run ID when the server body hit has no `conversationMessageId` (e.g. Router user input or published reply). */
      readonly runId?: string;
      readonly authorRole?: string;
      readonly createdAtMs: number;
    }
  /** A file of the person's Drive, found by name. */
  | { readonly kind: "file"; readonly key: string; readonly itemId: string; readonly name: string; readonly path: string; readonly contentType: string; readonly link: boolean }
  | { readonly kind: "action"; readonly key: string; readonly action: PaletteAction }
  | {
      readonly kind: "quickAsk";
      readonly key: string;
      readonly mode: "main" | "newProject";
      readonly prompt: string;
      readonly label: string;
    };

export interface PaletteGroup {
  readonly id: "recent" | "assistantThreads" | "threads" | "files" | "actions" | "quickAsk";
  readonly label: string;
  readonly items: readonly PaletteItem[];
}

export type PalettePreview =
  | { readonly phase: "idle" }
  | { readonly phase: "loading"; readonly key: string }
  | { readonly phase: "error"; readonly key: string; readonly message: string }
  /** `messageId` is the matched message the transcript is to be scrolled to, when the hit is in the body. */
  | { readonly phase: "ready"; readonly key: string; readonly messageId?: string; readonly payload: PalettePreviewPayload };

export interface PaletteCloseOptions {
  readonly restoreFocus?: boolean;
}

export interface PaletteState {
  open: boolean;
  /** Whether the most recent close should return keyboard focus to the prior opener. */
  restoreFocusOnClose: boolean;
  /** Active category tab in the palette header. */
  activeTab: PaletteTab;
  query: string;
  /** The terms of a ready query, for highlighting. */
  terms: readonly string[];
  /** Threads are being searched. */
  loading: boolean;
  /** Additional pages are available for open Tasks (`status="open"`). */
  tasksHasMore: boolean;
  /** Next page of open Tasks is currently being fetched. */
  tasksLoadingMore: boolean;
  /** Loading the next page of open Tasks failed (already-loaded items stay usable). */
  tasksLoadMoreError: string;
  /** Auto scroll loadMore paused after bounded empty/duplicate pages; manual button resumes. */
  tasksLoadMorePaused: boolean;
  /** Additional pages are available for Archived Threads (`status="closed"`). */
  archivedHasMore: boolean;
  /** Next page of Archived Threads is currently being fetched. */
  archivedLoadingMore: boolean;
  /** Loading the next page of Archived Threads failed (already-loaded items stay usable). */
  archivedLoadMoreError: string;
  /** Auto scroll loadMore paused for Archived Threads; manual button resumes. */
  archivedLoadMorePaused: boolean;
  /** Server-fetched Outputs for the Outputs tab (empty, single-char, and multi-term queries). */
  outputs: readonly PaletteOutputItem[];
  /** Outputs are currently being fetched from the server. */
  outputsLoading: boolean;
  /** A debounced Outputs search is scheduled for the active query. */
  outputsPending: boolean;
  /** Outputs search has completed at least once for the current query. */
  outputsLoaded: boolean;
  /** Outputs search failed. */
  outputsError: string;
  /** Additional pages are available for Outputs. */
  outputsHasMore: boolean;
  /** Next page of Outputs is currently being fetched. */
  outputsLoadingMore: boolean;
  /** Loading the next page of Outputs failed. */
  outputsLoadMoreError: string;
  /** Auto scroll loadMore paused for Outputs; manual button resumes. */
  outputsLoadMorePaused: boolean;
  /** Server-side Sources search results (populated only while the Sources tab is active). */
  sources: readonly SearchSourceItem[];
  /** Server-reported total matching Sources count across all pages. */
  sourcesTotal: number;
  /** Server-side Sources search is currently in flight. */
  sourcesLoading: boolean;
  /** A debounced Sources search is scheduled for the active query. */
  sourcesPending: boolean;
  /** Server-side Sources search failed. */
  sourcesError: string;
  /** Additional pages are available for Sources. */
  sourcesHasMore: boolean;
  /** Next page of Sources is currently being fetched. */
  sourcesLoadingMore: boolean;
  /** Loading the next page of Sources failed. */
  sourcesLoadMoreError: string;
  /** Auto scroll loadMore paused for Sources; manual button resumes. */
  sourcesLoadMorePaused: boolean;
  /** The search failed; recent Threads and actions stay usable. */
  error: string;
  /** Short query, unreadable results or a body search that only answered by title. */
  notice: string;
  groups: readonly PaletteGroup[];
  /** Server-searched archived Threads for the Archived tab (`status="closed"`). */
  archivedThreads: readonly Extract<PaletteItem, { kind: "thread" }>[];
  selected: string;
  preview: PalettePreview;
}

export interface PaletteAssistantThreadSummary {
  readonly threadId: string;
  readonly title: string;
  readonly createdAtMs: number;
}

export interface PaletteConversationLocateTarget {
  readonly routerConversationId?: string;
  readonly taskThreadId?: string;
  readonly runId?: string;
}

/** Where activating an item leads outside the Thread list. */
export interface PaletteNavigation {
  /** Shows a Drive file in the viewer over the current page. */
  openFile(itemId: string): void;
  openSurface(surface: WorkbenchSurface): void;
  /** Lists active Assistant router conversations (main + side chats) for instant local search. */
  listAssistantThreads?(): readonly PaletteAssistantThreadSummary[];
  /** Returns the current account's main Router conversation ID when loaded, or empty string. */
  mainRouterConversationId?(): string;
  /** Opens a matched Assistant router conversation directly in the Assistant workspace. Returns true (or resolves true) when handled. */
  openRouterThread?(
    threadId: string,
    options?: {
      readonly messageId?: string;
      readonly runId?: string;
      readonly authorRole?: string;
      readonly terms?: readonly string[];
    },
  ): boolean | Promise<boolean>;
  /** Reveals a conversation message, channel reply (`channel-reply:<id>`), or task handoff anchor. */
  locateConversation?(target: PaletteConversationLocateTarget): void;
  openAssistantSettings?(section?: "general" | "preferences" | "persona" | "proactive"): void;
  createAssistantProject?(): void;
  openArchivedHistory?(): void;
  openPromptTemplates?(): void;
  /** Opens the `$` Workflow palette in the Assistant composer. */
  openWorkflows?(): void;
  connectLocalMac?(): void;
  createAutomation?(): void;
  openAssistantMemory?(): void;
  openLiveWall?(): void;
  openSkills?(): void;
  openShortcuts?(): void;
  askAssistant?(prompt: string, target: "main" | "newProject"): void;
  openSettings?(): void;
  openAppearanceSettings?(): void;
  /** Absent when this browser cannot run voice input; the palette then hides the action. */
  openVoiceInputLanguages?(): void;
  toggleTheme?(): void;
  toggleSidebar?(): void;
}

export interface CommandPaletteService {
  readonly _serviceBrand: undefined;
  readonly store: PaletteState;
  open(tab?: PaletteTab): void;
  close(options?: PaletteCloseOptions): void;
  setActiveTab(tab: PaletteTab): void;
  setQuery(query: string): void;
  /** Runs any pending debounced search immediately (e.g. when Enter is pressed mid-debounce). */
  flushSearch(): void;
  /** Whether the active tab still lists the results of an earlier query. */
  resultsPending(): boolean;
  /** Re-runs the current query after a search failure. */
  retrySearch(): void;
  /** Loads the next page for the active remote tab (`tasks`, `archived`, `outputs`, `sources`). */
  loadMore(): void;
  /** Retries a failed `loadMore()` request for the active remote tab without clearing loaded items. */
  retryLoadMore(): void;
  /** Moves the selection; `via` decides whether the preview follows at once or after a short dwell. */
  select(key: string, via: "keyboard" | "pointer"): void;
  /** Previews a read-only Thread snapshot or Router conversation page for a context-owned item (e.g. an archived task or conversation). */
  previewThread(
    key: string,
    threadId: string,
    via?: "keyboard" | "pointer",
    messageId?: string,
    threadOrigin?: string,
  ): void;
  /** Drops an unarchived Thread from the cached Archived tab results and invalidates the open Tasks cache. */
  removeArchivedThread(threadId: string): void;
  /** Reconciles the selected key against the currently rendered keys for the active tab. */
  syncVisibleSelection(visibleKeys: readonly string[]): void;
  retryPreview(): void;
  /** The preview column is shown only on wide viewports; while it is hidden nothing is read for it. */
  setPreviewEnabled(enabled: boolean): void;
  activate(key: string): void;
  /** Locates an Output's exact conversation message, channel reply, or task handoff anchor. */
  locateOutputInConversation(target: PaletteConversationLocateTarget): void;
  /** Navigates to a Router conversation (closing the palette), falling back to Task drawer if archived. */
  openRouterConversation(
    threadId: string,
    options?: {
      readonly messageId?: string;
      readonly runId?: string;
      readonly authorRole?: string;
      readonly terms?: readonly string[];
    },
  ): void;
  /** Navigates to a top-level Workbench surface and closes the palette. */
  openSurface(surface: WorkbenchSurface): void;
}

export const ICommandPalette = createDecorator<CommandPaletteService>("dokod-command-palette");
