import { useEffect, useRef, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { WebIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { createDesktopBrowserSidebarContent, desktopBrowserBridge, type DesktopBrowserTabSummary } from "../../browser/contract";
import {
  StripTab,
  StripTabLabel,
  formatTabTooltipLocation,
} from "../../browser/presentation/BrowserTabStrip";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { useWorkbenchDetailTrack, useWorkbenchShell } from "../../workbench-shell/presentation";
import {
  ATTACHMENT_SIDEBAR_KIND,
  DRIVE_ITEM_SIDEBAR_KIND,
  IWebPreview,
  WEBSITE_SIDEBAR_KIND,
  previewTabKey,
  previewTabKeyOf,
  type PreviewTab,
} from "../contract";
import { shouldSkipBackgroundPreload } from "../../../shared/backgroundPreloadPolicy";
import { buildPreviewOriginUrl } from "../../../shared/chat/previewOriginUrl";
import { observeUserTypingActivity } from "../../../shared/idlePreloadQueue";
import { IDriveItemViewer } from "../../drive/contract";
import { preloadTabFile } from "../application/previewTabPreload";
import { preloadAttachmentPreviewPanel, preloadWebsitePreviewPanel } from "./sidebarConfigs";
import { HtmlFileIcon } from "./HtmlFileIcon";
import { isHtmlFileVisual, resolveFileVisual } from "./fileVisual";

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
  const { companionSplitOpen } = useWorkbenchDetailTrack();
  const { scopeKey, content } = useSnapshot(sidebar.store);
  const { scopes, verifiedMacPaths } = useSnapshot(previews.tabs);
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
          const isHtmlFile = !website && isHtmlFileVisual([tab.name], tab.mimeType);
          let location = "";
          if (website) {
            location = tab.id;
          } else {
            const macPath =
              tab.kind === ATTACHMENT_SIDEBAR_KIND ? verifiedMacPaths[tab.id] : undefined;
            if (macPath) {
              location = macPath;
            } else if (
              tab.kind === DRIVE_ITEM_SIDEBAR_KIND ||
              (tab.kind === ATTACHMENT_SIDEBAR_KIND && tab.canSaveToDrive !== false && !tab.id.includes(":"))
            ) {
              location = buildPreviewOriginUrl({ kind: tab.kind, id: tab.id }, { html: isHtmlFile });
            } else if (tab.name && tab.name !== label) {
              location = tab.name;
            }
          }
          const { Icon, iconClass } = website
            ? { Icon: WebIcon, iconClass: "text-[var(--status-info-strong)]" }
            : resolveFileVisual([tab.name], tab.mimeType);
          return (
            <StripTab
              key={key}
              data-slot="opened-tab"
              data-tab-id={key}
              selected={key === shown}
              title={website ? "" : label}
              detail={location ? <span className="block break-all">{formatTabTooltipLocation(location)}</span> : null}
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
                // In the place of a pinned sidebar the tasks come back, even when the user had collapsed them before.
                if (!sidebar.store.open && companionSplitOpen) setRightInspectorOpen(true);
              }}
              closeLabel={t("common.companionSidebar.closeTab", { name: label })}
            >
              {isHtmlFile ? (
                <HtmlFileIcon aria-hidden size={14} className="shrink-0" />
              ) : (
                <Icon aria-hidden size={14} className={`shrink-0 ${iconClass}`} />
              )}
              <StripTabLabel>{label}</StripTabLabel>
            </StripTab>
          );
        })
      : null,
  };
}
