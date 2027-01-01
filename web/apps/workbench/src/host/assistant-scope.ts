import { ServiceRegistry, type IInstantiationService } from "@dokod/infra/di";
import { registerAssistantServices } from "../modules/assistant/composition";

/** Opens lazily and remains owned by the workbench when Home unmounts. */
export class AssistantScope {
  private scope: IInstantiationService | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly parent: IInstantiationService,
    private readonly input: Parameters<typeof registerAssistantServices>[1],
  ) {}

  get current(): IInstantiationService | null {
    return this.scope;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  open(): IInstantiationService {
    if (!this.scope) {
      const registry = new ServiceRegistry();
      registerAssistantServices(registry, this.input);
      this.scope = this.parent.createChild(registry.makeCollection());
      for (const listener of [...this.listeners]) {
        listener();
      }
    }
    return this.scope;
  }
}
