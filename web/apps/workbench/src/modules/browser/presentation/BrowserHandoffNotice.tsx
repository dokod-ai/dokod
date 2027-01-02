import { NoticeBanner } from "../../../shared/NoticeBanner";
import { useEffect, useRef, useState } from "react";

import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";

import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { openBrowserTab } from "../application/openPanel";
import { desktopBrowserTabHost, showsNoticesOf, type BrowserNoticeScope } from "../application/tabs";
import { desktopBrowserBridge, ICloudBrowser, type DesktopBrowserTabSummary } from "../contract";

type HandedBackMessage = "agentNotNotified" | "privateTabClosed";

/**
 * Asks the user for what the Agents need in `tabs`, and takes the answer that it is done. After
 * the user gave a tab back, it also says when the Agent did not learn that, or when the tab
 * closed. The user's next message, which `sentRevision` counts, clears that.
 */
export function BrowserHandoffNotice({
  tabs,
  scope,
  sentRevision,
}: {
  readonly tabs: readonly DesktopBrowserTabSummary[];
  readonly scope: BrowserNoticeScope;
  readonly sentRevision: number;
}) {
  const { t } = useDokodI18n();
  const bridge = desktopBrowserBridge();
  const [handedBack, setHandedBack] = useState<{ readonly message: HandedBackMessage; readonly at: number } | null>(null);
  const newest = useRef({ sentRevision, scope });
  newest.current = { sentRevision, scope };
  const tell = (message: HandedBackMessage | null) =>
    setHandedBack(message && { message, at: newest.current.sentRevision });
  // Covers the control bar over the page of a tab of this computer, too.
  useEffect(
    () =>
      bridge?.onControlHandedBack?.(({ threadId, notifyStatus, tabClosed }) => {
        if (!showsNoticesOf(threadId, newest.current.scope)) return;
        tell(notifyStatus === "unavailable" ? "agentNotNotified" : tabClosed ? "privateTabClosed" : null);
      }),
    [bridge],
  );

  return (
    <>
      {handedBack?.at === sentRevision ? (
        <NoticeBanner className="chat-recovery" tone="warning" role="status">
          <div className="chat-recovery__text">{t(`agent.composer.browserHandoff.${handedBack.message}`)}</div>
        </NoticeBanner>
      ) : null}
      {tabs.map((tab) => (
        <HandedOverTab key={tab.tabId} tab={tab} tell={tell} />
      ))}
    </>
  );
}

function HandedOverTab({
  tab,
  tell,
}: {
  readonly tab: DesktopBrowserTabSummary;
  readonly tell: (message: HandedBackMessage | null) => void;
}) {
  const { t } = useDokodI18n();
  const sidebar = useService(ICompanionSidebar);
  const cloudBrowser = useService(ICloudBrowser);
  const bridge = desktopBrowserBridge();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const handBackCloudTab = async (): Promise<string> => {
    const outcome = await cloudBrowser.handBack(tab.tabId);
    if (outcome === "page_not_responding") return outcome;
    tell(outcome === "not_notified" ? "agentNotNotified" : outcome === "tab_closed" ? "privateTabClosed" : null);
    return "";
  };
  const handBackLocalTab = async (): Promise<string> => {
    const { ok, reason } = await bridge!.handback!(tab.tabId);
    return ok ? "" : (reason ?? "failed");
  };
  const handBack = async () => {
    setBusy(true);
    setProblem("");
    const refused = await (tab.cloudContextId ? handBackCloudTab() : handBackLocalTab()).catch(() => "failed");
    setBusy(false);
    if (refused) {
      setProblem(
        t(
          refused === "page_not_responding"
            ? "workspaces.preview.desktopBrowserHandbackNotRespondingError"
            : "workspaces.preview.cloudBrowser.actionFailed",
        ),
      );
    }
  };

  return (
    <NoticeBanner className="chat-recovery" required data-slot="browser-handoff-notice" tone="warning" role="status">
      <div className="chat-recovery__text">
        <div className="flex flex-wrap gap-x-2">
          <strong className="shrink-0 font-semibold">{t("agent.composer.browserHandoff.needsHelp")}</strong>
          <span className="min-w-0">
            {tab.pageCrashed ? t("agent.composer.browserHandoff.pageCrashed") : tab.handoffReason}
          </span>
        </div>
        <div className="flex flex-wrap gap-x-3 text-[var(--text-secondary)]">
          <span className="min-w-0">{desktopBrowserTabHost(tab.url)}</span>
          {tab.isEphemeral ? <span>{t("agent.composer.browserHandoff.privateTab")}</span> : null}
        </div>
        {problem ? <WorkbenchError layout="compact" className="mt-1" message={problem} /> : null}
      </div>
      <div className="chat-recovery__actions">
        <Button type="button" size="xs" onClick={() => openBrowserTab(sidebar, sidebar.store.scopeKey, tab)}>
          {t("agent.composer.browserHandoff.open")}
        </Button>
        {tab.cloudContextId || bridge?.handback ? (
          <Button type="button" variant="outline" size="xs" disabled={busy} aria-busy={busy} onClick={() => void handBack()}>
            {t("workspaces.preview.desktopBrowserHandbackAction")}
          </Button>
        ) : null}
      </div>
    </NoticeBanner>
  );
}
