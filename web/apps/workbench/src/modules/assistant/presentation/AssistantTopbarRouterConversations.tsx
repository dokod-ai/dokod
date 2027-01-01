import "./assistantTopbar.css";
import { useCallback, useRef } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { CloseIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useWorkbenchShell } from "../../workbench-shell/presentation";
import { ISettings } from "../../settings/contract";
import {
  IAgentWorkbench,
} from "../../agent/contract";
import { useListedThreads } from "../../agent/presentation";
import {
  IAssistantLastScreenPreview,
  IAssistantMatters,
  IAssistantService,
  IRouterConversations,
} from "../contract";
import { resolveRouterTabActivities } from "../domain/routerTabActivity";
import { RouterConversationTabBar } from "./RouterConversationTabBar";
import type { TabFit } from "./useFittingTabs";

/** Each tab displays activity for its own Router conversation and its delegated Task handoffs. */
export function AssistantTopbarRouterConversations() {
  const { t } = useDokodI18n();
  const { registerTopbarPinHubSlot } = useWorkbenchShell();
  const service = useService(IAssistantService);
  const lastScreenPreview = useService(IAssistantLastScreenPreview);
  const { agent, homeReady, routerViews, selectedRouterConversationId } = useSnapshot(
    service.store,
  );
  const tabs = useSnapshot(useService(IRouterConversations).store);
  const previewState = useSnapshot(lastScreenPreview.store);
  const mattersEnabled = useSnapshot(useService(ISettings).store).preferences.mattersEnabled;
  const matters = useService(IAssistantMatters);
  const selectedMatterId = useSnapshot(matters.store).selectedMatterId;
  // An open Matter takes the place of the tab bar.
  const lastTabFitRef = useRef<TabFit | null>(null);
  const selectedHandoffs = useSnapshot(service.handoffs.store).handoffs;
  const workbench = useService(IAgentWorkbench);
  const computers = useSnapshot(workbench.computers.store);
  const activity = useListedThreads(
    useCallback(
      (listed) => resolveRouterTabActivities(
        { agent, routerViews, selectedRouterConversationId }, tabs, listed,
        computers.directory, selectedHandoffs,
      ),
      [agent, computers.directory, routerViews, selectedHandoffs, selectedRouterConversationId, tabs],
    ),
    true,
  );

  if (!homeReady) {
    if (previewState.status === "preview" && previewState.preview) {
      if (previewState.preview.isMain) {
        return <div className="dokod-router-conversation-bar" data-readonly-preview="true" />;
      }
      const previewTitle =
        previewState.preview.title.trim() ||
        t("assistant.routerConversations.untitled");
      return (
        <div className="dokod-router-conversation-bar" data-readonly-preview="true">
          <div className="dokod-router-conversation-bar__tabs">
            <div
              className="dokod-router-conversation-tab"
              data-active="true"
              data-default="true"
              data-preview="true"
              aria-disabled="true"
            >
              <span className="dokod-router-conversation-tab__trigger dokod-router-conversation-tab__trigger--preview">
                <span className="dokod-router-conversation-tab__title">
                  {previewTitle}
                </span>
              </span>
            </div>
          </div>
        </div>
      );
    }
    return <div className="dokod-router-conversation-bar" aria-hidden="true" />;
  }
  const isMainRouterActive =
    Boolean(agent?.mainRouterConversationId) &&
    (selectedRouterConversationId === agent?.mainRouterConversationId ||
      (!selectedRouterConversationId && tabs.activeTabId === agent?.mainRouterConversationId));
  if (mattersEnabled && selectedMatterId && isMainRouterActive) {
    const matterTitle =
      matters.controller?.findSummary(selectedMatterId)?.title ||
      t("assistant.matters.untitled");
    const exitLabel = t("assistant.matters.allMessages");
    return (
      <div className="dokod-matter-focus-topbar" role="region" aria-label={matterTitle}>
        <span className="dokod-matter-focus-topbar__spacer" aria-hidden="true" />
        <h2 className="dokod-matter-focus-topbar__title" title={matterTitle}>
          {matterTitle}
        </h2>
        <QuickTooltip
          side="bottom"
          label={
            <span className="inline-flex items-center gap-1.5">
              <span>{exitLabel}</span>
              <kbd className="rounded border border-[color-mix(in_srgb,var(--tooltip-pill-fg)_22%,transparent)] bg-[color-mix(in_srgb,var(--tooltip-pill-fg)_12%,transparent)] px-1 font-mono text-[10px] leading-4 text-[color-mix(in_srgb,var(--tooltip-pill-fg)_82%,transparent)]">
                Esc
              </kbd>
            </span>
          }
        >
          <BareIconButton
            type="button"
            className="dokod-matter-focus-topbar__close size-7 rounded-full bg-[var(--transparency-block)] text-[var(--text-secondary)] hover:bg-[var(--transparency-active)]"
            aria-label={exitLabel}
            title=""
            onClick={() => matters.exitMatter()}
          >
            <CloseIcon className="size-[15px]" aria-hidden />
          </BareIconButton>
        </QuickTooltip>
      </div>
    );
  }
  return (
    <>
      <RouterConversationTabBar activityByTabId={activity} lastFitRef={lastTabFitRef} />
      <div
        ref={registerTopbarPinHubSlot}
        className="dokod-topbar-pin-hub-slot"
        data-testid="topbar-pin-hub-slot"
      />
    </>
  );
}
