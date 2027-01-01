export type TaskWorkspaceLocation = "local" | "cloud";

export interface TaskWorkspaceEnvironment {
  readonly location: TaskWorkspaceLocation;
  readonly workspaceName?: string;
}

export interface WorkspaceEnvironmentSource {
  readonly computerId: string;
  readonly name?: string;
  readonly kind: string;
}

export function classifyWorkspaceLocation(
  kind: string | undefined,
): TaskWorkspaceLocation | undefined {
  if (kind === "local") return "local";
  if (kind === "cloud") return "cloud";
  return undefined;
}

/**
 * Only show local/cloud execution environment indicators when the current account
 * has BOTH at least one local computer (`kind === "local"`) and at least one
 * Cloud Computer (`kind === "cloud"`).
 */
export function hasMixedWorkspaceEnvironments(
  workspaces: Iterable<Pick<WorkspaceEnvironmentSource, "kind">>,
): boolean {
  let hasLocal = false;
  let hasCloud = false;
  for (const workspace of workspaces) {
    const location = classifyWorkspaceLocation(workspace.kind);
    if (location === "local") {
      hasLocal = true;
    } else if (location === "cloud") {
      hasCloud = true;
    }
    if (hasLocal && hasCloud) return true;
  }
  return false;
}

export function resolveTaskWorkspaceEnvironment(input: {
  readonly workspaceComputerId?: string;
  readonly computerById: ReadonlyMap<string, WorkspaceEnvironmentSource>;
  readonly fallbackWorkspaceName?: string;
}): TaskWorkspaceEnvironment | undefined {
  const computerId = input.workspaceComputerId?.trim();
  if (!computerId) return undefined;
  const workspace = input.computerById.get(computerId);
  if (!workspace) return undefined;
  const location = classifyWorkspaceLocation(workspace.kind);
  if (!location) return undefined;
  const workspaceName =
    workspace.name?.trim() || input.fallbackWorkspaceName?.trim() || undefined;
  return workspaceName ? { location, workspaceName } : { location };
}
