import { useCallback, useSyncExternalStore } from "react";
import { subscribe } from "valtio/vanilla";
import { useService } from "@dokod/infra/di";

import { IAgentWorkbench } from "../../agent/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { IAssistantInbox, ILocalGitDiffDrawer, IPullRequestViewerService } from "../contract";
import { resolveEffectiveTaskDrawerThreadId } from "../domain/homeTasksProjection";

/** The task that the user sees next to the main conversation: `null` also while another pane covers it. */
export function useVisibleTaskThreadId(): string | null {
  const workbench = useService(IAgentWorkbench);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const sidebar = useService(ICompanionSidebar);
  const listen = useCallback(
    (onChange: () => void) => {
      const releases = [workbench, inbox, pullRequestViewer, localGitDiff, sidebar].map(({ store }) => subscribe(store, onChange));
      return () => releases.forEach((release) => release());
    },
    [workbench, inbox, pullRequestViewer, localGitDiff, sidebar],
  );
  const read = () =>
    resolveEffectiveTaskDrawerThreadId({
      taskDrawerThreadId: workbench.store.taskDrawerThreadId,
      inboxSelectedId: inbox.store.selectedId,
      prDrawerOpen: Boolean(pullRequestViewer.store.active),
      inboxPreview: inbox.store.preview,
      localDiffOpen: localGitDiff.store.open,
      sidebarScopeKey: sidebar.store.scopeKey,
      sidebarOpen: sidebar.store.open,
    });
  return useSyncExternalStore(listen, read, read);
}
