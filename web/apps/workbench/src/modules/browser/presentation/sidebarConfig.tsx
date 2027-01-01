import { ensureI18nNamespaces, t } from "../../../i18n";
import { RIGHT_PANEL_TIERS } from "../../../shared/companionLayoutGeometry";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { defineSidebarContentConfig } from "../../companion-sidebar/contract";
import { SidebarPanelBoundary } from "../../companion-sidebar/presentation/SidebarPanelBoundary";
import {
  CLOUD_BROWSER_TAB_SIDEBAR_KIND,
  DESKTOP_BROWSER_SIDEBAR_KIND,
  type CloudBrowserTabPayload,
  type DesktopBrowserPanelPayload,
} from "../contract";

const desktopBrowserPanel = preloadableLazy(
  async () => {
    const [module] = await Promise.all([
      import("./DesktopBrowserPanel"),
      ensureI18nNamespaces(["workspaces"]),
    ]);
    return { default: module.DesktopBrowserPanel };
  },
);

const cloudBrowserTabPanel = preloadableLazy(async () => {
  const [module] = await Promise.all([
    import("./CloudBrowserTabPanel"),
    ensureI18nNamespaces(["workspaces"]),
  ]);
  return { default: module.CloudBrowserTabPanel };
});

const LazyCloudBrowserTabPanel = cloudBrowserTabPanel.Component;

export function preloadCloudBrowserTabPanel(): void {
  void cloudBrowserTabPanel.preload().catch(() => undefined);
}

const LazyDesktopBrowserPanel = desktopBrowserPanel.Component;

function preloadDesktopBrowserPanel(): void {
  void desktopBrowserPanel.preload().catch(() => undefined);
}

/** The row of tabs of both browser panels. */
const TAB_ROW = "dokod-desktop-browser-tabbar h-8 px-2";

/**
 * The panel borrows the existing right-hand sidebar: width tiers, drag-to-resize
 * and width memory all come from the host, which is what lets the shell follow a
 * rectangle it never has to compute. The label reuses the preview wording — a
 * browsing surface is another preview pane, not a separate product area.
 */
export function createDesktopBrowserSidebarConfig() {
  return defineSidebarContentConfig<typeof DESKTOP_BROWSER_SIDEBAR_KIND, DesktopBrowserPanelPayload>({
    kind: DESKTOP_BROWSER_SIDEBAR_KIND,
    label: () => t("workspaces.preview.layout.websiteSidebarLabel"),
    handleLabel: () => t("workspaces.preview.layout.websiteSidebarLabel"),
    widthTier: "web-preview",
    minWidth: RIGHT_PANEL_TIERS["web-preview"].minWidth,
    // Collapsing the sidebar hides the native view; it must not reload the page
    // the person was reading.
    keepMountedWhenCollapsed: true,
    render: ({ content, visible, compact, maximized, canGoBack, toggleMaximized, back, close }) => (
      <SidebarPanelBoundary
        headerClassName={TAB_ROW}
        tooltipSide="left"
        label={t("workspaces.preview.layout.websiteSidebarLabel")}
        compact={compact}
        maximized={maximized}
        toggleMaximized={toggleMaximized}
        close={close}
        messageKey="common.chat.markdown.previewLoadFailed"
        onRetry={preloadDesktopBrowserPanel}
        fallback={<PanelLoadingSkeleton label={t("common.loading.default")} className="p-6" rows={4} />}
      >
        <LazyDesktopBrowserPanel
          openUrl={content.payload.url}
          openRequest={content.payload.request}
          visible={visible}
          compact={compact}
          maximized={maximized}
          canGoBackPreview={canGoBack}
          onBackPreview={back}
          toggleMaximized={toggleMaximized}
          close={close}
        />
      </SidebarPanelBoundary>
    ),
  });
}

/**
 * A tab of the cloud Browser, in the desktop client and in any other browser. It is not
 * kept while the sidebar is collapsed or shows something else: that ends its connection.
 */
export function createCloudBrowserTabSidebarConfig() {
  return defineSidebarContentConfig<typeof CLOUD_BROWSER_TAB_SIDEBAR_KIND, CloudBrowserTabPayload>({
    kind: CLOUD_BROWSER_TAB_SIDEBAR_KIND,
    label: () => t("workspaces.preview.layout.websiteSidebarLabel"),
    widthTier: "web-preview",
    minWidth: RIGHT_PANEL_TIERS["web-preview"].minWidth,
    render: ({ content, visible, compact, maximized, canGoBack, toggleMaximized, back, close }) => (
      <SidebarPanelBoundary
        headerClassName={TAB_ROW}
        tooltipSide="left"
        label={t("workspaces.preview.layout.websiteSidebarLabel")}
        compact={compact}
        maximized={maximized}
        toggleMaximized={toggleMaximized}
        close={close}
        messageKey="common.chat.markdown.previewLoadFailed"
        onRetry={preloadCloudBrowserTabPanel}
        fallback={<PanelLoadingSkeleton label={t("common.loading.default")} className="p-6" rows={4} />}
      >
        <LazyCloudBrowserTabPanel
          payload={content.payload}
          visible={visible}
          compact={compact}
          maximized={maximized}
          canGoBack={canGoBack}
          toggleMaximized={toggleMaximized}
          back={back}
          close={close}
        />
      </SidebarPanelBoundary>
    ),
  });
}
