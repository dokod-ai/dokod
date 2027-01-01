import { subscribe } from "valtio/vanilla";
import type { ICompanionSidebar } from "../../companion-sidebar/contract";
import { workbenchSidebarScopeKey } from "../domain/sidebarScope";

/** The workbench scope owns this selection subscription; it performs no IO. */
export function bindWebsitePreviewContext(
  sidebar: Pick<ICompanionSidebar, "setScope">,
  workbench: { readonly surface: string; readonly assistantThreadId: string },
): () => void {
  const sync = () =>
    sidebar.setScope(
      workbenchSidebarScopeKey({
        surface: workbench.surface,
        assistantThreadId: workbench.assistantThreadId,
      }),
    );
  // Cancel before a delayed render or network continuation can reuse the old view.
  const releaseWorkbench = subscribe(workbench, sync, true);
  sync();
  return () => {
    releaseWorkbench();
    sidebar.setScope(null);
  };
}
