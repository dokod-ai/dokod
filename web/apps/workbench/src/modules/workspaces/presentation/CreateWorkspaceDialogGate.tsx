import { Suspense } from "react";
import { useSnapshot } from "valtio";
import { ensureI18nNamespaces } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import {
  CreateWorkspaceDialogProvider,
  useCreateWorkspaceDialog,
  type CreateWorkspaceDialogController,
  type CreateWorkspaceDialogModalState,
  type WorkspaceCreateMode,
} from "./createWorkspaceDialogContext";

export {
  CreateWorkspaceDialogProvider,
  useCreateWorkspaceDialog,
  type CreateWorkspaceDialogController,
  type CreateWorkspaceDialogModalState,
  type WorkspaceCreateMode,
};

const createWorkspaceDialog = preloadableLazy(async () => {
  const [{ CreateWorkspaceDialogHost }] = await Promise.all([
    import("./CreateWorkspaceDialogHost"),
    ensureI18nNamespaces(["workspaces", "computers"]),
  ]);
  return { default: CreateWorkspaceDialogHost };
});

export function preloadCreateWorkspaceDialog(): Promise<void> {
  return createWorkspaceDialog.preload();
}

/**
 * Global lazy-loaded gate for CreateWorkspaceDialog mounted at the Workbench
 * root so any surface can open the Cloud Computer / local Mac dialog in place
 * without navigating away or bundling the dialog into the shell.
 */
export function CreateWorkspaceDialogGate({
  modalState,
  onOpenChange,
}: {
  modalState: CreateWorkspaceDialogModalState;
  onOpenChange(open: boolean): void;
}) {
  const modal = useSnapshot(modalState);
  if (!modal.mounted) return null;

  return (
    <OverlayErrorBoundary open={modal.open} onDismiss={() => onOpenChange(false)}>
      <Suspense fallback={null}>
        <createWorkspaceDialog.Component
          open={modal.open}
          initialMode={modal.mode}
          onOpenChange={onOpenChange}
        />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
