import { IDriveSaves } from "../../drive/contract";
import { useEffect, useMemo, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { Toaster } from "@dokod/ui-system/components/sonner";
import { PageHeaderTrailing } from "@dokod/ui-system/components/page-header";
import { SearchIcon } from "@dokod/ui-system/icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { desktopWindowChromeBridge } from "../../desktop-window/contract";
import { VoiceCall, useTopbarVoiceCall } from "../../voice-call/presentation";
import type { AgentWorkbenchService, WorkbenchSurface } from "../contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { CompanionSidebarHost } from "../../companion-sidebar/presentation";
import { IWebsiteAnnotations } from "../../web-preview/contract";
import { OpenedContentToggle, OpenedTabs, createWebPreviewSidebarConfigs } from "../../web-preview/presentation";
import { createComputerSidebarConfig } from "../../workspaces/presentation";
import {
  createDesktopBrowserSidebarContent,
  desktopBrowserBridge,
} from "../../browser/contract";
import {
  DesktopBrowserOrb,
  createCloudBrowserTabSidebarConfig,
  createDesktopBrowserSidebarConfig,
  useDesktopBrowserOrbActive,
} from "../../browser/presentation";
import {
  blankLinkIntent,
  openDesktopBrowserPanel,
  opensInSystemBrowser,
  watchDesktopDownloads,
} from "../../browser/application/openPanel";
import { ISettings, mergeVisibleSidebarOrder } from "../../settings/contract";
import type { ListedThreads } from "../domain/listedThreads";
import { useListedThreads } from "./useListedThreads";
import { WorkbenchNavigation, type NavigationIconProps } from "./WorkbenchNavigation";
import { CompactPersonaAvatar } from "../../assistant/presentation/CompactPersonaAvatar";
import { createSubTaskSidebarConfig, createSubTaskSidebarContent } from "./SubTaskSidebarConfig";
import {
  WorkbenchLayout,
  useWorkbenchDetailTrack,
  useWorkbenchShell,
} from "../../workbench-shell/presentation";

function SidebarAssistantIcon({ className, size = 20 }: NavigationIconProps) {
  const numericSize = typeof size === "number" ? size : Number.parseFloat(String(size)) || 20;
  return <CompactPersonaAvatar size={numericSize} className={className} />;
}

function FallbackSidebarSearchTrigger({
  label,
  onClick,
}: {
  label: string;
  onClick?: () => void;
}) {
  const { railCollapsed } = useWorkbenchShell();
  return (
    <QuickTooltip
      side={railCollapsed ? "right" : "top"}
      sideOffset={railCollapsed ? 10 : 8}
      label={label}
    >
      <button
        type="button"
        aria-label={label}
        className="dokod-topbar-search-trigger"
        onClick={() => onClick?.()}
      >
        <SearchIcon aria-hidden size={17} className="dokod-topbar-search-icon" />
      </button>
    </QuickTooltip>
  );
}

/** The Threads whose Agent has nothing to do now. */
function listIdleThreadIds({ byId }: ListedThreads): readonly string[] {
  return [...byId.values()]
    .filter(({ currentRunState }) => !["pending", "running", "cancel_requested"].includes(currentRunState ?? ""))
    .map(({ id }) => id);
}

/** Follows the task lists on its own, so that a Run that starts or ends does not render the whole frame. */
function HomeOpenedContentToggle() {
  return <OpenedContentToggle idleThreadIds={useListedThreads(listIdleThreadIds, true)} />;
}

/** The browser activity in the title row of the page on screen; pages kept alive behind it show none. */
function PageBrowserOrb() {
  return usePaneVisibility() ? <DesktopBrowserOrb /> : null;
}

/** Geometry and temporary panel visibility are presentation concerns. */
export function WorkbenchFrame({
  service,
  renderAccountMenu,
  onNavigate,
  onPreloadSurface,
  onOpenSearch,
  searchBar,
  settingsTrigger,
  headerCenter,
  headerActions,
  children,
}: {
  service: AgentWorkbenchService;
  renderAccountMenu: (detail: string) => ReactNode;
  onNavigate?: (surface: WorkbenchSurface) => void;
  onPreloadSurface?: (
    surface: WorkbenchSurface,
    intent?: "hover" | "pointerdown",
  ) => Promise<boolean | void> | boolean | void;
  /** Opens the global search palette (fallback when no custom searchBar is supplied). */
  onOpenSearch?: () => void;
  /** Custom global search trigger rendered in the left navigation footer beside the account row. */
  searchBar?: ReactNode;
  settingsTrigger?: ReactNode;
  /** Optional content rendered on the leading side of the main topbar (e.g. Assistant thread tabs). */
  headerCenter?: ReactNode;
  /** Optional trailing actions rendered after headerCenter when not docked inside a side rail. */
  headerActions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const sidebar = useService(ICompanionSidebar);
  const sidebarState = useSnapshot(sidebar.store);
  const annotations = useService(IWebsiteAnnotations);
  const settings = useService(ISettings);
  const settingsState = useSnapshot(settings.store);
  const state = useSnapshot(service.store);
  const sidebarSurfaces = settingsState.preferences.navigation.sidebar;
  const home = state.surface === "home";
  const sidebarOpen = Boolean(sidebarState.scopeKey && sidebarState.open);
  const { rightRailDocked, activeDetailDrawerWidth } = useWorkbenchDetailTrack();
  const browserOrbActive = useDesktopBrowserOrbActive();
  // On Home the entry to the opened content tells of it.
  const showTopbarBrowserOrb = browserOrbActive && !home;
  const showTopbarVoiceCall = useTopbarVoiceCall({
    inRail: home && rightRailDocked === true && activeDetailDrawerWidth <= 0,
    // Null until Home knows whether its rail fits.
    withEntry: home && rightRailDocked !== null,
  });
  // A call keeps its row: its controls stay in reach while the page scrolls. A desktop window has the row on every page.
  const hasTopbar =
    home || Boolean(headerCenter) || Boolean(headerActions) || showTopbarVoiceCall || Boolean(desktopWindowChromeBridge());
  // Without a row, the browser activity joins the page's title row: one that comes and goes would move the title.
  const pageStatus = useMemo(
    () => (showTopbarBrowserOrb && !hasTopbar ? <PageBrowserOrb /> : null),
    [hasTopbar, showTopbarBrowserOrb],
  );
  const { sidebarRegistry, sidebarHome } = useMemo(() => {
    const webPreview = createWebPreviewSidebarConfigs({ annotations });
    const subTaskConfig = createSubTaskSidebarConfig({
      onOpenSubTask: (scopeKey, rootThreadId, childId, title, agentKey, parentTitle, readOnly) => {
        if (!rootThreadId || !childId) return;
        sidebar.open(
          scopeKey,
          createSubTaskSidebarContent(rootThreadId, childId, title, agentKey, {
            title: parentTitle,
            nested: true,
            readOnly,
          }),
        );
      },
    });
    // Only a desktop client can host the tabs of this computer: in a browser there
    // is nothing behind the rectangle, so the entry must not exist at all.
    const desktopBrowser = desktopBrowserBridge()
      ? [createDesktopBrowserSidebarConfig()]
      : [];
    return {
      sidebarRegistry: [
        ...webPreview.configs,
        subTaskConfig,
        createComputerSidebarConfig(sidebar),
        createCloudBrowserTabSidebarConfig(),
        ...desktopBrowser,
      ],
      sidebarHome: webPreview.home,
    };
  }, [annotations, sidebar]);
  // The shell's menu entry asks for the panel; only the page knows where it is.
  useEffect(() => {
    return desktopBrowserBridge()?.onOpenRequested(() => {
      const scopeKey = sidebar.store.scopeKey;
      if (!scopeKey) return;
      sidebar.open(scopeKey, createDesktopBrowserSidebarContent());
    });
  }, [sidebar]);
  const saves = useService(IDriveSaves);
  useEffect(() => watchDesktopDownloads(sidebar, saves), [sidebar, saves]);
  // An anchor opens itself: `target="_blank"` never reaches an onClick. One
  // listener for the whole workbench turns the links a panel can host into panel
  // requests; every other link keeps the browser's own default.
  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      // A new window or a tab is what the modifiers ask for, and a click another
      // handler already claimed is not ours to take.
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest('a[target="_blank"][href]');
      if (!anchor) return;
      const intent = blankLinkIntent(anchor.getAttribute("href"), {
        external: opensInSystemBrowser(anchor),
        download: anchor.hasAttribute("download"),
      });
      // Authorization runs in the system browser: the account the person
      // already has there is the one the provider is about to ask about. So does
      // a dialog's link, which the panel could only show behind the backdrop.
      if (intent === "external") {
        event.preventDefault();
        window.open((anchor as HTMLAnchorElement).href, "_blank", "noopener,noreferrer");
        return;
      }
      if (
        intent === "panel" &&
        openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, (anchor as HTMLAnchorElement).href)
      ) {
        event.preventDefault();
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [sidebar]);
  const searchLabel = t("agent.navigation.globalSearchLabel");
  const searchAction = searchBar ?? (
    <FallbackSidebarSearchTrigger
      label={searchLabel}
      onClick={onOpenSearch}
    />
  );
  return (
    <>
      <WorkbenchLayout
        isHomeSurface={home}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || isImeKeyboardEvent(event)) return;
          const target = event.target as HTMLElement | null;
          if (
            target &&
            (target.isContentEditable ||
              target.closest(
                'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], .xterm, [role="dialog"], [role="menu"], [role="listbox"]',
              ))
          )
            return;
          if (sidebarOpen) {
            if (document.querySelector('[data-companion-maximized="true"]')) return;
            event.preventDefault();
            sidebar.close({ restoreFocus: true });
          }
        }}
        header={
          hasTopbar &&
          (home || headerCenter || headerActions || showTopbarVoiceCall || showTopbarBrowserOrb) ? (
            <header className="dokod-topbar">
              {headerCenter ? (
                <div className="dokod-topbar-center">{headerCenter}</div>
              ) : null}
              {home || headerActions || showTopbarVoiceCall || showTopbarBrowserOrb ? (
                <div className="dokod-topbar-actions">
                  {headerActions}
                  {showTopbarVoiceCall ? <VoiceCall placement="topbar" /> : null}
                  {showTopbarBrowserOrb ? <DesktopBrowserOrb /> : null}
                  {home ? <HomeOpenedContentToggle /> : null}
                </div>
              ) : null}
            </header>
          ) : null
        }
        navigation={
          <WorkbenchNavigation
            surface={state.surface}
            surfaces={sidebarSurfaces}
            onReorderSurfaces={(nextSidebar) => {
              const preserved = mergeVisibleSidebarOrder(
                settings.store.preferences.navigation.sidebar,
                nextSidebar,
              );
              settings.update("navigation", {
                sidebar: preserved,
                accountMenu: [...settings.store.preferences.navigation.accountMenu],
              });
            }}
            onNavigate={(surface) => {
              service.navigate(surface);
              onNavigate?.(surface);
            }}
            onPreloadSurface={onPreloadSurface}
            accountMenu={renderAccountMenu(
              state.realtime === "ready"
                ? t("agent.navigation.realtimeConnected")
                : t("agent.navigation.realtimeDisconnected"),
            )}
            searchTrigger={searchAction}
            settingsTrigger={settingsTrigger}
            homeIcon={SidebarAssistantIcon}
          />
        }
      >
        <div className={`dokod-workbench-surface${home ? " is-home" : ""}`}>
          <CompanionSidebarHost registry={sidebarRegistry} home={sidebarHome} tabStrip={OpenedTabs}>
            <div className="relative flex h-full min-h-0 min-w-0 flex-1">
              <div className="dokod-workbench-base" data-surface-stage="true">
                <main
                  className="dokod-workbench-main relative"
                  aria-label={home ? t("agent.navigation.workThreadAria") : undefined}
                >
                  <PageHeaderTrailing.Provider value={pageStatus}>{children}</PageHeaderTrailing.Provider>
                </main>
              </div>
            </div>
          </CompanionSidebarHost>
        </div>
      </WorkbenchLayout>
      <Toaster offset={{ top: 60 }} mobileOffset={{ top: 56 }} />
    </>
  );
}
