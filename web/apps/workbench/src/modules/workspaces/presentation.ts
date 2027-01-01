import { ensureI18nNamespaces } from "../../i18n";
import { preloadableLazy } from "../../shared/preloadableLazy";

const workspacesPage = preloadableLazy(async () => {
  const [{ WorkspacesPage }] = await Promise.all([
    import("./presentation/WorkspacesPage"),
    ensureI18nNamespaces(["workspaces"]),
  ]);
  return { default: WorkspacesPage };
}, "workspaces");
export const WorkspacesPage = workspacesPage.Component;
export function preloadWorkspacesPage(): Promise<void> {
  return workspacesPage.preload();
}
export { createComputerSidebarConfig } from "./presentation/sidebarConfig";
export { KeepComputersDialogMount } from "./presentation/KeepComputersDialogMount";
export { DetailHeader, workspaceStatusDot } from "./presentation/DetailHeader";
export {
  CreateWorkspaceDialogGate,
  CreateWorkspaceDialogProvider,
  preloadCreateWorkspaceDialog,
  useCreateWorkspaceDialog,
  type CreateWorkspaceDialogController,
  type CreateWorkspaceDialogModalState,
  type WorkspaceCreateMode,
} from "./presentation/CreateWorkspaceDialogGate";
