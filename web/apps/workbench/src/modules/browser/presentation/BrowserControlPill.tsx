import { useEffect, useRef } from "react";

import { ControlBar, type ControlBarActions, type ControlBarPlace } from "@dokod/remote-tab/control-bar";

import { useDokodI18n } from "../../../i18n";
import { isHandedOver } from "../application/tabs";
import type { DesktopBrowserTabSummary } from "../contract";

/** Who controls the tab on screen, and the way to change that, in the bar of the live picture. */
export function BrowserControlPill({
  tab,
  busy,
  problem,
  places,
  ...actions
}: {
  readonly tab: DesktopBrowserTabSummary;
  readonly busy: boolean;
  readonly problem: string;
  /** Where the user put the bar, by tab. */
  readonly places: Map<string, ControlBarPlace>;
} & Readonly<ControlBarActions>) {
  const { t } = useDokodI18n();
  const host = useRef<HTMLDivElement>(null);
  const bar = useRef<ControlBar | null>(null);
  const newest = useRef(actions);
  newest.current = actions;
  useEffect(() => {
    const created = new ControlBar(
      host.current!,
      {
        takeOver: () => newest.current.takeOver(),
        handBack: () => newest.current.handBack(),
        end: () => newest.current.end(),
        dismissProblem: () => newest.current.dismissProblem(),
      },
      places,
    );
    bar.current = created;
    return () => created.dispose();
  }, [places]);
  useEffect(() => {
    const request = !isHandedOver(tab)
      ? ""
      : tab.pageCrashed
        ? t("agent.composer.browserHandoff.pageCrashed")
        : (tab.handoffReason ?? "");
    bar.current?.show(
      { tab: tab.tabId, owner: tab.ownerKind === "none" ? undefined : tab.ownerKind, request, busy, problem },
      {
        agentHolding: t("workspaces.preview.desktopBrowserAgentHolding"),
        humanTakeover: t("workspaces.preview.desktopBrowserHumanTakeover"),
        needsHelp: t("agent.composer.browserHandoff.needsHelp"),
        takeOver: t("workspaces.preview.desktopBrowserTakeoverAction"),
        handBack: t("workspaces.preview.desktopBrowserHandbackAction"),
        end: t(
          tab.isEphemeral
            ? "workspaces.preview.desktopBrowserEndPrivateControlAria"
            : "workspaces.preview.desktopBrowserEndControlAria",
        ),
        dismiss: t("common.actions.close"),
        moveBack: t("workspaces.preview.desktopBrowserControlMoveBack"),
      },
    );
  }, [tab, busy, problem, places, t]);
  return <div ref={host} data-slot="browser-control-pill" />;
}
