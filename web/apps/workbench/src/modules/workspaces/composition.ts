import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import type { AgentWorkbenchService } from "../agent/contract";
import type { IComputerDirectory } from "../computer-directory/contract";
import { WorkspaceLiveThreadsService } from "./application/liveThreadsService";
import { WorkspaceService } from "./application/workspaceService";
import { IWorkspaceCatalog, IWorkspaceLiveThreads } from "./contract";
import { createWebTerminalTransport } from "./infrastructure/web/terminalSocket";
import type { TerminalTransport } from "./ports/terminalTransport";
import type { WorkspacePort } from "./ports/workspacePort";

export { createWebWorkspacePort } from "./infrastructure/web/workspaceHttp";

export function registerWorkspaceServices(
  registry: ServiceRegistry,
  input: {
    directory: IComputerDirectory;
    port: WorkspacePort;
    terminal?: TerminalTransport;
    workbench?: AgentWorkbenchService;
  },
): void {
  const workspaces = new WorkspaceService(
    input.directory,
    input.port,
    input.terminal ?? createWebTerminalTransport(),
  );
  registry.registerInstance(IWorkspaceCatalog, workspaces, { ownership: ServiceOwnership.Owned });
  if (input.workbench) {
    const liveThreads = new WorkspaceLiveThreadsService(input.workbench);
    registry.registerInstance(IWorkspaceLiveThreads, liveThreads, { ownership: ServiceOwnership.Owned });
  }
}
