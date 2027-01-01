import { createContext, useContext, type ReactNode } from "react";
import type { WorkspaceCreateMode } from "./CreateWorkspaceDialog";

export type { WorkspaceCreateMode };

export interface CreateWorkspaceDialogController {
  open(mode: WorkspaceCreateMode): void;
  preload(): void;
}

export interface CreateWorkspaceDialogModalState {
  open: boolean;
  mounted: boolean;
  mode: WorkspaceCreateMode;
}

const CreateWorkspaceDialogContext =
  createContext<CreateWorkspaceDialogController | null>(null);

export function CreateWorkspaceDialogProvider({
  controller,
  children,
}: {
  controller: CreateWorkspaceDialogController;
  children: ReactNode;
}) {
  return (
    <CreateWorkspaceDialogContext.Provider value={controller}>
      {children}
    </CreateWorkspaceDialogContext.Provider>
  );
}

export function useCreateWorkspaceDialog(): CreateWorkspaceDialogController | null {
  return useContext(CreateWorkspaceDialogContext);
}
