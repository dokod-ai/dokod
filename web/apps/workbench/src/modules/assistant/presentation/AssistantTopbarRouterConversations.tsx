import "./assistantTopbar.css";
import { useCallback, useRef } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { useWorkbenchShell } from "../../workbench-shell/presentation";
import { IAgentWorkbench } from "../../agent/contract";
import { useListedThreads } from "../../agent/presentation";
import {
  IAssistantLastScreenPreview,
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
