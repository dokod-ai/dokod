import { createContext } from "react";

/** The name of a Workspace by its computer ID, once the directory has it. */
export const WorkspaceNameContext = createContext<(computerId: string) => string | undefined>(() => undefined);
