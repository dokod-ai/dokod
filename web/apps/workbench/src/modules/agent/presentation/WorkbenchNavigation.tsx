import { Fragment, startTransition, Suspense, useContext, useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import { Button } from "@dokod/ui-system/components/button";
import { CpuLinedIcon, GaugeLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import type { WorkbenchSurface } from "../contract";
import {
  NavigationPreloadController,
  type NavigationPreloadIntent,
} from "../domain/navigationPreload";
import {
  defaultNavigationPreferences,
  navigationSurfaceRegion,
  partitionSidebarSurfaces,
  reorderNavigationList,
  type NavigationSurface,
} from "../../settings/contract";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useSlidingIndicator } from "../../../shared/useSlidingIndicator";
import { useWorkbenchShell } from "../../workbench-shell/presentation";
import {
  AgentNavigationIcon,
  AssetsNavigationIcon,
  AutomationsNavigationIcon,
  ChannelsNavigationIcon,
  ComputersAndAgentsNavigationIcon,
  ConnectorsNavigationIcon,
  WorkspaceNavigationIcon,
  type NavigationIconProps,
} from "../../../shared/WorkbenchSurfaceIcons";
import { assistantIdentityProfileStore, resolveAssistantAvatar } from "../../assistant/domain/assistantIdentity";
import { dokoAppearance } from "../../assistant/domain/assistant-avatar/flowAppearance";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { FallbackErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { useDocumentDarkTheme } from "../../../shared/useDocumentDarkTheme";
import { NavigationSession } from "./WorkbenchNavigationSession";
import { desktopUpdaterBridge } from "../../desktop-update/contract";

export { AgentNavigationIcon, type NavigationIconProps };

// Only the Mac app has an updater.
const { Component: DesktopUpdateButton } = preloadableLazy(async () => ({
  default: (await import("../../desktop-update/presentation")).DesktopUpdateButton,
}));

/** The icon each primary-navigation surface wears; the ⌘K palette's actions wear the same ones. */
export const workbenchSurfaceIcons = {
  home: AssistantNavigationIcon,
  automations: AutomationsNavigationIcon,
  assets: AssetsNavigationIcon,
  usage: ({ size, className }: NavigationIconProps) => <GaugeLinedIcon size={size} className={className} />,
  channels: ChannelsNavigationIcon,
  connectors: ConnectorsNavigationIcon,
  computers: ({ size, className }: NavigationIconProps) => (
    <CpuLinedIcon size={size} className={className} />
  ),
  workspaces: WorkspaceNavigationIcon,
} as const;

/** The main glyph of each surface icon, for small rows where the navigation's badges would not fit. */
export const workbenchSurfaceGlyphs: Readonly<Record<keyof typeof workbenchSurfaceIcons, (props: NavigationIconProps) => ReactNode>> = {
  ...workbenchSurfaceIcons,
};

const defaultPrimaryNavigationSurfaces = defaultNavigationPreferences.sidebar;

function AssistantNavigationIcon({
  className,
  size = 18,
}: NavigationIconProps) {
  const { form } = useSnapshot(dokoAppearance);
  const numericSize = typeof size === "number" ? size : Number.parseFloat(String(size)) || 18;
  const profile = useSnapshot(assistantIdentityProfileStore);
  const darkTheme = useDocumentDarkTheme();
  const resolved = resolveAssistantAvatar(form === "classic" ? { presetId: "sky" } : profile, { frontFacing: true, darkTheme });

  return (
    <img
      src={resolved.src}
      alt=""
      aria-hidden="true"
      width={numericSize}
      height={numericSize}
      draggable={false}
      className={className}
      style={{
        width: numericSize,
        height: numericSize,
        objectFit: "contain",
        display: "block",
        flexShrink: 0,
      }}
    />
  );
}

function PrimaryNavigationRailHandle({
  controls,
  collapsed,
  onToggle,
  onSetCollapsed,
}: {
  controls: string;
  collapsed: boolean;
  onToggle: () => void;
  onSetCollapsed: (collapsed: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const dragRef = useRef<{ pointerId: number; anchorX: number; acted: boolean } | null>(null);
  const action = t(
    collapsed ? "assistant.layout.expandRail" : "assistant.layout.collapseRail",
    { label: t("agent.navigation.ariaLabel") },
  );

  return (
    <button
      type="button"
      className="dokod-assistant-rail-handle dokod-primary-rail-handle"
      aria-label={action}
      aria-controls={controls}
      aria-expanded={!collapsed}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={(event) => {
        if (event.detail > 0) event.currentTarget.blur();
        if (event.detail === 0 || !dragRef.current?.acted) {
          playUiSound(collapsed ? "tick" : "off", { volume: 0.72 });
          onToggle();
        }
        dragRef.current = null;
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.stopPropagation();
        if (document.activeElement === event.currentTarget) event.currentTarget.blur();
        dragRef.current = {
          pointerId: event.pointerId,
          anchorX: event.clientX,
          acted: false,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (!drag || drag.acted || drag.pointerId !== event.pointerId) return;
        const deltaX = event.clientX - drag.anchorX;
        if (!collapsed && deltaX <= -20) {
          drag.acted = true;
          playUiSound("off", { volume: 0.72 });
          onSetCollapsed(true);
        } else if (collapsed && deltaX >= 20) {
          drag.acted = true;
          playUiSound("tick", { volume: 0.75 });
          onSetCollapsed(false);
        }
      }}
      onPointerUp={(event) => {
        if (dragRef.current?.pointerId === event.pointerId && !dragRef.current.acted) {
          dragRef.current = null;
        }
      }}
      onLostPointerCapture={() => {
        if (dragRef.current && !dragRef.current.acted) {
          dragRef.current = null;
        }
      }}
    />
  );
}

const HOVER_PRELOAD_DELAY_MS = 200;

export function WorkbenchNavigation({
  surface: requestedSurface,
  surfaces = defaultPrimaryNavigationSurfaces,
  onNavigate,
  onReorderSurfaces,
  onPreloadSurface,
  accountMenu,
  searchTrigger,
  settingsTrigger,
  homeIcon,
}: {
  surface: WorkbenchSurface;
  surfaces?: readonly NavigationSurface[];
  onNavigate(surface: WorkbenchSurface): void;
  onReorderSurfaces?(next: readonly NavigationSurface[]): void;
  /** Preloads an unvisited tab's static assets on hover/focus or module on pointerdown. */
  onPreloadSurface?(
    surface: WorkbenchSurface,
    intent?: NavigationPreloadIntent,
  ): Promise<boolean | void> | boolean | void;
  accountMenu: ReactNode;
  /** Compact global search trigger placed beside the account row (or stacked above it when collapsed). */
  searchTrigger?: ReactNode;
  settingsTrigger?: ReactNode;
  /** Overrides the sidebar home icon when an account persona scope is available. */
  homeIcon?: (props: NavigationIconProps) => ReactNode;
}) {
  const { t } = useDokodI18n();
  const { authenticated, railRef } = useContext(NavigationSession);
  const surface = authenticated ? requestedSurface : "home";
  const navId = useId();
  const { railCollapsed, isCompactViewport, toggleRail, setRailCollapsed } = useWorkbenchShell();
  const visitedSurfacesRef = useRef<Set<WorkbenchSurface> | null>(null);
  if (!visitedSurfacesRef.current) {
    visitedSurfacesRef.current = new Set([surface]);
  }
  visitedSurfacesRef.current.add(surface);
  const activeSurfaceRef = useRef<WorkbenchSurface>(surface);
  activeSurfaceRef.current = surface;
  const preloadControllerRef = useRef<NavigationPreloadController | null>(null);
  const navigateToSurface = (target: WorkbenchSurface) => {
    const alreadyVisited = visitedSurfacesRef.current?.has(target) ?? false;
    visitedSurfacesRef.current?.add(target);
    preloadControllerRef.current?.markVisited(target);
    if (alreadyVisited) {
      onNavigate(target);
    } else {
      startTransition(() => onNavigate(target));
    }
  };
  const preloadCallbackRef = useRef(onPreloadSurface);
  preloadCallbackRef.current = onPreloadSurface;
  const suppressClickRef = useRef(false);
  const [draggingId, setDraggingId] = useState<NavigationSurface | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: NavigationSurface;
    position: "before" | "after";
  } | null>(null);

  const rawSurfaces: NavigationSurface[] = authenticated
    ? (surfaces.length > 0 ? surfaces : defaultPrimaryNavigationSurfaces).filter(
        (id) => id !== "workspaces",
      )
    : ["home"];
  const {
    general: generalSurfaces,
    agent: agentSurfaces,
    tools: toolSurfaces,
  } = partitionSidebarSurfaces(rawSurfaces);
  const visibleSurfaces = [...generalSurfaces, ...agentSurfaces, ...toolSurfaces];
  const effectiveActiveSurface: WorkbenchSurface = surface === "workspaces" ? "computers" : surface;
  const canReorder = Boolean(onReorderSurfaces);
  const canDragSurface = (id: NavigationSurface) => {
    if (!canReorder) return false;
    const region = navigationSurfaceRegion(id);
    if (region === "agent") return agentSurfaces.length > 1;
    if (region === "tools") return toolSurfaces.length > 1;
    return generalSurfaces.length > 1;
  };
  const canDropOnSurface = (from: NavigationSurface, to: NavigationSurface) =>
    from !== to && navigationSurfaceRegion(from) === navigationSurfaceRegion(to);

  const cancelHoverPreload = (target?: WorkbenchSurface) => {
    preloadControllerRef.current?.cancelHover(target);
  };

  // Mount-scoped lifecycle so React StrictMode effect replays install a fresh,
  // non-disposed controller instance instead of reusing a disposed ref.
  useEffect(() => {
    const controller = new NavigationPreloadController(
      activeSurfaceRef.current,
      HOVER_PRELOAD_DELAY_MS,
    );
    for (const visited of visitedSurfacesRef.current ?? []) {
      controller.markVisited(visited);
    }
    preloadControllerRef.current = controller;
    return () => {
      if (preloadControllerRef.current === controller) {
        preloadControllerRef.current = null;
      }
      controller.dispose();
    };
  }, []);

  useEffect(() => {
    preloadControllerRef.current?.setActiveSurface(surface);
  }, [surface]);

  const invokePreload = (target: WorkbenchSurface, intent: NavigationPreloadIntent) =>
    preloadCallbackRef.current?.(target, intent);

  const preloadImmediately = (target: WorkbenchSurface, intent: NavigationPreloadIntent) => {
    if (draggingId || !preloadCallbackRef.current || effectiveActiveSurface === target) {
      return;
    }
    void preloadControllerRef.current?.trigger(target, intent, invokePreload);
  };

  const scheduleHoverPreload = (target: WorkbenchSurface) => {
    if (draggingId || !preloadCallbackRef.current || effectiveActiveSurface === target) {
      return;
    }
    preloadControllerRef.current?.scheduleHover(target, invokePreload);
  };

  const clearDrag = () => {
    setDraggingId(null);
    setDropTarget(null);
  };

  const handleDragStart = (event: DragEvent<HTMLButtonElement>, id: NavigationSurface) => {
    if (!canDragSurface(id)) return;
    cancelHoverPreload();
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", id);
    setDraggingId(id);
    setDropTarget(null);
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>, id: NavigationSurface) => {
    if (!canReorder || !draggingId) return;
    if (!canDropOnSurface(draggingId, id)) {
      if (dropTarget) setDropTarget(null);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const position: "before" | "after" =
      event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    setDropTarget((prev) =>
      prev && prev.id === id && prev.position === position ? prev : { id, position },
    );
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>, id: NavigationSurface) => {
    if (!canReorder || !draggingId || !onReorderSurfaces) return;
    if (!canDropOnSurface(draggingId, id)) {
      clearDrag();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const position: "before" | "after" =
      dropTarget?.id === id
        ? dropTarget.position
        : event.clientY < rect.top + rect.height / 2
          ? "before"
          : "after";
    const next = reorderNavigationList(visibleSurfaces, draggingId, id, position);
    onReorderSurfaces(next);
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 120);
    clearDrag();
  };

  const handleNavDragOver = (event: DragEvent<HTMLElement>) => {
    if (!canReorder || !draggingId) return;
    const region = navigationSurfaceRegion(draggingId);
    if (region !== "agent" && region !== "tools") return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  };

  const handleNavDrop = (event: DragEvent<HTMLElement>) => {
    if (!canReorder || !draggingId || !onReorderSurfaces) return;
    const region = navigationSurfaceRegion(draggingId);
    const regionList =
      region === "agent" ? agentSurfaces : region === "tools" ? toolSurfaces : null;
    if (!regionList) {
      clearDrag();
      return;
    }
    event.preventDefault();
    const last = regionList[regionList.length - 1];
    if (last && last !== draggingId) {
      onReorderSurfaces(reorderNavigationList(visibleSurfaces, draggingId, last, "after"));
    }
    clearDrag();
  };

  const firstToolId = toolSurfaces[0];
  const activeIndicatorKey = effectiveActiveSurface;
  const navIndicator = useSlidingIndicator(
    activeIndicatorKey,
    `${visibleSurfaces.join(",")}|${railCollapsed ? "1" : "0"}`,
  );

  const renderSurfaceItem = (id: NavigationSurface) => {
    const draggable = canDragSurface(id);
    const isUnifiedEntry = id === "computers";
    const Icon =
      id === "home" && homeIcon
        ? homeIcon
        : isUnifiedEntry
          ? ComputersAndAgentsNavigationIcon
          : workbenchSurfaceIcons[id];
    const isActive = effectiveActiveSurface === id;
    const labelKey = isUnifiedEntry ? "agent.navigation.labels.unifiedAgentComputers" : `agent.navigation.labels.${id}`;
    const label = t(labelKey);
    const surfaceLabel = id === "usage" && label === labelKey ? t("common.nav.usage") : label;
    const railLabel = isUnifiedEntry
      ? surfaceLabel
      : id === "automations"
        ? t("agent.navigation.railLabels.automations")
        : id === "connectors"
          ? t("agent.navigation.railLabels.connectors")
          : surfaceLabel;
    const tooltipLabel =
      id === "connectors"
        ? t("agent.navigation.tooltips.connectors")
        : surfaceLabel;
    return (
      <QuickTooltip
        key={id}
        label={tooltipLabel}
        side="right"
        sideOffset={10}
        disabled={Boolean(draggingId) || !railCollapsed}
      >
        <Button
          variant="ghost"
          size="icon"
          draggable={draggable}
          aria-label={surfaceLabel}
          className="dokod-navigation-item"
          data-indicator-key={id}
          data-surface={id}
          aria-pressed={isActive}
          data-dragging={draggingId === id ? "true" : undefined}
          data-drop-position={dropTarget?.id === id ? dropTarget.position : undefined}
          onDragStart={(event) => handleDragStart(event, id)}
          onDragOver={(event) => handleDragOver(event, id)}
          onDrop={(event) => handleDrop(event, id)}
          onDragEnd={clearDrag}
          onMouseEnter={() => scheduleHoverPreload(id)}
          onMouseLeave={() => cancelHoverPreload(id)}
          onFocus={() => preloadImmediately(id, "hover")}
          onPointerDown={() => preloadImmediately(id, "pointerdown")}
          onClick={() => {
            if (suppressClickRef.current) return;
            cancelHoverPreload(id);
            navigateToSurface(id);
          }}
        >
          <span className="dokod-navigation-item__icon" aria-hidden="true">
            <Icon
              aria-hidden="true"
              size={20}
              filled={isActive}
            />
          </span>
          <span
            className="dokod-navigation-item__label"
            aria-hidden={railCollapsed || undefined}
          >
            {railLabel}
          </span>
        </Button>
      </QuickTooltip>
    );
  };

  return (
    <aside
      ref={railRef}
      className="dokod-primary-navigation"
      data-collapsed={railCollapsed ? "true" : undefined}
      data-rail-backdrop="true"
    >
      <div className="dokod-primary-navigation__backdrop" aria-hidden="true" />
      <div className="dokod-window-band" data-band="rail" aria-hidden="true" />
      <nav
        id={navId}
        ref={navIndicator.containerRef}
        aria-label={t("agent.navigation.ariaLabel")}
        className="dokod-navigation-items"
        onDragOver={handleNavDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDropTarget(null);
          }
        }}
        onDrop={handleNavDrop}
      >
        <span
          ref={navIndicator.indicatorRef}
          aria-hidden="true"
          className="dokod-navigation-active-indicator dokod-sliding-indicator"
        />
        {visibleSurfaces.map((id) => (
          <Fragment key={id}>
            {id === firstToolId ? (
              <>
                {generalSurfaces.length > 0 || agentSurfaces.length > 0 ? (
                  <div className="dokod-navigation-spacer" aria-hidden="true" />
                ) : null}
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  className="dokod-navigation-separator"
                />
              </>
            ) : null}
            {renderSurfaceItem(id)}
          </Fragment>
        ))}
      </nav>
      <div className="dokod-navigation-account">
        <div className="dokod-navigation-account-user">{accountMenu}</div>
        {(() => {
          const search = authenticated && searchTrigger;
          const updater = desktopUpdaterBridge();
          if (!search && !settingsTrigger && !updater) return null;
          return (
            <div className="dokod-navigation-account-actions">
              {search}
              {settingsTrigger}
              {updater && (
                <FallbackErrorBoundary fallback={null}>
                  <Suspense fallback={null}><DesktopUpdateButton collapsed={railCollapsed} /></Suspense>
                </FallbackErrorBoundary>
              )}
            </div>
          );
        })()}
      </div>
      {!isCompactViewport ? (
        <PrimaryNavigationRailHandle
          controls={navId}
          collapsed={railCollapsed}
          onToggle={toggleRail}
          onSetCollapsed={setRailCollapsed}
        />
      ) : null}
    </aside>
  );
}
