import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import {
  COMPANION_MAIN_MINIMUM_WIDTH,
  RIGHT_PANEL_TIERS,
  resolveTargetLeftRailWidth,
} from "../../../shared/companionLayoutGeometry";
import { CompanionSplitLayout } from "../../../shared/CompanionSplitLayout";
import { PaneVisibilityProvider } from "../../../shared/useVisibleSnapshot";
import { useWorkbenchDetailTrack, useWorkbenchShell } from "../../workbench-shell/presentation";
import {
  ICompanionSidebar,
  type CompanionSidebarContentConfig,
  type CompanionSidebarHomeConfig,
  type CompanionSidebarScopeKey,
  type CompanionSidebarTabStripProps,
} from "../contract";
import { PanelPinContext } from "./PanelPinButton";
import {
  INACTIVE_IDLE_UNMOUNT_MS,
  createInitialKeptPreviewPanelsState,
  discardKeptPanel,
  markKeptPanelIdleUnmounted,
  previewCacheKey,
  resolveRenderedKeptPanels,
  syncActiveKeptPanel,
  type KeptPreviewPanelInput,
  type KeptPreviewPanelsState,
} from "./keptPreviewPanels";

/**
 * Single workbench mount point for the right-hand companion sidebar.
 * Resolves content rendering, labels, width bounds, cross-scope preview retention,
 * deactivation hooks, and post-close focus restoration from the registered configs.
 */
export function CompanionSidebarHost({
  registry,
  home,
  tabStrip: TabStrip,
  children,
}: {
  registry: readonly CompanionSidebarContentConfig[];
  home: CompanionSidebarHomeConfig;
  /** The row of opened tabs and the sidebar's own controls. It stays in place while the content under it changes. */
  tabStrip?: ComponentType<CompanionSidebarTabStripProps>;
  children: ReactNode;
}) {
  const sidebar = useService(ICompanionSidebar);
  const { scopeKey, open, content, canGoBack } = useSnapshot(sidebar.store);
  const {
    setCompanionSplitOpen,
    setCompanionOverlayOpen,
    syncCompanionSplitTrack,
    setCompanionFloatingWidth,
    setAutoCollapseRailForWidePanel,
    companionSidebarPinned,
    workbenchWidth,
    workbenchColumnWidth,
    toggleCompanionSidebarPinned,
  } = useWorkbenchShell();
  const { rightRailDocked, activeDetailDrawerWidth } = useWorkbenchDetailTrack();
  const panelId = useId();

  useEffect(() => {
    sidebar.setPanelElementId(panelId);
    return () => {
      if (sidebar.store.panelElementId === panelId) {
        sidebar.setPanelElementId("");
      }
    };
  }, [panelId, sidebar]);

  const byKind = useMemo(() => {
    const map = new Map<string, CompanionSidebarContentConfig>();
    for (const entry of registry) map.set(entry.kind, entry);
    return map;
  }, [registry]);

  const activeConfig = content ? byKind.get(content.kind) : undefined;
  const visible = Boolean(scopeKey && open);
  const hasTabStrip = Boolean(content ? activeConfig?.withTabStrip : home.withTabStrip);
  const keepActiveMounted = Boolean(scopeKey && content && activeConfig?.keepMountedWhenCollapsed);
  const activeKeptKey =
    keepActiveMounted && scopeKey && content ? previewCacheKey(scopeKey, content) : "";
  const activeKeptInput = useMemo<KeptPreviewPanelInput | null>(
    () =>
      keepActiveMounted && scopeKey && content
        ? {
            cacheKey: activeKeptKey,
            scopeKey,
            content,
            canGoBack,
          }
        : null,
    [activeKeptKey, canGoBack, content, keepActiveMounted, scopeKey],
  );
  const contentKey = content ? `${content.kind}:${content.key}` : "";

  const [keepAliveState, setKeepAliveState] = useState<KeptPreviewPanelsState>(() =>
    createInitialKeptPreviewPanelsState(activeKeptInput, visible),
  );

  useEffect(() => {
    if (!activeKeptInput) return;
    setKeepAliveState((prev) => syncActiveKeptPanel(prev, activeKeptInput, visible));
  }, [activeKeptInput, visible]);

  useEffect(() => {
    return sidebar.onContentDiscarded((discarded, discardedScopeKey) => {
      setKeepAliveState((prev) =>
        discardKeptPanel(prev, discarded, discardedScopeKey, (candidateScopeKey) =>
          sidebar.findRetainedContent(candidateScopeKey, discarded),
        ),
      );
    });
  }, [sidebar]);

  const renderedKeptPanels = useMemo(
    () =>
      resolveRenderedKeptPanels(keepAliveState, {
        activeInput: activeKeptInput,
        visible,
        isKindKeepable: (kind) => Boolean(byKind.get(kind)?.keepMountedWhenCollapsed),
      }),
    [activeKeptInput, byKind, keepAliveState, visible],
  );

  const idleTimersRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    const timers = idleTimersRef.current;
    const liveKeys = new Set(renderedKeptPanels.map((item) => item.cacheKey));
    for (const [key, timer] of timers.entries()) {
      if (!liveKeys.has(key) || (visible && key === activeKeptKey)) {
        window.clearTimeout(timer);
        timers.delete(key);
      }
    }
    for (const item of renderedKeptPanels) {
      const isItemVisible = visible && item.cacheKey === activeKeptKey;
      if (isItemVisible || timers.has(item.cacheKey)) continue;
      const key = item.cacheKey;
      const timer = window.setTimeout(() => {
        timers.delete(key);
        setKeepAliveState((prev) => markKeptPanelIdleUnmounted(prev, key));
      }, INACTIVE_IDLE_UNMOUNT_MS);
      timers.set(key, timer);
    }
  }, [activeKeptKey, renderedKeptPanels, visible]);

  useEffect(() => {
    const timers = idleTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const mounted = Boolean(visible || renderedKeptPanels.length > 0);

  const previousActiveRef = useRef<{
    visible: boolean;
    scopeKey: CompanionSidebarScopeKey | null;
    kind: string | null;
    key: string | null;
    onDeactivate?: () => void;
  }>({ visible: false, scopeKey: null, kind: null, key: null });

  useEffect(() => {
    const prev = previousActiveRef.current;
    const nextScopeKey = visible && scopeKey && content && activeConfig ? scopeKey : null;
    const nextKind = visible && content && activeConfig ? content.kind : null;
    const nextKey = visible && content && activeConfig ? content.key : null;
    const changed =
      prev.visible &&
      (!visible || prev.scopeKey !== nextScopeKey || prev.kind !== nextKind || prev.key !== nextKey);
    if (changed) {
      prev.onDeactivate?.();
    }
    previousActiveRef.current = {
      visible,
      scopeKey: nextScopeKey,
      kind: nextKind,
      key: nextKey,
      onDeactivate: visible && content && activeConfig ? activeConfig.onDeactivate : undefined,
    };
  }, [activeConfig, content, scopeKey, visible]);

  useEffect(() => () => {
    previousActiveRef.current.onDeactivate?.();
  }, []);

  const handleClose = useCallback(
    (options?: { restoreFocus?: boolean }) => {
      sidebar.close(options);
    },
    [sidebar],
  );

  const handleAfterClose = useCallback(() => {
    sidebar.flushFocusRestore();
  }, [sidebar]);

  const handleShowHome = useCallback(() => {
    sidebar.showHome();
  }, [sidebar]);

  const handleBack = useCallback(() => {
    sidebar.back();
  }, [sidebar]);

  const panelLabel = activeConfig ? activeConfig.label() : home.label();
  const handleLabel = activeConfig
    ? (activeConfig.handleLabel ?? activeConfig.label)()
    : (home.handleLabel ?? home.label)();
  const widthTier = activeConfig
    ? (activeConfig.widthTier ?? "code-preview")
    : (home.widthTier ?? "code-preview");
  const minPanelWidth = activeConfig ? activeConfig.minWidth : home.minWidth;
  // Pages and files alike, so that going from one to the other leaves the conversation as wide as it was.
  const shouldAutoCollapseRail = visible && companionSidebarPinned && widthTier !== "conversation";
  // Pinning a wide panel can free space by temporarily collapsing the navigation rail.
  const availableWidth = !companionSidebarPinned && widthTier !== "conversation"
    ? workbenchWidth - resolveTargetLeftRailWidth(workbenchWidth, true)
    : workbenchColumnWidth;
  const canPin = availableWidth >= COMPANION_MAIN_MINIMUM_WIDTH + (minPanelWidth ?? RIGHT_PANEL_TIERS[widthTier].minWidth);
  const panelPin = useMemo(
    () => ({ pinned: companionSidebarPinned, toggle: toggleCompanionSidebarPinned }),
    [companionSidebarPinned, toggleCompanionSidebarPinned],
  );

  useLayoutEffect(() => {
    setAutoCollapseRailForWidePanel(shouldAutoCollapseRail, !visible);
  }, [setAutoCollapseRailForWidePanel, shouldAutoCollapseRail, visible]);

  useLayoutEffect(
    () => () => {
      setAutoCollapseRailForWidePanel(false);
    },
    [setAutoCollapseRailForWidePanel],
  );

  return (
    <CompanionSplitLayout
      className="dokod-companion-host"
      panelId={panelId}
      scopeKey={scopeKey}
      contentKey={contentKey}
      visible={visible}
      mounted={mounted}
      panelLabel={panelLabel}
      handleLabel={handleLabel}
      widthTier={widthTier}
      minPanelWidth={minPanelWidth}
      pinned={companionSidebarPinned}
      skipOpenAnimation={companionSidebarPinned && (rightRailDocked || activeDetailDrawerWidth > 0)}
      onSplitDockedChange={setCompanionSplitOpen}
      onOverlayChange={setCompanionOverlayOpen}
      onSplitTrackWidthChange={syncCompanionSplitTrack}
      onFloatingWidthChange={setCompanionFloatingWidth}
      onClose={handleClose}
      onAfterClose={handleAfterClose}
      renderPanel={({ compact, overlay, maximized, toggleMaximized, closing }) => {
        const onScreen = visible || closing;
        const hasActiveNonKeptContent = Boolean(
          onScreen && scopeKey && content && activeConfig && !activeConfig.keepMountedWhenCollapsed,
        );
        const showHomePanel = Boolean(onScreen && scopeKey && !content);
        if (renderedKeptPanels.length === 0 && !hasActiveNonKeptContent && !showHomePanel) {
          return null;
        }
        return (
          <PanelPinContext value={compact || maximized || !canPin ? null : panelPin}>
          <div className="flex h-full min-h-0 min-w-0 flex-col">
            {onScreen && hasTabStrip && TabStrip ? (
              <TabStrip
                label={handleLabel}
                compact={compact}
                maximized={maximized}
                toggleMaximized={toggleMaximized}
                close={handleClose}
              />
            ) : null}
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
              {renderedKeptPanels.map((entry) => {
                const entryConfig = byKind.get(entry.content.kind);
                if (!entryConfig) return null;
                const isEntryOnScreen = onScreen && activeKeptKey === entry.cacheKey;
                // The page of the desktop client is no part of the fade: it hides as soon as this is false.
                const isEntryActive = visible && isEntryOnScreen;
                return (
                  <div
                    key={entry.cacheKey}
                    className={
                      isEntryOnScreen
                        ? "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                        : "pointer-events-none invisible opacity-0 absolute inset-0 flex flex-col overflow-hidden"
                    }
                    aria-hidden={!isEntryActive || undefined}
                    inert={!isEntryActive || undefined}
                  >
                    <PaneVisibilityProvider visible={isEntryActive}>
                      {entryConfig.render({
                        scopeKey: entry.scopeKey,
                        content: entry.content,
                        visible: isEntryActive,
                        compact,
                        overlay,
                        maximized: isEntryActive ? maximized : false,
                        canGoBack: isEntryActive ? canGoBack : entry.canGoBack,
                        toggleMaximized,
                        showHome: handleShowHome,
                        back: handleBack,
                        close: handleClose,
                      })}
                    </PaneVisibilityProvider>
                  </div>
                );
              })}
              {hasActiveNonKeptContent && scopeKey && content && activeConfig ? (
                <PaneVisibilityProvider visible={onScreen}>
                  {activeConfig.render({
                    scopeKey,
                    content,
                    visible,
                    compact,
                    overlay,
                    maximized,
                    canGoBack,
                    toggleMaximized,
                    showHome: handleShowHome,
                    back: handleBack,
                    close: handleClose,
                  })}
                </PaneVisibilityProvider>
              ) : showHomePanel && scopeKey ? (
                <PaneVisibilityProvider visible={onScreen}>
                  {home.render({
                    scopeKey,
                    compact,
                    overlay,
                    maximized,
                    toggleMaximized,
                    close: handleClose,
                  })}
                </PaneVisibilityProvider>
              ) : null}
            </div>
          </div>
          </PanelPinContext>
        );
      }}
    >
      {children}
    </CompanionSplitLayout>
  );
}
