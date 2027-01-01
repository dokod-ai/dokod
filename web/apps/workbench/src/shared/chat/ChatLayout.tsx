import "./chat.css";
import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type Ref,
} from "react";
import {
  isSplitTransitionActive,
  subscribeSplitTransitionEnd,
} from "../splitTransition";
import { compensateTranscriptLayoutInScope } from "./layoutScrollLock";
import { usePaneVisibility } from "../useVisibleSnapshot";
export {
  AgentAvatar,
  AgentTileAvatar,
  resolveAgentArtwork,
} from "./agentArtwork";
/** `transcript` is the part of the dock the transcript keeps clear of. Tells whether that changed. */
function applyChatDockHeight(pane: HTMLElement, next: { dock: number; transcript: number } | null): boolean {
  const viewport = pane.querySelector<HTMLElement>(":scope > .chat-viewport");
  const floating = pane.querySelector<HTMLElement>(":scope > .chat-floating-bottom");
  const focusPane = pane.querySelector<HTMLElement>(
    ":scope > .dokod-matter-focus-layer > .dokod-matter-focus-pane",
  );
  const focusViewport = focusPane?.querySelector<HTMLElement>(":scope > .chat-viewport") ?? null;
  const focusFloating = focusPane?.querySelector<HTMLElement>(":scope > .chat-floating-bottom") ?? null;
  const apply = (target: HTMLElement | null, height: number | undefined): boolean => {
    if (!target) return false;
    if (height === undefined) {
      target.style.removeProperty("--chat-dock-height");
      return false;
    }
    if (target.style.getPropertyValue("--chat-dock-height") === `${height}px`) return false;
    target.style.setProperty("--chat-dock-height", `${height}px`);
    return true;
  };
  apply(pane, next?.dock);
  apply(floating, next?.dock);
  apply(focusFloating, next?.dock);
  const groundChanged = apply(viewport, next?.transcript);
  const focusChanged = apply(focusViewport, next?.transcript);
  return groundChanged || focusChanged;
}

/** How much taller the quote being replied to makes the composer; the transcript has room for it (workbench.css). */
function readReplyGrowth(dock: HTMLElement): number {
  const shell = dock.querySelector<HTMLElement>(".chat-input-shell");
  const reply = shell?.querySelector<HTMLElement>(":scope > .chat-input-reply");
  if (!shell || !reply) return 0;
  const shellStyle = getComputedStyle(shell);
  const height = shell.getBoundingClientRect().height;
  const taken =
    reply.getBoundingClientRect().height +
    Number.parseFloat(getComputedStyle(reply).marginBottom) +
    (Number.parseFloat(shellStyle.rowGap) || 0);
  return height - Math.max(Number.parseFloat(shellStyle.minHeight) || 0, height - taken);
}

export function isElementInHiddenPane(node: HTMLElement | null): boolean {
  return Boolean(
    node?.closest('[data-pane-hidden="true"], .dokod-surface-layer[data-active="false"]'),
  );
}

export function syncChatComposerDockHeight(node: HTMLElement | null) {
  const dock = node?.closest<HTMLElement>(".chat-dock") ?? null;
  const pane = dock?.parentElement;
  if (!dock || !pane?.classList.contains("chat-pane") || isElementInHiddenPane(pane)) return;
  const height = dock.getBoundingClientRect().height;
  if (height <= 0) return;
  // A preview must not move the message its button belongs to.
  const held = dock.querySelector('.chat-input-shell[data-previewing="true"]')
    ? Number.parseFloat(
        pane.querySelector<HTMLElement>(":scope > .chat-viewport")?.style.getPropertyValue("--chat-dock-height") ?? "",
      )
    : Number.NaN;
  // The transcript sibling can restore scroll before the composer measures its height.
  // Correct following viewports before paint, leaving detached readers at their anchor.
  if (
    applyChatDockHeight(pane, {
      dock: Math.ceil(height),
      transcript: held || Math.ceil(height - readReplyGrowth(dock)),
    })
  ) {
    compensateTranscriptLayoutInScope(pane);
  }
}

export function AgentComposerDock({ children }: { children: ReactNode }) {
  const dockRef = useRef<HTMLDivElement | null>(null);
  const paneVisible = usePaneVisibility();
  useLayoutEffect(() => {
    const dock = dockRef.current;
    const pane = dock?.parentElement;
    if (!dock || !pane?.classList.contains("chat-pane")) return;
    return () => {
      applyChatDockHeight(pane, null);
    };
  }, []);
  useLayoutEffect(() => {
    if (!paneVisible) return;
    const dock = dockRef.current;
    const pane = dock?.parentElement;
    if (!dock || !pane?.classList.contains("chat-pane")) return;
    let lastDockHeight = -1;
    let pendingAfterSplit = false;
    const sync = () => {
      if (isElementInHiddenPane(pane)) return;
      // Avoid 60fps --chat-dock-height / scrollTop thrashing while the composer
      // shell interpolates its height during single/multiline morph.
      if (dock.querySelector('.chat-input-shell[data-morphing="true"]')) return;
      syncChatComposerDockHeight(dock);
    };
    if (!pane.style.getPropertyValue("--chat-dock-height")) {
      sync();
    }
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver((entries) => {
            const entry = entries[entries.length - 1];
            const nextHeight = entry
              ? Math.round(entry.contentRect.height * 2)
              : -1;
            if (nextHeight >= 0 && nextHeight === lastDockHeight) return;
            if (isSplitTransitionActive()) {
              pendingAfterSplit = true;
              return;
            }
            if (nextHeight >= 0) lastDockHeight = nextHeight;
            sync();
          })
        : null;
    observer?.observe(dock);
    const unsubscribeSplit = subscribeSplitTransitionEnd(() => {
      if (!pendingAfterSplit) return;
      pendingAfterSplit = false;
      lastDockHeight = -1;
      sync();
    });
    return () => {
      unsubscribeSplit();
      observer?.disconnect();
    };
  }, [paneVisible]);
  return (
    <div ref={dockRef} className="chat-dock">
      {children}
    </div>
  );
}
export function AgentTimelineViewport(p: {
  children: ReactNode;
  home?: boolean;
  hasEmpty?: boolean;
  viewportRef?: Ref<HTMLDivElement>;
  viewportContentRef?: Ref<HTMLDivElement>;
  floatingBottom?: ReactNode;
}) {
  const localViewportRef = useRef<HTMLDivElement | null>(null);
  const topFadeRef = useRef<HTMLDivElement | null>(null);
  const floatingRef = useRef<HTMLDivElement | null>(null);
  const hasFloatingArea = Boolean(p.floatingBottom);
  const paneVisible = usePaneVisibility();
  const setViewportRef = useCallback(
    (node: HTMLDivElement | null) => {
      localViewportRef.current = node;
      if (typeof p.viewportRef === "function") {
        p.viewportRef(node);
      } else if (p.viewportRef && typeof p.viewportRef === "object") {
        (p.viewportRef as { current: HTMLDivElement | null }).current = node;
      }
    },
    [p.viewportRef],
  );
  useEffect(() => {
    if (!paneVisible) return;
    const viewport = localViewportRef.current;
    const fadeEl = topFadeRef.current;
    if (!viewport || !fadeEl) return;
    let lastVisible: boolean | null = null;
    let lastViewportOffsetTop = -1;
    let rafId: number | null = null;
    let viewportOffsetTopDirty = true;
    const syncTopFade = () => {
      rafId = null;
      if (isElementInHiddenPane(viewport)) return;
      const visible = viewport.scrollTop > 1;
      if (!visible) {
        if (lastVisible === false) {
          return;
        }
        lastVisible = false;
        lastViewportOffsetTop = -1;
        delete fadeEl.dataset.visible;
        fadeEl.style.removeProperty("top");
        return;
      }
      const viewportOffsetTop =
        viewportOffsetTopDirty || lastViewportOffsetTop < 0
          ? Math.max(0, Math.round(viewport.offsetTop))
          : lastViewportOffsetTop;
      viewportOffsetTopDirty = false;
      if (lastVisible === true && viewportOffsetTop === lastViewportOffsetTop) {
        return;
      }
      lastVisible = true;
      lastViewportOffsetTop = viewportOffsetTop;
      fadeEl.dataset.visible = "true";
      fadeEl.style.top = `${viewportOffsetTop}px`;
    };
    const scheduleSyncTopFade = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(syncTopFade);
    };
    scheduleSyncTopFade();
    viewport.addEventListener("scroll", scheduleSyncTopFade, { passive: true });
    let pendingTopFadeAfterSplit = false;
    let lastViewportHeight = -1;
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver((entries) => {
            if (isElementInHiddenPane(viewport)) return;
            let heightChanged = false;
            for (const entry of entries) {
              if (entry.target === viewport) {
                const nextHeight = Math.round(entry.contentRect.height * 2);
                if (nextHeight !== lastViewportHeight) {
                  lastViewportHeight = nextHeight;
                  heightChanged = true;
                }
                break;
              }
            }
            if (!heightChanged) return;
            if (isSplitTransitionActive()) {
              pendingTopFadeAfterSplit = true;
              return;
            }
            viewportOffsetTopDirty = true;
            scheduleSyncTopFade();
          })
        : null;
    observer?.observe(viewport);
    const unsubscribeSplit = subscribeSplitTransitionEnd(() => {
      if (!pendingTopFadeAfterSplit) return;
      pendingTopFadeAfterSplit = false;
      viewportOffsetTopDirty = true;
      scheduleSyncTopFade();
    });
    return () => {
      unsubscribeSplit();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      viewport.removeEventListener("scroll", scheduleSyncTopFade);
      observer?.disconnect();
    };
  }, [paneVisible]);
  useLayoutEffect(() => {
    const viewport = localViewportRef.current;
    if (!hasFloatingArea || !paneVisible) {
      if (!hasFloatingArea) {
        viewport?.style.removeProperty("--chat-floating-nav-height");
      }
      return;
    }
    const floating = floatingRef.current;
    if (!floating) return;
    // The dock can finish sizing before a scroll or cue mounts the floating controls.
    // Its non-inherited height is already current on the pane.
    const hostPane =
      floating.parentElement?.classList.contains("dokod-matter-focus-pane")
        ? floating.closest<HTMLElement>(".dokod-assistant-router-pane")
        : floating.parentElement;
    const height = hostPane?.style.getPropertyValue("--chat-dock-height");
    if (height) {
      if (floating.style.getPropertyValue("--chat-dock-height") !== height) {
        floating.style.setProperty("--chat-dock-height", height);
      }
    } else {
      syncChatComposerDockHeight(
        hostPane?.querySelector<HTMLElement>(":scope > .chat-dock") ?? null,
      );
    }

    const syncFloatingHeight = () => {
      const targetViewport = localViewportRef.current;
      if (!targetViewport) return;
      const navHeight = Math.ceil(floating.getBoundingClientRect().height);
      if (navHeight <= 0) return;
      const nextValue = `${navHeight}px`;
      if (targetViewport.style.getPropertyValue("--chat-floating-nav-height") !== nextValue) {
        targetViewport.style.setProperty("--chat-floating-nav-height", nextValue);
      }
    };
    syncFloatingHeight();
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(syncFloatingHeight)
        : null;
    observer?.observe(floating);
    return () => {
      observer?.disconnect();
    };
  }, [hasFloatingArea, paneVisible]);
  return (
    <>
      <div ref={topFadeRef} className="chat-top-fade" aria-hidden="true" />
      <div
        ref={setViewportRef}
        data-agent-conversation-host="cloud"
        data-has-empty={p.hasEmpty ? "true" : undefined}
        className="chat-viewport"
      >
        <div ref={p.viewportContentRef} className="chat-column">
          <div className="chat-column__flow">{p.children}</div>
        </div>
      </div>
      {hasFloatingArea ? (
        <div ref={floatingRef} className="chat-floating-bottom">
          <div className="chat-floating-bottom__inner">
            {p.floatingBottom}
          </div>
        </div>
      ) : null}
    </>
  );
}
export function HistoryFocusBanner(p: {
  label: string;
  actionLabel: string;
  onReturnToLatest: () => void;
}) {
  return (
    <div
      className="pointer-events-none sticky top-2 z-10 mb-2 flex justify-center"
      role="status"
    >
      <div className="pointer-events-auto inline-flex items-center gap-3 rounded-full border border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--background-fronted)_92%,transparent)] px-3.5 py-1.5 type-small text-[var(--text-secondary)] shadow-sm backdrop-blur-md">
        <span>{p.label}</span>
        <button
          type="button"
          data-agent-transcript-scroll-away-intent
          onClick={p.onReturnToLatest}
          className="cursor-pointer font-medium text-[var(--text-primary)] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)]"
        >
          {p.actionLabel}
        </button>
      </div>
    </div>
  );
}
type Identity = {
  displayName: string;
  avatarUrl?: string | null;
  status: string;
  [field: string]: unknown;
};
export const CreatorContext = createContext<
  (userId: string) => Identity | null
>(() => null);
export function AgentThreadCreatorPresentationProvider(p: {
  lookup: (userId: string) => Identity | null;
  children: ReactNode;
}) {
  return (
    <CreatorContext.Provider value={p.lookup}>
      {p.children}
    </CreatorContext.Provider>
  );
}
