import type {
  AgentCursorBadge,
  RemoteTab,
  RemoteTabDownload,
  RemoteTabMessages,
  RemoteTabOptions,
  RemoteTabState,
} from "@dokod/remote-tab";
import type { BrowserHandbackOutcome } from "@dokod/sdk";

import { reportFrom } from "./reportBrowserOperation.ts";

/** Keep at most 8 local frozen-frame previews in memory for instant revisit. */
export const MAX_FROZEN_POSTERS = 8;
/** Delay hover preload so quick pointer sweeps across tabs trigger zero network work. */
export const HOVER_PRELOAD_DELAY_MS = 150;
/** Dispose a hover-preloaded live stream shortly after the pointer leaves without clicking. */
export const PRELOAD_LEAVE_TTL_MS = 2_500;

export type PooledRemoteTab = Pick<
  RemoteTab,
  "state" | "connect" | "dispose" | "setMessages" | "act" | "send" | "takeOver" | "show" | "focus" | "toggleInfo"
> & {
  adopt?(): void;
  suspend?(): void;
  reopen?(): Promise<void>;
  setPoster?(dataUrl: string | null): void;
  captureFrame?(): string | null;
  setAgentBadge?(badge: AgentCursorBadge | null): void;
};

export interface CloudLiveTabCallbacks {
  readonly onChange: (state: RemoteTabState) => void;
  readonly onResult: (error?: unknown) => void;
  readonly onHandedBack: (outcome: BrowserHandbackOutcome) => void;
  readonly onDownload: (download: RemoteTabDownload) => void;
}

export interface AcquireCloudLiveTabInput {
  readonly contextId: string;
  readonly tabId: string;
  readonly container: HTMLElement;
  readonly messages: RemoteTabMessages;
  readonly open: RemoteTabOptions["open"];
  readonly callbacks: CloudLiveTabCallbacks;
  readonly createView: (container: HTMLElement, options: RemoteTabOptions) => PooledRemoteTab;
}

export interface PreloadCloudLiveTabInput {
  readonly contextId: string;
  readonly tabId: string;
  readonly messages: RemoteTabMessages;
  readonly open: RemoteTabOptions["open"];
  readonly createView: (container: HTMLElement, options: RemoteTabOptions) => PooledRemoteTab;
}

export interface CloudLiveTabLease {
  readonly view: PooledRemoteTab;
  readonly state: RemoteTabState | null;
  /** Switches to a sibling tab in the same Context, or queues it if still connecting. */
  requestTab(nextTabId: string): void;
  /** Records the currently displayed tab ID inside this Context and snapshots the outgoing tab's frame. */
  noteActiveTab(nextTabId: string): void;
  /** Captures a frozen frame and immediately disposes the live stream when hidden or unmounted. */
  release(options?: { readonly dispose?: boolean; readonly skipSnapshot?: boolean }): void;
}

interface SessionSlot {
  readonly contextId: string;
  currentTabId: string;
  pendingTabId: string | null;
  readonly hostEl: HTMLElement;
  open: RemoteTabOptions["open"];
  view: PooledRemoteTab;
  state: RemoteTabState | null;
  callbacks: CloudLiveTabCallbacks | null;
  leaveTimer: ReturnType<typeof setTimeout> | null;
}

function isReusableConnection(state: RemoteTabState | null): boolean {
  if (!state) return true;
  return state.connection !== "ended" && state.connection !== "paused" && state.connection !== "unavailable";
}

function canSwitchInPlace(state: RemoteTabState | null | undefined, tabId: string): boolean {
  if (!state) return false;
  return state.canSwitchTabs !== false || state.tabs.some((tab) => tab.id === tabId);
}

/**
 * Coordinates cloud Browser Live View streams with zero background streaming:
 * - Leaving/hiding the cloud panel captures a local frozen frame and immediately
 *   disposes the WS + WebRTC connection (no background sandbox capture).
 * - Returning to a previously viewed cloud tab shows its frozen frame on frame 1
 *   while reconnecting, eliminating blank/loading flashes.
 * - Hovering a cloud tab for `HOVER_PRELOAD_DELAY_MS` warms at most one live view
 *   slot (strictly read-only `resume: false`, never waking a paused Browser) and
 *   disposes it `PRELOAD_LEAVE_TTL_MS` after pointer leave if unused.
 */
export class CloudLiveTabPool {
  readonly #posters = new Map<string, string>();
  readonly #hoverDelayMs: number;
  readonly #preloadLeaveTtlMs: number;
  readonly #maxPosters: number;
  #active: SessionSlot | null = null;
  #preload: SessionSlot | null = null;
  #hoverTimer: ReturnType<typeof setTimeout> | null = null;
  #hoverTarget: { readonly contextId: string; readonly tabId: string } | null = null;
  #disposed = false;

  constructor(options?: {
    readonly hoverDelayMs?: number;
    readonly preloadLeaveTtlMs?: number;
    readonly maxPosters?: number;
  }) {
    this.#hoverDelayMs = options?.hoverDelayMs ?? HOVER_PRELOAD_DELAY_MS;
    this.#preloadLeaveTtlMs = options?.preloadLeaveTtlMs ?? PRELOAD_LEAVE_TTL_MS;
    this.#maxPosters = options?.maxPosters ?? MAX_FROZEN_POSTERS;
  }

  get hasPreload(): boolean {
    return this.#preload !== null;
  }

  get posterCount(): number {
    return this.#posters.size;
  }

  getPoster(tabId: string): string | null {
    const existing = this.#posters.get(tabId) ?? null;
    if (existing !== null) {
      // Touch LRU order.
      this.#posters.delete(tabId);
      this.#posters.set(tabId, existing);
    }
    return existing;
  }

  savePoster(tabId: string, dataUrl: string | null | undefined): void {
    if (!tabId || !dataUrl) return;
    this.#posters.delete(tabId);
    this.#posters.set(tabId, dataUrl);
    while (this.#posters.size > this.#maxPosters) {
      const oldest = this.#posters.keys().next().value;
      if (oldest === undefined) break;
      this.#posters.delete(oldest);
    }
  }

  deletePoster(tabId: string): void {
    this.#posters.delete(tabId);
  }

  schedulePreload(input: PreloadCloudLiveTabInput): void {
    if (this.#disposed) return;
    if (this.#active?.contextId === input.contextId) return;

    if (this.#preload && this.#preload.contextId === input.contextId && this.#preload.currentTabId === input.tabId) {
      this.#clearPreloadLeaveTimer(this.#preload);
      return;
    }

    if (this.#hoverTarget?.contextId === input.contextId && this.#hoverTarget.tabId === input.tabId) {
      return;
    }

    this.#clearHoverTimer();
    this.#destroyPreload();
    this.#hoverTarget = { contextId: input.contextId, tabId: input.tabId };

    const start = (): void => {
      this.#hoverTimer = null;
      this.#hoverTarget = null;
      if (this.#disposed || this.#active?.contextId === input.contextId) return;
      this.#destroyPreload();

      const hostEl = document.createElement("div");
      hostEl.className = "relative size-full";
      const entry = this.#createSlot({
        contextId: input.contextId,
        tabId: input.tabId,
        hostEl,
        messages: input.messages,
        open: input.open,
        callbacks: null,
        createView: input.createView,
      });
      this.#preload = entry;
      void entry.view.connect(false);
    };

    if (this.#hoverDelayMs <= 0) {
      start();
    } else {
      this.#hoverTimer = setTimeout(start, this.#hoverDelayMs);
    }
  }

  cancelPreload(contextId?: string, tabId?: string): void {
    if (
      this.#hoverTarget &&
      (!contextId || this.#hoverTarget.contextId === contextId) &&
      (!tabId || this.#hoverTarget.tabId === tabId)
    ) {
      this.#clearHoverTimer();
    }
    const preload = this.#preload;
    if (!preload) return;
    if (contextId && preload.contextId !== contextId) return;
    if (tabId && preload.currentTabId !== tabId) return;
    this.#clearPreloadLeaveTimer(preload);
    if (this.#preloadLeaveTtlMs <= 0) {
      this.#destroyPreload();
      return;
    }
    preload.leaveTimer = setTimeout(() => {
      if (this.#preload === preload) this.#destroyPreload();
    }, this.#preloadLeaveTtlMs);
  }

  acquire(input: AcquireCloudLiveTabInput): CloudLiveTabLease {
    this.#clearHoverTimer();

    let session: SessionSlot;
    const preload = this.#preload;
    const samePreloadTab = preload?.currentTabId === input.tabId;
    const canPromoteSibling =
      preload !== null &&
      preload.state?.connection === "live" &&
      preload.state.playing &&
      canSwitchInPlace(preload.state, input.tabId);
    if (preload && preload.contextId === input.contextId && isReusableConnection(preload.state) && (samePreloadTab || canPromoteSibling)) {
      this.#clearPreloadLeaveTimer(preload);
      this.#preload = null;
      // Promote the same slot instance so release() clears callbacks cleanly
      // and onChange keeps currentTabId synchronized.
      preload.open = input.open;
      preload.callbacks = input.callbacks;
      input.container.replaceChildren(preload.hostEl);
      preload.view.setMessages(input.messages);
      const poster = this.getPoster(input.tabId);
      if (poster && !preload.state?.playing) preload.view.setPoster?.(poster);
      if (!samePreloadTab) {
        preload.currentTabId = input.tabId;
        preload.pendingTabId = null;
        void preload.view.show(input.tabId);
      }
      // After `show`, so that the switch is what the user is seen to wait for.
      preload.view.adopt?.();
      session = preload;
    } else {
      this.#destroyPreload();

      const hostEl = input.container.ownerDocument.createElement("div");
      hostEl.className = "relative size-full";
      input.container.replaceChildren(hostEl);

      session = this.#createSlot({
        contextId: input.contextId,
        tabId: input.tabId,
        hostEl,
        messages: input.messages,
        open: input.open,
        callbacks: input.callbacks,
        createView: input.createView,
      });
      const poster = this.getPoster(input.tabId);
      if (poster) session.view.setPoster?.(poster);
      void session.view.connect();
    }

    this.#active = session;

    let released = false;
    const noteActiveTab = (nextTabId: string): void => {
      if (released || !nextTabId || session.currentTabId === nextTabId) return;
      const frame = session.view.captureFrame?.();
      if (frame) this.savePoster(session.currentTabId, frame);
      session.currentTabId = nextTabId;
    };
    const requestTab = (nextTabId: string): void => {
      if (released || !nextTabId) return;
      const shown = session.view.state.shown || session.state?.shown || "";
      const live = (session.view.state.connection ?? session.state?.connection) === "live";
      if (live && shown) {
        session.pendingTabId = null;
        if (shown === nextTabId) return;
        noteActiveTab(nextTabId);
        if (canSwitchInPlace(session.view.state, nextTabId)) {
          void session.view.show(nextTabId);
        } else {
          session.view.setPoster?.(this.getPoster(nextTabId));
          void (session.view.reopen ? session.view.reopen() : session.view.show(nextTabId));
        }
      } else {
        session.pendingTabId = nextTabId;
      }
    };
    return {
      view: session.view,
      state: session.state,
      requestTab,
      noteActiveTab,
      release: (options) => {
        if (released) return;
        released = true;
        if (!options?.skipSnapshot && !options?.dispose) {
          const frame = session.view.captureFrame?.();
          if (frame) this.savePoster(session.currentTabId, frame);
        }
        if (options?.dispose) {
          this.deletePoster(session.currentTabId);
        }
        session.pendingTabId = null;
        session.callbacks = null;
        if (this.#active === session) this.#active = null;
        session.hostEl.remove();
        session.view.dispose();
      },
    };
  }

  /** Drops stale preloads and posters when the cloud Browser pauses or tabs close. */
  prune(running: boolean, liveTabIds: ReadonlySet<string>): void {
    if (!running) {
      this.#clearHoverTimer();
      this.#destroyPreload();
      this.#posters.clear();
      return;
    }
    if (this.#hoverTarget && !liveTabIds.has(this.#hoverTarget.tabId)) {
      this.#clearHoverTimer();
    }
    if (this.#preload && !liveTabIds.has(this.#preload.currentTabId)) {
      this.#destroyPreload();
    }
    for (const tabId of [...this.#posters.keys()]) {
      if (!liveTabIds.has(tabId)) this.#posters.delete(tabId);
    }
  }

  dispose(): void {
    this.#disposed = true;
    this.#clearHoverTimer();
    this.#destroyPreload();
    this.#posters.clear();
    this.#active = null;
  }

  #createSlot(input: {
    readonly contextId: string;
    readonly tabId: string;
    readonly hostEl: HTMLElement;
    readonly messages: RemoteTabMessages;
    readonly open: RemoteTabOptions["open"];
    readonly callbacks: CloudLiveTabCallbacks | null;
    readonly createView: (container: HTMLElement, options: RemoteTabOptions) => PooledRemoteTab;
  }): SessionSlot {
    const slot: SessionSlot = {
      contextId: input.contextId,
      currentTabId: input.tabId,
      pendingTabId: null,
      hostEl: input.hostEl,
      open: input.open,
      view: null as unknown as PooledRemoteTab,
      state: null,
      callbacks: input.callbacks,
      leaveTimer: null,
    };
    slot.view = input.createView(input.hostEl, {
      messages: input.messages,
      open: (resume, signal) => slot.open(resume, signal),
      report: reportFrom("panel"),
      preloading: input.callbacks === null,
      onChange: (nextState) => {
        slot.state = nextState;
        if (nextState.shown) {
          slot.currentTabId = nextState.shown;
          if (slot.pendingTabId === nextState.shown) {
            slot.pendingTabId = null;
          } else if (slot.pendingTabId && nextState.connection === "live") {
            const target = slot.pendingTabId;
            slot.pendingTabId = null;
            // Defer outside RemoteTab.#receiveState so show()/reopen() never re-enters
            // before #startPicture() finishes on the initial ready event.
            queueMicrotask(() => {
              if (this.#active !== slot || slot.state?.connection !== "live" || slot.state.shown === target) return;
              if (canSwitchInPlace(slot.state, target)) {
                void slot.view.show(target);
              } else {
                slot.view.setPoster?.(this.getPoster(target));
                void (slot.view.reopen ? slot.view.reopen() : slot.view.show(target));
              }
            });
          }
        }
        if (slot.callbacks) {
          slot.callbacks.onChange(nextState);
        } else if (!isReusableConnection(nextState) && this.#preload === slot) {
          this.#destroyPreload();
        }
      },
      onResult: (error) => {
        slot.callbacks?.onResult(error);
      },
      onHandedBack: (outcome) => {
        slot.callbacks?.onHandedBack(outcome);
      },
      onDownload: (download) => {
        slot.callbacks?.onDownload(download);
      },
    });
    return slot;
  }

  #clearHoverTimer(): void {
    if (this.#hoverTimer !== null) {
      clearTimeout(this.#hoverTimer);
      this.#hoverTimer = null;
    }
    this.#hoverTarget = null;
  }

  #clearPreloadLeaveTimer(entry: SessionSlot): void {
    if (entry.leaveTimer !== null) {
      clearTimeout(entry.leaveTimer);
      entry.leaveTimer = null;
    }
  }

  #destroyPreload(): void {
    const preload = this.#preload;
    if (!preload) return;
    this.#preload = null;
    this.#clearPreloadLeaveTimer(preload);
    preload.callbacks = null;
    preload.hostEl.remove();
    preload.view.dispose();
  }
}
