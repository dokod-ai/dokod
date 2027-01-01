import { SyncDescriptor, type ServiceRegistry } from "@dokod/infra/di";
import { IPromptSuggestions } from "./contract";
import { PromptSuggestionsService } from "./application/promptSuggestionsService";
import type { PromptSuggestionsPort } from "./ports/promptSuggestionsPort";

export function registerPromptSuggestionsServices(
  registry: ServiceRegistry,
  port: PromptSuggestionsPort,
): void {
  registry.register(
    IPromptSuggestions,
    new SyncDescriptor(PromptSuggestionsService, [port]),
  );
}
