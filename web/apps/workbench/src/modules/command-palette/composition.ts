import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import type { AgentWorkbenchService } from "../agent/contract";
import { CommandPalette } from "./application/commandPaletteService";
import { ICommandPalette, type PaletteNavigation } from "./contract";
import type { PaletteSearchApi } from "./ports/searchApi";

export function registerCommandPalette(
  registry: ServiceRegistry,
  input: { workbench: AgentWorkbenchService; api: PaletteSearchApi; navigation: PaletteNavigation },
): void {
  registry.registerInstance(ICommandPalette, new CommandPalette(input.workbench, input.api, input.navigation), { ownership: ServiceOwnership.Owned });
}
