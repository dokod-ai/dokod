import {
  createDecorator,
  InstantiationService,
  ServiceOwnership,
  ServiceRegistry,
  type IInstantiationService,
} from "@dokod/infra/di";

export type ScopeRegistrar = (
  registry: ServiceRegistry,
  parent: IInstantiationService,
) => void | Promise<void>;

export function disposeUncommittedRegistry(registry: ServiceRegistry): void {
  try {
    // Cleanup cannot depend on a parent that may already have retired.
    new InstantiationService(registry.makeCollection()).dispose();
  } catch {
    // Preserve the original registration error if cleanup fails.
  }
}

interface RetainedScopeSentinel {
  readonly _serviceBrand: undefined;
  dispose(): void;
}

const IRetainedScopeSentinel = createDecorator<RetainedScopeSentinel>(
  "dokod-retained-scope-sentinel",
);

/**
 * A capability child scope of `parent`, constructed on the first visit and kept across
 * visits until its owner disposes it or the parent retires. Returning to the page reuses
 * the loaded state; the page refreshes it in the background.
 */
export class RetainedScope {
  private readonly parent: IInstantiationService;
  private readonly register: ScopeRegistrar;
  private readonly lifetime?: AbortSignal;
  private scope: IInstantiationService | null = null;
  private openedParent: IInstantiationService | null = null;
  private opening: {
    readonly parent: IInstantiationService;
    readonly promise: Promise<IInstantiationService | null>;
  } | null = null;
  private generation = 0;

  constructor(parent: IInstantiationService, register: ScopeRegistrar, lifetime?: AbortSignal) {
    this.parent = parent;
    this.register = register;
    this.lifetime = lifetime;
  }

  private createScope(
    parent: IInstantiationService,
    registry: ServiceRegistry,
  ): IInstantiationService {
    let created: IInstantiationService | null = null;
    registry.registerInstance(
      IRetainedScopeSentinel,
      {
        _serviceBrand: undefined,
        dispose: () => {
          if (created && this.scope === created) {
            this.scope = null;
            this.openedParent = null;
          }
        },
      },
      { ownership: ServiceOwnership.Owned },
    );
    created = parent.createChild(registry.makeCollection());
    this.openedParent = parent;
    this.scope = created;
    return created;
  }

  openSync(parent: IInstantiationService = this.parent): IInstantiationService | null {
    if (!this.lifetime?.aborted && this.scope && this.openedParent === parent) return this.scope;
    return null;
  }

  open(parent: IInstantiationService = this.parent): Promise<IInstantiationService | null> {
    if (this.lifetime?.aborted) return Promise.resolve(null);
    if (this.scope && this.openedParent === parent) {
      return Promise.resolve(this.scope);
    }
    if (this.opening && this.opening.parent === parent) {
      return this.opening.promise;
    }
    this.dispose();
    const generation = ++this.generation;
    const registry = new ServiceRegistry();
    let result: void | Promise<void>;
    try {
      result = this.register(registry, parent);
    } catch (error) {
      disposeUncommittedRegistry(registry);
      return Promise.reject(error);
    }
    if (!result || typeof (result as Promise<void>).then !== "function") {
      try {
        return Promise.resolve(this.createScope(parent, registry));
      } catch (error) {
        disposeUncommittedRegistry(registry);
        return Promise.reject(error);
      }
    }
    const promise = (result as Promise<void>).then(
      (): IInstantiationService | null => {
        if (this.opening?.promise === promise) this.opening = null;
        if (this.lifetime?.aborted || this.generation !== generation) {
          // Dispose any owned instances registered before this open() was superseded/disposed.
          disposeUncommittedRegistry(registry);
          return this.lifetime?.aborted ? null : this.scope;
        }
        return this.createScope(parent, registry);
      },
      (error: unknown) => {
        // Always release the in-flight slot on failure so callers can retry independently
        // and never receive a stale cached rejected Promise.
        if (this.opening?.promise === promise) this.opening = null;
        disposeUncommittedRegistry(registry);
        throw error;
      },
    );
    this.opening = { parent, promise };
    return promise;
  }

  dispose(): void {
    this.generation += 1;
    this.opening = null;
    const current = this.scope;
    this.scope = null;
    this.openedParent = null;
    current?.dispose();
  }
}
