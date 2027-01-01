import { useContext, useEffect, useMemo } from "react";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { ArrowLeftIcon, CollapseLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { CompanionPanelHeader } from "../../../shared/CompanionPanelHeader";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench } from "../../agent/contract";
import { ComposerAskAssistantContext } from "../../agent/presentation/composerAskAssistantContext";
import {
  computerDirectoryGroups,
  computerTitle,
  IComputerDirectory,
  isCloudComputer,
} from "../../computer-directory/contract";
import { IWorkspaceCatalog, type ComputerSidebarPayload, type WorkspaceTab } from "../contract";
import { ComputerDeleteDialog, useComputerDeletion } from "./ComputerDeleteDialog";
import { ComputerDetailPanel } from "./ComputerDetailPanel";
import { ComputerDiskResizeDialog } from "./ComputerDiskResize";
import { useRunningThreads } from "./useRunningThreads";

/**
 * The computer drawer beside the assistant chat. It shows its computer through
 * the catalog's chat view, so the Computers & Agents page stays where it was.
 */
export function ComputerSidebarPanel({
  payload: { computerId, tab, openedAt },
  overlay,
  canGoBack,
  onTabChange,
  onBack,
  onClose,
}: {
  payload: ComputerSidebarPayload;
  /** The panel covers the chat rather than sitting beside it. */
  overlay: boolean;
  canGoBack: boolean;
  onTabChange(tab: WorkspaceTab): void;
  onBack(): void;
  onClose(options?: { restoreFocus?: boolean }): void;
}) {
  const { t } = useDokodI18n();
  const catalog = useService(IWorkspaceCatalog);
  const view = catalog.chatView;
  const workbench = useService(IAgentWorkbench);
  const computerDirectory = useService(IComputerDirectory);
  const { directory } = usePaneSnapshot(computerDirectory.store);
  const { cloud } = useMemo(() => computerDirectoryGroups(directory.computers), [directory.computers]);
  const askAssistant = useContext(ComposerAskAssistantContext);
  const deletion = useComputerDeletion();
  const running = useRunningThreads(workbench);
  const expandingDisk = usePaneSnapshot(catalog.store).activity.diskResize.computerId === computerId;
  const computer = directory.computers.find((item) => item.computerId === computerId);
  const listed = Boolean(computer);

  useEffect(() => {
    if (!listed) return;
    view.select(computerId);
    view.showTab(tab);
    // Showing a tab reads it once the computer is on screen; the first time, it is not yet.
    if (view.store.detail.computerId !== computerId) view.inspect(computerId);
  }, [view, computerId, tab, openedAt, listed]);

  const close = () => onClose({ restoreFocus: true });

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--background)]" data-testid="computer-sidebar">
      {computer ? (
        <ComputerDetailPanel
          computer={computer}
          displayName={isCloudComputer(computer.kind) ? computerTitle(computer, cloud) : computer.name}
          view={view}
          deleteDisabled={deletion.disabled}
          onSelectTab={onTabChange}
          onDelete={() => deletion.request(computer)}
          onBack={canGoBack ? onBack : undefined}
          onClose={close}
          onAskAssistant={
            askAssistant
              ? (prompt) => {
                  if (overlay) onClose();
                  askAssistant(prompt);
                }
              : undefined
          }
        />
      ) : (
        <>
          <CompanionPanelHeader
            leading={canGoBack ? (
              <QuickTooltip label={t("workspaces.preview.backPreviousTitle")}>
                <BareIconButton aria-label={t("workspaces.preview.backPreviousAria")} title="" onClick={onBack}>
                  <ArrowLeftIcon aria-hidden size={15} />
                </BareIconButton>
              </QuickTooltip>
            ) : undefined}
            title={t("workspaces.common.defaultName")}
            actions={
              <QuickTooltip label={t("common.actions.collapse")}>
                <BareIconButton
                  aria-label={t("workspaces.page.drawerCloseAria", { name: t("workspaces.common.defaultName") })}
                  title=""
                  sound="off"
                  onClick={close}
                >
                  <CollapseLinedIcon aria-hidden size={15} />
                </BareIconButton>
              </QuickTooltip>
            }
          />
          {directory.phase !== "ready" ? (
            <PanelLoadingSkeleton label={t("common.loading.default")} className="p-6" rows={4} />
          ) : (
            <p role="status" className="m-0 p-6 type-small text-[var(--text-secondary)]">
              {t("workspaces.errors.workspaceNotFound")}
            </p>
          )}
        </>
      )}
      {expandingDisk ? <ComputerDiskResizeDialog running={running} /> : null}
      {deletion.target ? (
        <ComputerDeleteDialog
          key={deletion.target.computerId}
          target={deletion.target}
          management={workbench.management}
          onClose={deletion.clear}
          onDeleted={() => {
            deletion.clear();
            if (canGoBack) onBack();
            else onClose();
          }}
        />
      ) : null}
    </div>
  );
}
