import { createElement } from "react";
import {
  defineSidebarContentConfig,
  type CompanionSidebarContentConfig,
  type CompanionSidebarScopeKey,
} from "../../companion-sidebar/contract";
import { SidebarPanelBoundary } from "../../companion-sidebar/presentation/SidebarPanelBoundary";
import { RIGHT_PANEL_TIERS } from "../../../shared/companionLayoutGeometry";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { t as translateStatic } from "../../../i18n";
import {
  SUBTASK_SIDEBAR_KIND,
  createSubTaskSidebarContent,
  type SubTaskSidebarPayload,
} from "../domain/subTaskSidebar";
import { SubTaskSidebarSkeleton } from "./SubTaskSidebarSkeleton";

export { SUBTASK_SIDEBAR_KIND, createSubTaskSidebarContent, type SubTaskSidebarPayload };

const SUBTASK_PANEL_MINIMUM_WIDTH = RIGHT_PANEL_TIERS.conversation.minWidth;

const subTaskSidebarPanel = preloadableLazy(() =>
  import("./SubTaskSidebarPanel").then(({ SubTaskSidebarPanel }) => ({
    default: SubTaskSidebarPanel,
  })),
);

export function preloadSubTaskSidebar() {
  void subTaskSidebarPanel.preload().catch(() => undefined);
}

export function createSubTaskSidebarConfig({
  onOpenSubTask,
}: {
  onOpenSubTask(
    scopeKey: CompanionSidebarScopeKey,
    rootThreadId: string,
    childId: string,
    title?: string,
    agentKey?: string,
    parentTitle?: string,
    readOnly?: boolean,
  ): void;
}): CompanionSidebarContentConfig<typeof SUBTASK_SIDEBAR_KIND, SubTaskSidebarPayload> {
  return defineSidebarContentConfig({
    kind: SUBTASK_SIDEBAR_KIND,
    label: () => translateStatic("agent.conversation.subtask.panelLabel"),
    widthTier: "conversation",
    minWidth: SUBTASK_PANEL_MINIMUM_WIDTH,
    keepMountedWhenCollapsed: false,
    render: ({
      scopeKey,
      content,
      compact,
      maximized,
      canGoBack,
      toggleMaximized,
      back,
      close,
    }) =>
      createElement(
        SidebarPanelBoundary,
        {
          headerClassName: "h-12 border-b border-[var(--border-1)] px-5",
          label: translateStatic("agent.conversation.subtask.panelLabel"),
          compact,
          maximized,
          toggleMaximized,
          close,
          resetKey: content.key,
          fallback: createElement(SubTaskSidebarSkeleton),
          children: createElement(subTaskSidebarPanel.Component, {
            key: `${content.payload.rootThreadId}:${content.payload.childId}`,
            scopeKey,
            rootThreadId: content.payload.rootThreadId,
            childId: content.payload.childId,
            initialTitle: content.payload.title,
            initialAgentKey: content.payload.agentKey,
            compact,
            maximized,
            onToggleMaximized: toggleMaximized,
            parentTitle: content.payload.parentTitle,
            readOnly: content.payload.readOnly,
            onBack: content.payload.nested && canGoBack ? back : undefined,
            onClose: close,
            onOpenSubTask: (
              nextChildId: string,
              title?: string,
              agentKey?: string,
              parentTitle?: string,
            ) =>
              onOpenSubTask(
                scopeKey,
                content.payload.rootThreadId,
                nextChildId,
                title,
                agentKey,
                parentTitle,
                content.payload.readOnly,
              ),
          }),
        },
      ),
  });
}
