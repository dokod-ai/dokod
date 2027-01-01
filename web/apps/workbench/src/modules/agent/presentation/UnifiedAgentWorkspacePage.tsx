import "./environment.css";
import "./unifiedAgentWorkspacePage.css";
import { Suspense, useCallback } from "react";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { AddIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { ComputersAndAgentsNavigationIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { IComputerDirectory } from "../../computer-directory/contract";
import { ComputersPage } from "../../computers/presentation";
import type {
  AgentManagementService,
  AssistantRouterAgents,
} from "../../agent-management/contract";
import {
  WorkspacesPage,
  preloadCreateWorkspaceDialog,
  useCreateWorkspaceDialog,
} from "../../workspaces/presentation";

/**
 * The "Agents & Computers" page. Composes the ComputersPage and WorkspacesPage sections
 * without duplicating state, dialogs, or header actions.
 */
export function UnifiedAgentWorkspacePage({
  management,
  onAskAssistant,
  onOpenAssistantSettings,
  assistantRouterAgents,
}: {
  management: AgentManagementService;
  onOpenAssistantSettings?: () => void;
  onAskAssistant?(prompt: string): void;
  assistantRouterAgents?: AssistantRouterAgents | null;
}) {
  const { t } = useDokodI18n();
  const globalCreateDialog = useCreateWorkspaceDialog();
  const computerDirectory = usePaneSnapshot(useService(IComputerDirectory).store);

  const hasAnyComputer =
    computerDirectory.directory.computers.length > 0 || computerDirectory.activity.creating ||
    computerDirectory.localMac?.phase === "initializing" || computerDirectory.localMac?.phase === "failed";
  const showHeaderAddComputer =
    Boolean(globalCreateDialog) && (hasAnyComputer || Boolean(computerDirectory.directory.error));

  const preloadAddComputer = useCallback(() => {
    if (globalCreateDialog) {
      globalCreateDialog.preload();
      return;
    }
    void preloadCreateWorkspaceDialog().catch(() => undefined);
  }, [globalCreateDialog]);

  const handleAddComputer = useCallback(() => {
    globalCreateDialog?.open("cloud");
  }, [globalCreateDialog]);

  return (
    <div
      data-testid="unified-agent-workspace-page"
      className="dokod-page-surface dokod-surface-agents dokod-surface-workspaces dokod-surface-unified h-full min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
    >
      <div className="dokod-grid-page">
        <PageHeader
          variant="editorial"
          icon={<ComputersAndAgentsNavigationIcon size={18} filled />}
          title={t("agent.navigation.labels.unifiedAgentComputers")}
          actions={
            showHeaderAddComputer ? (
              <Button
                type="button"
                variant="default"
                data-testid="unified-add-computer-button"
                onPointerEnter={preloadAddComputer}
                onFocus={preloadAddComputer}
                onClick={handleAddComputer}
              >
                <AddIcon aria-hidden size={14} />
                {t("agent.unifiedPage.addComputerAction")}
              </Button>
            ) : undefined
          }
        />

        <div className="dokod-page-content dokod-unified-sections">
          <Suspense fallback={<PanelLoadingSkeleton label={t("agent.workbench.loading")} rows={2} />}>
            <ComputersPage
              management={management}
              onOpenAssistantSettings={onOpenAssistantSettings}
              assistantRouterAgents={assistantRouterAgents}
            >
              {(unifiedAgents) => (
                <WorkspacesPage
                  management={management}
                  onAskAssistant={onAskAssistant}
                  unifiedAgents={unifiedAgents}
                />
              )}
            </ComputersPage>
          </Suspense>
        </div>
      </div>
    </div>
  );
}
