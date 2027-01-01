import { memo, startTransition, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import {
  IAgentWorkbench,
  type WorkbenchSurface,
} from "../contract";
import { WorkbenchFrame } from "./WorkbenchFrame";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { PaneVisibilityProvider } from "../../../shared/useVisibleSnapshot";
import {
  ComputersAndAgentsNavigationIcon,
} from "../../../shared/WorkbenchSurfaceIcons";
import type { AssistantRouterAgents } from "../../agent-management/contract";
import { EnvironmentSurface } from "./EnvironmentSurface";

const KEEP_ALIVE_SURFACES = new Set<WorkbenchSurface>([
  "home",
  "computers",
  "workspaces",
  "channels",
  "connectors",
  "assets",
  "usage",
]);

/**
 * Isolates keep-alive surface subtrees from unrelated parent navigation renders.
 * When `active` is false (either staying hidden or just transitioning to hidden),
 * skips invoking fresh render closures while `PaneVisibilityProvider` above still
 * propagates `visible=false` directly to `usePaneVisibility` / `usePaneSnapshot`.
 */
const KeepAliveSurfaceSlot = memo(
  function KeepAliveSurfaceSlot({
    render,
  }: {
    readonly active: boolean;
    readonly render: () => ReactNode;
  }) {
    return <>{render()}</>;
  },
  (_prev, next) => !next.active,
);

export function AgentWorkbench({
  renderAccountMenu,
  home,
  renderAssets,
  renderUsage,
  renderAutomations,
  renderChannels,
  renderConnectors,
  headerCenter,
  headerActions,
  renderHomeHeaderCenter,
  searchBar,
  settingsTrigger,
  onNavigate,
  onPreloadSurface,
  onAskAssistant,
  onOpenAssistantSettings,
  assistantRouterAgents,
  onOpenSearch,
}: {
  renderAccountMenu: (detail: string) => ReactNode;
  home: ReactNode;
  renderUsage?: () => ReactNode;
  renderAssets?: () => ReactNode;
  renderAutomations?: () => ReactNode;
  renderChannels?: () => ReactNode;
  renderConnectors?: () => ReactNode;
  headerCenter?: ReactNode;
  headerActions?: ReactNode;
  renderHomeHeaderCenter?: () => ReactNode;
  searchBar?: ReactNode;
  settingsTrigger?: ReactNode;
  onNavigate?: (surface: WorkbenchSurface) => void;
  onPreloadSurface?: (
    surface: WorkbenchSurface,
    intent?: "hover" | "pointerdown",
  ) => Promise<boolean | void> | boolean | void;
  onOpenAssistantSettings?: () => void;
  onAskAssistant?(prompt: string): void;
  assistantRouterAgents?: AssistantRouterAgents | null;
  /** Opens the global search palette; the host owns it. */
  onOpenSearch?: () => void;
}) {
  const { t } = useDokodI18n();
  const service = useService(IAgentWorkbench),
    state = useSnapshot(service.store);
  const currentSurface = state.surface;
  const prevSurfaceRef = useRef<WorkbenchSurface>(currentSurface);
  useEffect(() => {
    if (currentSurface !== prevSurfaceRef.current) {
      const prevSurface = prevSurfaceRef.current;
      prevSurfaceRef.current = currentSurface;
      const stayedOnUnified =
        (prevSurface === "computers" || prevSurface === "workspaces") &&
        (currentSurface === "computers" || currentSurface === "workspaces");
      if (
        !stayedOnUnified &&
        (prevSurface === "computers" || prevSurface === "workspaces") &&
        currentSurface !== "computers" &&
        service.management.store.focusedAgentKey
      ) {
        service.management.focus(undefined);
      }
    }
  }, [currentSurface, service.management]);
  const computersVisible = currentSurface === "computers" || currentSurface === "workspaces";
  useEffect(() => {
    service.setComputersVisible?.(computersVisible);
    return () => {
      service.setComputersVisible?.(false);
    };
  }, [service, computersVisible]);
  const [mountedSurfaces, setMountedSurfaces] = useState<ReadonlySet<WorkbenchSurface>>(() =>
    KEEP_ALIVE_SURFACES.has(currentSurface) ? new Set([currentSurface]) : new Set(),
  );
  // Defer freezing the outgoing keep-alive surface until after the incoming surface paints,
  // so leaving a heavy surface (Extensions/Drive/Workspaces) never blocks the switch frame.
  const [settledSurface, setSettledSurface] = useState<WorkbenchSurface>(currentSurface);
  useEffect(() => {
    if (settledSurface === currentSurface) return;
    const rafId = window.requestAnimationFrame(() => {
      startTransition(() => {
        setSettledSurface(currentSurface);
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [currentSurface, settledSurface]);
  const isSurfacePaneVisible = (surface: WorkbenchSurface) =>
    currentSurface === surface || settledSurface === surface;
  useEffect(() => {
    if (!KEEP_ALIVE_SURFACES.has(currentSurface)) return;
    setMountedSurfaces((prev) => {
      if (prev.has(currentSurface)) return prev;
      const next = new Set(prev);
      next.add(currentSurface);
      return next;
    });
  }, [currentSurface]);
  const isMounted = (surface: WorkbenchSurface) =>
    currentSurface === surface || mountedSurfaces.has(surface);
  const renderEnvironmentFallback = () => (
    <div className="dokod-page-surface dokod-surface-agents dokod-surface-workspaces h-full min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
      <div className="dokod-grid-page">
        <PageHeader
          variant="editorial"
          icon={<ComputersAndAgentsNavigationIcon size={18} filled />}
          title={t("agent.navigation.labels.unifiedAgentComputers")}
          subtitle={
            <span
              aria-hidden
              className="inline-block h-4 w-64 align-middle animate-pulse rounded-[var(--radius-badge)] bg-[var(--transparency-active)] motion-reduce:animate-none"
            />
          }
          actions={
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-8 w-28 rounded-[var(--radius-control)]" />
            </div>
          }
        />
        <PanelLoadingSkeleton label={t("agent.workbench.loading")} rows={5} />
      </div>
    </div>
  );
  const resolvedHeaderCenter =
    currentSurface === "home" && renderHomeHeaderCenter
      ? renderHomeHeaderCenter()
      : headerCenter;
  return (
    <WorkbenchFrame
      service={service}
      renderAccountMenu={renderAccountMenu}
      onNavigate={onNavigate}
      onPreloadSurface={onPreloadSurface}
      onOpenSearch={onOpenSearch}
      searchBar={searchBar}
      settingsTrigger={settingsTrigger}
      headerCenter={resolvedHeaderCenter}
      headerActions={headerActions}
    >
      {isMounted("home") ? (
        <div
          className="dokod-surface-layer"
          data-surface="home"
          data-active={currentSurface === "home" ? "true" : "false"}
          aria-hidden={currentSurface !== "home" || undefined}
          inert={currentSurface !== "home" || undefined}
        >
          {currentSurface === "home" ? <h1 className="sr-only">{t("agent.workbench.homeSrTitle")}</h1> : null}
          <PaneVisibilityProvider visible={isSurfacePaneVisible("home")} surface="home">
            <SurfaceErrorBoundary wholePage resetKey="home">
              <KeepAliveSurfaceSlot active={currentSurface === "home"} render={() => home} />
            </SurfaceErrorBoundary>
          </PaneVisibilityProvider>
        </div>
      ) : null}
      {isMounted("computers") || isMounted("workspaces") ? (
        <div
          className="dokod-surface-layer"
          data-surface="computers"
          data-unified="true"
          data-active={currentSurface === "computers" || currentSurface === "workspaces" ? "true" : "false"}
          aria-hidden={(currentSurface !== "computers" && currentSurface !== "workspaces") || undefined}
          inert={(currentSurface !== "computers" && currentSurface !== "workspaces") || undefined}
        >
          <PaneVisibilityProvider visible={isSurfacePaneVisible("computers") || isSurfacePaneVisible("workspaces")} surface="computers">
            <SurfaceErrorBoundary wholePage resetKey="unified-agent-computers">
              <KeepAliveSurfaceSlot
                active={currentSurface === "computers" || currentSurface === "workspaces"}
                render={() => (
                  <Suspense fallback={renderEnvironmentFallback()}>
                    <EnvironmentSurface
                      management={service.management}
                      onAskAssistant={onAskAssistant}
                      onOpenAssistantSettings={onOpenAssistantSettings}
                      assistantRouterAgents={assistantRouterAgents}
                    />
                  </Suspense>
                )}
              />
            </SurfaceErrorBoundary>
          </PaneVisibilityProvider>
        </div>
      ) : null}
      {isMounted("channels") && renderChannels ? (
        <div
          className="dokod-surface-layer"
          data-surface="channels"
          data-active={currentSurface === "channels" ? "true" : "false"}
          aria-hidden={currentSurface !== "channels" || undefined}
          inert={currentSurface !== "channels" || undefined}
        >
          <PaneVisibilityProvider visible={isSurfacePaneVisible("channels")} surface="channels">
            <SurfaceErrorBoundary wholePage resetKey="channels">
              <KeepAliveSurfaceSlot active={currentSurface === "channels"} render={renderChannels} />
            </SurfaceErrorBoundary>
          </PaneVisibilityProvider>
        </div>
      ) : null}
      {isMounted("connectors") && renderConnectors ? (
        <div
          className="dokod-surface-layer"
          data-surface="connectors"
          data-active={currentSurface === "connectors" ? "true" : "false"}
          aria-hidden={currentSurface !== "connectors" || undefined}
          inert={currentSurface !== "connectors" || undefined}
        >
          <PaneVisibilityProvider visible={isSurfacePaneVisible("connectors")} surface="connectors">
            <SurfaceErrorBoundary wholePage resetKey="connectors">
              <KeepAliveSurfaceSlot active={currentSurface === "connectors"} render={renderConnectors} />
            </SurfaceErrorBoundary>
          </PaneVisibilityProvider>
        </div>
      ) : null}
      {isMounted("assets") && renderAssets ? (
        <div
          className="dokod-surface-layer"
          data-surface="assets"
          data-active={currentSurface === "assets" ? "true" : "false"}
          aria-hidden={currentSurface !== "assets" || undefined}
          inert={currentSurface !== "assets" || undefined}
        >
          <PaneVisibilityProvider visible={isSurfacePaneVisible("assets")} surface="assets">
            <SurfaceErrorBoundary wholePage resetKey="assets">
              <KeepAliveSurfaceSlot active={currentSurface === "assets"} render={renderAssets} />
            </SurfaceErrorBoundary>
          </PaneVisibilityProvider>
        </div>
      ) : null}
      {isMounted("usage") && renderUsage ? (
        <div
          className="dokod-surface-layer"
          data-surface="usage"
          data-active={currentSurface === "usage" ? "true" : "false"}
          aria-hidden={currentSurface !== "usage" || undefined}
          inert={currentSurface !== "usage" || undefined}
        >
          <PaneVisibilityProvider visible={isSurfacePaneVisible("usage")} surface="usage">
            <SurfaceErrorBoundary wholePage resetKey="usage">
              <KeepAliveSurfaceSlot active={currentSurface === "usage"} render={renderUsage} />
            </SurfaceErrorBoundary>
          </PaneVisibilityProvider>
        </div>
      ) : null}
      {isMounted("automations") && renderAutomations ? (
        <div
          className="dokod-surface-layer"
          data-surface="automations"
          data-active={currentSurface === "automations" ? "true" : "false"}
          aria-hidden={currentSurface !== "automations" || undefined}
          inert={currentSurface !== "automations" || undefined}
        >
          <PaneVisibilityProvider visible={currentSurface === "automations"} surface="automations">
            <SurfaceErrorBoundary wholePage resetKey="automations">
              {renderAutomations()}
            </SurfaceErrorBoundary>
          </PaneVisibilityProvider>
        </div>
      ) : null}
    </WorkbenchFrame>
  );
}
