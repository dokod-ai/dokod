import { useEffect, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import type { BrowserTabTask } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@dokod/ui-system/components/dialog";
import { toast } from "@dokod/ui-system/components/sonner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";

import { useDokodI18n } from "../../../i18n";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { ICloudBrowser, type DesktopBrowserTabSummary } from "../contract";

export function AgentTabCloseDialog({
  tab, canClose, dismiss, closePage, onActionStart,
}: {
  readonly tab: DesktopBrowserTabSummary;
  readonly canClose: boolean;
  readonly dismiss: (cancelled?: boolean) => void;
  readonly closePage: (task?: BrowserTabTask) => void;
  readonly onActionStart?: () => void;
}) {
  const { t } = useDokodI18n();
  const browser = useService(ICloudBrowser);
  const sidebar = useService(ICompanionSidebar);
  const [task, setTask] = useState<BrowserTabTask>();
  const [busy, setBusy] = useState(false);
  const lifetime = useRef<AbortSignal | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    lifetime.current = signal;
    void browser.readTabTask(tab, signal).then(
      (result) => { if (!signal.aborted) setTask(result); },
      () => { if (!signal.aborted) setTask({}); },
    );
    return () => controller.abort();
  }, [browser, tab]);

  const stop = async () => {
    const signal = lifetime.current;
    if (!task?.taskThreadId || busy || !signal || signal.aborted) return;
    onActionStart?.();
    setBusy(true);
    try {
      const outcome = await browser.stopTabTask(tab, task, signal);
      if (signal.aborted) return;
      if (outcome === "stopped") toast.success(t("agent.conversation.taskTrace.stopRequestedToast"));
      else if (outcome === "already_ended") toast(t("agent.conversation.taskTrace.alreadyEndedToast"));
      else toast.error(t("workspaces.preview.desktopBrowserAgentChanged"));
    } catch {
      if (!signal.aborted) toast.error(t("agent.conversation.taskTrace.stopFailed"));
    } finally {
      if (!signal.aborted) dismiss(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) dismiss(true); }}>
      <DialogContent
        className="sm:max-w-[400px]"
        closeLabel={t("common.actions.cancel")}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t("workspaces.preview.desktopBrowserAgentTitle")}</DialogTitle>
          <DialogDescription>{t("workspaces.preview.desktopBrowserAgentQuestion")}</DialogDescription>
        </DialogHeader>
        {(() => {
          const displayedTitle = task?.taskThreadId
            ? task.title || tab.title
            : task
              ? t("workspaces.preview.desktopBrowserAgentUnavailable")
              : tab.title;
          const tooltipLabel = task?.title || displayedTitle;
          return (
            <OverflowTooltip
              label={tooltipLabel}
              alwaysShow={Boolean(tooltipLabel && tooltipLabel !== displayedTitle)}
            >
              <div className="truncate type-small text-text-secondary">
                {displayedTitle}
              </div>
            </OverflowTooltip>
          );
        })()}
        <DialogFooter>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { onActionStart?.(); dismiss(false); sidebar.close(); }}>
            {t("workspaces.preview.desktopBrowserAgentHide")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !canClose || (!!tab.cloudContextId && !task)} onClick={() => { onActionStart?.(); dismiss(false); closePage(task); }}>
            {t("workspaces.preview.desktopBrowserAgentClose")}
          </Button>
          <Button size="sm" variant="destructive" disabled={busy || !task?.taskThreadId} onClick={() => void stop()}>
            {t("common.chat.tool.actions.stopTask")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
