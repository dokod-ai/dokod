import { useEffect, useRef, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { WebIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { openBrowserTab } from "../../browser/application/openPanel";
import { isBlankUserTab } from "../../browser/application/tabs";
import { stripTabKey } from "../../browser/application/stripTabOrder";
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
  IMAGE_URL_SIDEBAR_KIND,
  NEW_TAB_SIDEBAR_KIND,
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
import { useNewTabPage } from "./RecentTabs";
import { HtmlFileIcon } from "./HtmlFileIcon";
import { isHtmlFileVisual, resolveFileVisual } from "./fileVisual";

function websiteLabel(address: string): string {
  const { host, pathname } = new URL(address);
  return pathname === "/" ? host : host + pathname;
}

/** Place previews opened from a blank tab in that slot, including after browser tabs. */
export function useOpenedTabs(browserTabs: readonly DesktopBrowserTabSummary[], active?: DesktopBrowserTabSummary) {
  const { recent, switchToOpenPage } = useNewTabPage(browserTabs, isBlankUserTab(active) ? active?.tabId : undefined);
  const { t } = useDokodI18n();
  const previews = useService(IWebPreview);
  const sidebar = useService(ICompanionSidebar);
  const { setRightInspectorOpen } = useWorkbenchShell();
  const { companionSplitOpen } = useWorkbenchDetailTrack();
  const { scopeKey, content } = useSnapshot(sidebar.store);
  const { scopes, verifiedMacPaths } = useSnapshot(previews.tabs);
  const tabs = scopeKey ? (scopes[scopeKey]?.tabs ?? []) : [];
  const shown = previewTabKeyOf(content);
  const activeKey = active?.url && !active.isEphemeral ? stripTabKey(active) : null;
  useEffect(() => {
    if (!activeKey) return;
    const times = previews.tabs.browserOpenedAt;
    const live = new Set(browserTabs.map(stripTabKey));
    for (const key of Object.keys(times)) {
      if (!live.has(key)) delete times[key];
    }
    times[activeKey] = Date.now();
  }, [activeKey, active?.url, previews]);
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
      if (tab.kind === NEW_TAB_SIDEBAR_KIND || tab.kind === IMAGE_URL_SIDEBAR_KIND) return;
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

  const newTab = () => {
    if (!scopeKey) return;
    const bridge = desktopBrowserBridge();
    if (!bridge?.newTab) {
      previews.newTab(scopeKey);
      return;
    }
    void bridge.newTab().then((id) => {
      if (id) sidebar.open(scopeKey, createDesktopBrowserSidebarContent());
      else previews.newTab(scopeKey);
    }).catch(() => previews.newTab(scopeKey));
  };

  const groups = new Map<string, PreviewTab[]>();
  const browserKeys = browserTabs.map(stripTabKey);
  for (const tab of tabs) {
    const anchor = tab.afterBrowser;
    const group = anchor === undefined || anchor === "start" ? ""
      : browserKeys.includes(anchor) ? anchor : browserKeys.at(-1) ?? "";
    const list = groups.get(group) ?? [];
    list.push(tab);
    groups.set(group, list);
  }
  const order: (PreviewTab | DesktopBrowserTabSummary)[] = [...(groups.get("") ?? [])];
  for (const tab of browserTabs) order.push(tab, ...(groups.get(stripTabKey(tab)) ?? []));

  const selectNeighbor = (key: string, selectBrowser?: (tab: DesktopBrowserTabSummary) => void) => {
    if (!scopeKey) return false;
    const index = order.findIndex((tab) => ("tabId" in tab ? stripTabKey(tab) : previewTabKey(tab)) === key);
    if (index < 0) return false;
    const next = order[index + 1] ?? order[index - 1];
    if (!next) return false;
    if ("tabId" in next) {
      if (selectBrowser) selectBrowser(next);
      else return openBrowserTab(sidebar, scopeKey, next);
    } else {
      previews.openTab(scopeKey, previewTabKey(next));
    }
    return true;
  };

  const rows = new Map<string, ReactNode>();
  if (scopeKey) {
    for (const [anchor, group] of groups) {
      rows.set(anchor, group.map((tab) => {
        const key = previewTabKey(tab);
        const website = tab.kind === WEBSITE_SIDEBAR_KIND;
        const blank = tab.kind === NEW_TAB_SIDEBAR_KIND;
        const label = blank
          ? t("workspaces.preview.desktopBrowserNewTabTitle")
          : website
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
        const { Icon, iconClass } = website || blank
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
              if (key === shown) selectNeighbor(key);
              previews.closeTab(scopeKey, key);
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
      }));
    }
  }
  return { tabs, rows, newTab, selectNeighbor, recent, switchToOpenPage };
}
