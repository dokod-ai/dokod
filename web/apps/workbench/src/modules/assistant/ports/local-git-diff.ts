import type { WorkspaceChanges, WorkspaceFileDiff, Computer } from "@dokod/sdk";

/**
 * Read-only Workspace observation port for the local branch Diff drawer.
 * `getComputer`, `changes`, and `diff` never wake or prolong a sandbox;
 * `prepareFiles` is only invoked by an explicit user wake action on a paused
 * cloud Workspace.
 */
export interface LocalGitDiffPort {
  getComputer(computerId: string, signal: AbortSignal): Promise<Computer>;
  changes(computerId: string, path: string, signal: AbortSignal): Promise<WorkspaceChanges>;
  diff(
    computerId: string,
    path: string,
    file: string,
    signal: AbortSignal,
  ): Promise<WorkspaceFileDiff>;
  prepareFiles(computerId: string, signal: AbortSignal): Promise<void>;
}
