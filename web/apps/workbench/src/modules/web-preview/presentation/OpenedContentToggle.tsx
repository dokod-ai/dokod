import "./openedContentToggle.css";
import { useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { BrowserPointerLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { openBrowserTab } from "../../browser/application/openPanel";
import { visibleDesktopBrowserTabs } from "../../browser/application/tabs";
import {
  CLOUD_BROWSER_TAB_SIDEBAR_KIND,
  DESKTOP_BROWSER_SIDEBAR_KIND,
  createCloudBrowserTabContent,
  createDesktopBrowserSidebarContent,
  type CloudBrowserTabPayload,
} from "../../browser/contract";
import { desktopBrowserOrbState, groupOrbTasks } from "../../browser/domain/attention";
import { BrowserActivityPreview } from "../../browser/presentation/orb";
import { useCloudBrowserTabs } from "../../browser/presentation/useCloudBrowserTabs";
import { useDesktopBrowserTabs } from "../../browser/presentation/useDesktopBrowserTabs";
import { useOrbProjection } from "../../browser/presentation/useOrbProjection";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { useWorkbenchDetailTrack, useWorkbenchShell } from "../../workbench-shell/presentation";
import { IWebPreview } from "../contract";

/** The tab on screen in a view of the cloud Browser, which may be a popup of the one it opened. */
function shownCloudTabId({ key, payload }: { readonly key: string; readonly payload: unknown }): string {
  return (payload as CloudBrowserTabPayload).shownTabId ?? key;
}

/** Pixel-aligned 16px browser window glyph (rounded frame + top bar, no dots). */
function OpenedWindowIcon() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-4"
    >
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" />
      <path d="M1.75 6.25h12.5" />
    </svg>
  );
}

/** Switches the right side of Home between the tasks and what is open in this conversation: files,
 * pages and the tabs of the browser. Like the orb of the other pages it counts the tasks in the
 * preview, turns amber while one waits for the user, and leads to their tabs first. Without opened
 * content it is hidden but keeps its place. */
export function OpenedContentToggle() {
  const { t } = useDokodI18n();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const sidebar = useService(ICompanionSidebar);
  const previews = useService(IWebPreview);
  const { setRightInspectorOpen } = useWorkbenchShell();
  const { companionSplitOpen } = useWorkbenchDetailTrack();
  const { scopeKey, open, content, panelElementId } = useSnapshot(sidebar.store);
  const { scopes } = useSnapshot(previews.tabs);
  const desktop = useDesktopBrowserTabs();
  const localTabs = visibleDesktopBrowserTabs(desktop);
  const cloudTabs = useCloudBrowserTabs();
  const activity = useOrbProjection();
  const agentTabs = [...activity.attentionItems, ...activity.runningItems];
  const agentState = agentTabs.length > 0 ? desktopBrowserOrbState(activity) : undefined;
  const waiting = agentState === "attention";
  const tasks = groupOrbTasks(activity).length;
  // The number stays while it fades out after the last task.
  const [count, setCount] = useState(tasks);
  if (tasks > 0 && tasks !== count) setCount(tasks);

  const shown = Boolean(scopeKey && open && (!content || content.tabbed));
  const shownTabId = !shown
    ? null
    : content?.kind === CLOUD_BROWSER_TAB_SIDEBAR_KIND
      ? shownCloudTabId(content)
      : content?.kind === DESKTOP_BROWSER_SIDEBAR_KIND
        ? desktop?.activeTabId
        : null;
  const agentTab = agentTabs.find((tab) => tab.tabId === activity.primaryTabId);
  // While a tab waits for the user, the others do not count as the one to see.
  const showsAgentTab = agentTabs.some((tab) => tab.tabId === shownTabId && (!waiting || tab.isHandoff));
  // The activity outlasts the last tab for a moment.
  const target = [...localTabs, ...cloudTabs].some((tab) => tab.tabId === agentTab?.tabId) && !showsAgentTab ? agentTab : undefined;
  const previewsActivity = Boolean(agentState) && (!shown || Boolean(target));

  const label = target
    ? t(target.group === "attention" ? "common.desktopBrowserOrb.attentionSection" : "common.desktopBrowserOrb.runningSection")
    : t(shown ? "common.companionSidebar.backToTasks" : "common.companionSidebar.openedContent");
  const hasContent =
    Boolean(scopeKey && scopes[scopeKey]?.tabs.length) || localTabs.length + cloudTabs.length + activity.totalCount > 0;

  const button = (
    <BareIconButton
      ref={buttonRef}
      aria-label={target?.group === "running" ? `${label} (${tasks})` : label}
      title=""
      aria-expanded={shown}
      aria-controls={panelElementId || undefined}
      data-active={shown ? "true" : undefined}
      disabled={!scopeKey}
      data-agent-state={agentState}
      data-empty={hasContent ? undefined : "true"}
      className={`dokod-opened-toggle relative isolate ${waiting ? "!text-[var(--chroma-amber)]" : ""}`}
      onClick={(event) => {
        if (!scopeKey) return;
        const opener = event.currentTarget;
        const last = sidebar.store.content;
        const openTab = (tab: Parameters<typeof openBrowserTab>[2]) => {
          // Takes the place of the tab that was collapsed, so that Back still leads to what was under it.
          if (!shown && last?.tabbed) sidebar.show(scopeKey, { opener });
          openBrowserTab(sidebar, scopeKey, tab);
        };
        if (target) {
          openTab(target);
          return;
        }
        // A floating sidebar left the rail as it was.
        if (shown && companionSplitOpen) setRightInspectorOpen(true);
        const lastCloudTab =
          last?.kind === CLOUD_BROWSER_TAB_SIDEBAR_KIND
            ? cloudTabs.find((tab) => tab.tabId === shownCloudTabId(last))
            : undefined;
        if (!shown && lastCloudTab && lastCloudTab.tabId !== last?.key) {
          openTab(lastCloudTab);
          return;
        }
        const page = lastCloudTab ?? localTabs[0] ?? cloudTabs[0];
        previews.toggleOpened(scopeKey, {
          opener,
          fallback: !page
            ? null
            : page.cloudContextId
              ? createCloudBrowserTabContent({ tabId: page.tabId, contextId: page.cloudContextId })
              : createDesktopBrowserSidebarContent(),
        });
      }}
    >
      <span aria-hidden className="dokod-opened-window">
        {waiting ? <BrowserPointerLinedIcon size={17} className="size-[17px]" /> : <OpenedWindowIcon />}
      </span>
      <span aria-hidden className="dokod-opened-count">
        {count > 99 ? "99+" : count || null}
      </span>
      <span aria-hidden className="dokod-opened-glow" />
    </BareIconButton>
  );
  return (
    <>
      <QuickTooltip label={label} disabled={previewsActivity}>
        {button}
      </QuickTooltip>
      {previewsActivity ? <BrowserActivityPreview anchor={buttonRef} /> : null}
    </>
  );
}
