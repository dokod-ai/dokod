import { useLayoutEffect, useRef } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { closeCloudTab } from "../../browser/application/closeCloudTab";
import { openBrowserTab } from "../../browser/application/openPanel";
import { moveBrowserStripTab } from "../../browser/application/stripTabOrder";
import { visibleDesktopBrowserTabs } from "../../browser/application/tabs";
import { desktopBrowserBridge, ICloudBrowser } from "../../browser/contract";
import { BrowserTabStrip } from "../../browser/presentation/BrowserTabStrip";
import { useBrowserTabAgents } from "../../browser/presentation/useBrowserTabAgents";
import { useCloudBrowserTabs } from "../../browser/presentation/useCloudBrowserTabs";
import { useDesktopBrowserTabs } from "../../browser/presentation/useDesktopBrowserTabs";
import { useOrderedBrowserStripTabs } from "../../browser/presentation/useOrderedBrowserStripTabs";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { useOpenedTabs } from "./useOpenedTabs";

/** The shared tab row above a preview or a new tab. Browser panels render their own controls. */
export function OpenedTabStrip() {
  const sidebar = useService(ICompanionSidebar);
  const cloudBrowser = useService(ICloudBrowser);
  const bridge = desktopBrowserBridge();
  const localTabs = visibleDesktopBrowserTabs(useDesktopBrowserTabs());
  const cloudTabs = useCloudBrowserTabs();
  const browserTabs = useOrderedBrowserStripTabs(localTabs, cloudTabs);
  const opened = useOpenedTabs(browserTabs);
  const { content, open, openRevision } = useSnapshot(sidebar.store);
  const redirected = useRef<number | null>(null);
  // Home can also be reached from the panel menu or by expanding an empty sidebar.
  useLayoutEffect(() => {
    if (open && !content && redirected.current !== openRevision) {
      redirected.current = openRevision;
      opened.newTab();
    }
  }, [content, open, openRevision, opened.newTab]);
  const { badgeOf } = useBrowserTabAgents(browserTabs);
  return (
    <BrowserTabStrip
      previews={opened.rows}
      tabs={browserTabs}
      selectedId={undefined}
      agentBadgeOf={badgeOf}
      onReorderTabs={(fromTab, toTab) =>
        moveBrowserStripTab(
          fromTab,
          toTab,
          browserTabs,
          bridge?.reorderTabs ? (order) => bridge.reorderTabs?.(order) : undefined,
        )
      }
      select={(tab) => openBrowserTab(sidebar, sidebar.store.scopeKey, tab)}
      canClose={(tab) => Boolean(tab.cloudContextId || bridge?.closeTab)}
      close={(tab, task) => {
        if (tab.cloudContextId) void closeCloudTab(cloudBrowser, tab, task);
        else void bridge?.closeTab?.(tab.tabId);
      }}
      newTab={opened.newTab}
    />
  );
}
