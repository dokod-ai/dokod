import type { DokodClient, WorkRegion } from "@dokod/sdk";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import type { LocalMacBridge } from "./application/localMac";
import { ComputerDirectoryService } from "./application/computerDirectoryService";
import { IComputerDirectory } from "./contract";
import { createWebComputerDirectoryPort } from "./infrastructure/web/computerHttp";

/** Registers the account's computer directory; capability scopes below read it through `IComputerDirectory`. */
export function registerComputerDirectoryServices(
  registry: ServiceRegistry,
  input: { accountId: string; computer: DokodClient["computer"]; workRegion: () => Promise<WorkRegion | ""> },
): IComputerDirectory {
  const host = globalThis.window as { dokodDesktop?: { localWorkspace?: LocalMacBridge } } | undefined;
  const directory = new ComputerDirectoryService(createWebComputerDirectoryPort(input.computer), input.accountId, {
    workRegion: input.workRegion,
    localMac: host?.dokodDesktop?.localWorkspace,
  });
  registry.registerInstance(IComputerDirectory, directory, { ownership: ServiceOwnership.Owned });
  return directory;
}
