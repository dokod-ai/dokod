import { useEffect, useRef, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { WebIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { createDesktopBrowserSidebarContent, desktopBrowserBridge, type DesktopBrowserTabSummary } from "../../browser/contract";
import { StripTab } from "../../browser/presentation/BrowserTabStrip";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { useWorkbenchShell } from "../../workbench-shell/presentation";
import { IWebPreview, WEBSITE_SIDEBAR_KIND, previewTabKey, previewTabKeyOf, type PreviewTab } from "../contract";
import { shouldSkipBackgroundPreload } from "../../../shared/backgroundPreloadPolicy";
import { observeUserTypingActivity } from "../../../shared/idlePreloadQueue";
import { IDriveItemViewer } from "../../drive/contract";
import { preloadTabFile } from "../application/previewTabPreload";
import { preloadAttachmentPreviewPanel, preloadWebsitePreviewPanel } from "./sidebarConfigs";
import { resolveFileVisual } from "./fileVisual";

function websiteLabel(address: string): string {
  const { host, pathname } = new URL(address);
  return pathname === "/" ? host : host + pathname;
}

/**
 * The tabs of the files and pages the user opened in the conversation on screen, for the row of tabs.
 * `next` is the page of the desktop client that follows them in the row, and takes over after the last one.
 */
export function useOpenedTabs(next?: DesktopBrowserTabSummary): {
  readonly tabs: readonly PreviewTab[];
  readonly row: ReactNode;
} {
  const { t } = useDokodI18n();
  const previews = useService(IWebPreview);
  const sidebar = useService(ICompanionSidebar);
  const { setRightInspectorOpen } = useWorkbenchShell();
  const { scopeKey, content } = useSnapshot(sidebar.store);
  const { scopes } = useSnapshot(previews.tabs);
  const tabs = scopeKey ? (scopes[scopeKey]?.tabs ?? []) : [];
  const shown = previewTabKeyOf(content);
  const drive = useService(IDriveItemViewer);
  const typing = useRef<ReturnType<typeof observeUserTypingActivity> | null>(null);
  useEffect(() => {
    const tracker = observeUserTypingActivity();
    typing.current = tracker;
    return () => tracker.dispose();
  }, []);
  const hover = useRef<(() => void) | null>(null);
  const cancelHover = () => {
    hover.current?.();
    hover.current = null;
  };
  useEffect(() => cancelHover, [scopeKey, shown]);
  const schedule = (key: string) => {
    cancelHover();
    if (!scopeKey || key === shown || shouldSkipBackgroundPreload()) return;
    const preparation = new AbortController();
    const timer = window.setTimeout(() => {
      if (document.hidden || typing.current?.getDeferDelayMs() || !sidebar.isOpenFor(scopeKey)) return;
      const tab = previews.tabs.scopes[scopeKey]?.tabs.find(item => previewTabKey(item) === key);
      if (!tab || previewTabKeyOf(sidebar.store.content) === key) return;
      if (tab.kind === WEBSITE_SIDEBAR_KIND) {
        preloadWebsitePreviewPanel();
        return;
      }
      preloadAttachmentPreviewPanel();
      void preloadTabFile(previews, drive, tab, scopeKey, preparation.signal).catch(() => {});
    }, 120);
    hover.current = () => {
      window.clearTimeout(timer);
      preparation.abort();
    };
  };
  return {
    tabs,
    row: scopeKey
      ? tabs.map((tab) => {
          const key = previewTabKey(tab);
          const website = tab.kind === WEBSITE_SIDEBAR_KIND;
          const label = website
            ? websiteLabel(tab.id)
            : tab.title || tab.name || t("workspaces.preview.attachmentFallbackName");
          const detail = website ? tab.id : tab.title && tab.name;
          const Icon = website ? WebIcon : resolveFileVisual([tab.name], tab.mimeType).Icon;
          return (
            <StripTab
              key={key}
              data-slot="opened-tab"
              data-tab-id={key}
              selected={key === shown}
              title={website ? "" : label}
              detail={detail ? <span className="truncate">{detail}</span> : null}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse" && !event.buttons) schedule(key);
              }}
              onPointerLeave={cancelHover}
              onPointerCancel={cancelHover}
              onPointerDown={cancelHover}
              onSelect={() => previews.openTab(scopeKey, key)}
              onClose={() => {
                if (next && key === shown && tabs.length === 1) void desktopBrowserBridge()?.selectTab?.(next.tabId);
                previews.closeTab(scopeKey, key, next ? createDesktopBrowserSidebarContent() : null);
                // The tasks come back even when the user had collapsed them before.
                if (!sidebar.store.open) setRightInspectorOpen(true);
              }}
              closeLabel={t("common.companionSidebar.closeTab", { name: label })}
            >
              <Icon aria-hidden size={14} className="shrink-0" />
              <span className="truncate">{label}</span>
            </StripTab>
          );
        })
      : null,
  };
}
