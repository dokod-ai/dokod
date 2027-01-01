import { useService } from "@dokod/infra/di";
import { openBrowserTab } from "../../browser/application/openPanel";
import { moveBrowserStripTab } from "../../browser/application/stripTabOrder";
import { visibleDesktopBrowserTabs } from "../../browser/application/tabs";
import { createDesktopBrowserSidebarContent, desktopBrowserBridge } from "../../browser/contract";
import { BrowserTabStrip } from "../../browser/presentation/BrowserTabStrip";
import { useBrowserTabAgents } from "../../browser/presentation/useBrowserTabAgents";
import { useCloudBrowserTabs } from "../../browser/presentation/useCloudBrowserTabs";
import { useDesktopBrowserTabs } from "../../browser/presentation/useDesktopBrowserTabs";
import { useOrderedBrowserStripTabs } from "../../browser/presentation/useOrderedBrowserStripTabs";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { useOpenedTabs } from "./useOpenedTabs";

/**
 * The row of tabs above a file or page: what the user opened in this conversation, then the
 * browser tabs. The browser panels draw the same row themselves, with the controls of their pages.
 */
export function OpenedTabStrip() {
  const sidebar = useService(ICompanionSidebar);
  const bridge = desktopBrowserBridge();
  const localTabs = visibleDesktopBrowserTabs(useDesktopBrowserTabs());
  const cloudTabs = useCloudBrowserTabs();
  const opened = useOpenedTabs(localTabs[0]);
  const browserTabs = useOrderedBrowserStripTabs(localTabs, cloudTabs);
  const { badgeOf } = useBrowserTabAgents(browserTabs);
  if (opened.tabs.length + browserTabs.length === 0) return null;
  const newLocalTab = bridge?.newTab;
  return (
    <BrowserTabStrip
      before={opened.row}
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
      canClose={(tab) => !tab.cloudContextId && Boolean(bridge?.closeTab)}
      close={(tab) => void bridge?.closeTab?.(tab.tabId)}
      newTab={
        newLocalTab
          ? () =>
              void newLocalTab().then(() => {
                const { scopeKey } = sidebar.store;
                if (scopeKey) sidebar.open(scopeKey, createDesktopBrowserSidebarContent());
              })
          : cloudTabs.length > 0
            ? () => sidebar.showHome()
            : undefined
      }
    />
  );
}
