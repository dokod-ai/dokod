import { Suspense, type ReactNode } from "react";
import { ensureI18nNamespaces, t } from "../../../i18n";
import { RIGHT_PANEL_TIERS } from "../../../shared/companionLayoutGeometry";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { FallbackErrorBoundary, SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import {
  defineSidebarContentConfig,
  type CompanionSidebarContentConfig,
  type CompanionSidebarHomeConfig,
  type CompanionSidebarTabStripProps,
} from "../../companion-sidebar/contract";
import { PanelWindowControls } from "../../companion-sidebar/presentation/PanelWindowControls";
import {
  ATTACHMENT_SIDEBAR_KIND,
  DRIVE_ITEM_SIDEBAR_KIND,
  IMAGE_URL_SIDEBAR_KIND,
  NEW_TAB_SIDEBAR_KIND,
  WEBSITE_SIDEBAR_KIND,
  type AttachmentSidebarPayload,
  type DriveItemSidebarPayload,
  type ImageUrlSidebarPayload,
  type IWebsiteAnnotations,
  type WebsiteSidebarPayload,
} from "../contract";

const attachmentPreviewPanel = preloadableLazy(
  async () => {
    const [module] = await Promise.all([
      import("./AttachmentPreviewPanel"),
      ensureI18nNamespaces(["drive", "workspaces"]),
    ]);
    return { default: module.AttachmentPreviewPanel };
  },
);
const websitePreviewPanel = preloadableLazy(async () => {
  const [module] = await Promise.all([
    import("./WebsitePreview"),
    ensureI18nNamespaces(["workspaces"]),
  ]);
  return { default: module.WebsitePreviewPanel };
});
const websitePreviewHomePanel = preloadableLazy(async () => {
  const [module] = await Promise.all([
    import("./WebsitePreview"),
    ensureI18nNamespaces(["workspaces"]),
  ]);
  return { default: module.WebsitePreviewHomePanel };
});

const openedTabStrip = preloadableLazy(async () => {
  const [module] = await Promise.all([
    import("./OpenedTabStrip"),
    ensureI18nNamespaces(["workspaces"]),
  ]);
  return { default: module.OpenedTabStrip };
});
const LazyOpenedTabStrip = openedTabStrip.Component;

/**
 * The host's row of opened tabs. The controls at its end belong to the sidebar, so they are there
 * without any tab, and while the tabs or the content below still load or failed to.
 */
export function OpenedTabs(props: CompanionSidebarTabStripProps) {
  return (
    <div className="dokod-desktop-browser-tabbar flex h-8 shrink-0 items-center bg-[var(--background)] pr-2">
      <div className="min-w-0 flex-1">
        <FallbackErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <LazyOpenedTabStrip />
          </Suspense>
        </FallbackErrorBoundary>
      </div>
      <PanelWindowControls {...props} />
    </div>
  );
}

const LazyAttachmentPreviewPanel = attachmentPreviewPanel.Component;
const LazyWebsitePreviewPanel = websitePreviewPanel.Component;
const LazyWebsitePreviewHomePanel = websitePreviewHomePanel.Component;

/** Preloads the Attachment / Document / Image sidebar preview chunk and its i18n namespaces. */
export function preloadAttachmentPreviewPanel(): void {
  void attachmentPreviewPanel.preload().catch(() => undefined);
}

/** Preloads the Website preview sidebar chunk. */
export function preloadWebsitePreviewPanel(): void {
  void websitePreviewPanel.preload().catch(() => undefined);
  void websitePreviewHomePanel.preload().catch(() => undefined);
}

function SidebarLoadingFallback() {
  return <PanelLoadingSkeleton label={t("common.loading.default")} className="p-6" rows={4} />;
}

function AttachmentPreviewBoundary({ children }: { children: ReactNode }) {
  return (
    <SurfaceErrorBoundary messageKey="common.chat.markdown.previewLoadFailed" onRetry={preloadAttachmentPreviewPanel}>
      <Suspense fallback={<SidebarLoadingFallback />}>{children}</Suspense>
    </SurfaceErrorBoundary>
  );
}

/** Declarative sidebar registrations for websites, attachments, image URLs, and preview home. */
export function createWebPreviewSidebarConfigs({
  annotations,
}: {
  annotations: Pick<IWebsiteAnnotations, "cancel">;
}): {
  readonly configs: readonly CompanionSidebarContentConfig[];
  readonly home: CompanionSidebarHomeConfig;
} {
  const cancelAnnotations = () => annotations.cancel();

  const websiteConfig = defineSidebarContentConfig<typeof WEBSITE_SIDEBAR_KIND, WebsiteSidebarPayload>({
    kind: WEBSITE_SIDEBAR_KIND,
    label: () => t("workspaces.preview.layout.websiteWorkspaceAria"),
    handleLabel: () => t("workspaces.preview.layout.websiteSidebarLabel"),
    widthTier: "web-preview",
    minWidth: RIGHT_PANEL_TIERS["web-preview"].minWidth,
    keepMountedWhenCollapsed: true,
    withTabStrip: true,
    onDeactivate: cancelAnnotations,
    render: ({ scopeKey, content, visible, canGoBack, showHome, back }) => (
      <SurfaceErrorBoundary>
        <Suspense fallback={<SidebarLoadingFallback />}>
          <LazyWebsitePreviewPanel
            scopeKey={scopeKey}
            payload={content.payload}
            visible={visible}
            canGoBack={canGoBack}
            onShowHome={showHome}
            onBack={back}
          />
        </Suspense>
      </SurfaceErrorBoundary>
    ),
  });

  const attachmentConfig = defineSidebarContentConfig<typeof ATTACHMENT_SIDEBAR_KIND, AttachmentSidebarPayload>({
    kind: ATTACHMENT_SIDEBAR_KIND,
    label: () => t("workspaces.preview.layout.fileWorkspaceAria"),
    handleLabel: () => t("workspaces.preview.layout.previewSidebarLabel"),
    widthTier: "code-preview",
    minWidth: 440,
    keepMountedWhenCollapsed: true,
    withTabStrip: true,
    onDeactivate: cancelAnnotations,
    render: ({ scopeKey, content, visible, canGoBack, showHome, back }) => (
      <AttachmentPreviewBoundary>
        <LazyAttachmentPreviewPanel
          scopeKey={scopeKey}
          attachment={content.payload}
          visible={visible}
          canGoBack={canGoBack}
          onShowHome={showHome}
          onBack={back}
        />
      </AttachmentPreviewBoundary>
    ),
  });

  const driveItemConfig = defineSidebarContentConfig<typeof DRIVE_ITEM_SIDEBAR_KIND, DriveItemSidebarPayload>({
    kind: DRIVE_ITEM_SIDEBAR_KIND,
    label: () => t("workspaces.preview.layout.fileWorkspaceAria"),
    handleLabel: () => t("workspaces.preview.layout.previewSidebarLabel"),
    widthTier: "code-preview",
    minWidth: 440,
    keepMountedWhenCollapsed: true,
    withTabStrip: true,
    onDeactivate: cancelAnnotations,
    render: ({ scopeKey, content, visible, canGoBack, showHome, back, close }) => (
      <AttachmentPreviewBoundary>
        <LazyAttachmentPreviewPanel
          scopeKey={scopeKey}
          driveItem={content.payload}
          visible={visible}
          canGoBack={canGoBack}
          onShowHome={showHome}
          onBack={back}
          onClose={close}
        />
      </AttachmentPreviewBoundary>
    ),
  });

  const imageUrlConfig = defineSidebarContentConfig<typeof IMAGE_URL_SIDEBAR_KIND, ImageUrlSidebarPayload>({
    kind: IMAGE_URL_SIDEBAR_KIND,
    label: () => t("workspaces.preview.layout.fileWorkspaceAria"),
    handleLabel: () => t("workspaces.preview.layout.previewSidebarLabel"),
    widthTier: "code-preview",
    minWidth: 440,
    keepMountedWhenCollapsed: true,
    withTabStrip: true,
    render: ({ scopeKey, content, visible, canGoBack, showHome, back }) => (
      <AttachmentPreviewBoundary>
        <LazyAttachmentPreviewPanel
          scopeKey={scopeKey}
          imageUrl={content.payload}
          visible={visible}
          canGoBack={canGoBack}
          onShowHome={showHome}
          onBack={back}
        />
      </AttachmentPreviewBoundary>
    ),
  });

  const newTabConfig = defineSidebarContentConfig({
    kind: NEW_TAB_SIDEBAR_KIND,
    label: () => t("workspaces.preview.desktopBrowserNewTabTitle"),
    widthTier: "code-preview",
    minWidth: 440,
    withTabStrip: true,
    render: ({ content }) => (
      <SurfaceErrorBoundary>
        <Suspense fallback={<SidebarLoadingFallback />}>
          <LazyWebsitePreviewHomePanel key={content.key} />
        </Suspense>
      </SurfaceErrorBoundary>
    ),
  });

  const home: CompanionSidebarHomeConfig = {
    label: () => t("workspaces.preview.layout.websiteWorkspaceAria"),
    handleLabel: () => t("workspaces.preview.layout.previewSidebarLabel"),
    widthTier: "code-preview",
    minWidth: 440,
    withTabStrip: true,
    render: () => <SidebarLoadingFallback />,
  };

  return {
    configs: [websiteConfig, attachmentConfig, driveItemConfig, imageUrlConfig, newTabConfig],
    home,
  };
}
