import { useEffect, useState, useSyncExternalStore } from "react";
import { useService } from "@dokod/infra/di";
import { ensureI18nNamespaces } from "../../../i18n";
import {
  isFixedWorkspaceEnabled,
  subscribeFixedWorkspaceEnabled,
} from "../../../shared/chat/fixedWorkspaceSwitch";
import type { PromptFolderSource } from "../../../shared/chat/promptFolders";
import { retryDynamicImport } from "../../../shared/preloadableLazy";
import type { IComputerDirectory } from "../../computer-directory/contract";
import { IWorkspaceCatalog } from "../../workspaces/contract";

const loadFolders = () => import("./fixedWorkspaceFolders");

/** Folders for the composer while the developer switch is on; its code loads only then. */
export function useFixedWorkspaceFolders(
  directory: IComputerDirectory,
): PromptFolderSource | undefined {
  const workspaces = useService(IWorkspaceCatalog);
  const enabled = useSyncExternalStore(
    subscribeFixedWorkspaceEnabled,
    isFixedWorkspaceEnabled,
    isFixedWorkspaceEnabled,
  );
  const [source, setSource] = useState<PromptFolderSource>();
  useEffect(() => {
    if (!enabled) return;
    let disconnect: (() => void) | undefined;
    let ended = false;
    Promise.all([
      retryDynamicImport(loadFolders),
      ensureI18nNamespaces(["assistantSettings"]),
    ]).then(
      ([{ connectFolders }]) => {
        if (!ended) disconnect = connectFolders(workspaces, directory, setSource);
      },
      () => undefined,
    );
    return () => {
      ended = true;
      disconnect?.();
      setSource(undefined);
    };
  }, [directory, enabled, workspaces]);
  return source;
}
