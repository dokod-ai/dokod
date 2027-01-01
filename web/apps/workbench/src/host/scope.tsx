import {
  InstantiationContext,
  ServiceRegistry,
  type IInstantiationService,
} from "@dokod/infra/di";
import { useEffect, useState, type ReactNode } from "react";
import {
  disposeUncommittedRegistry,
  RetainedScope,
  type ScopeRegistrar,
} from "./retainedScope";

export { RetainedScope, type ScopeRegistrar };

interface Lease {
  readonly parent: IInstantiationService;
  readonly register: ScopeRegistrar;
  readonly scope: IInstantiationService;
}

/**
 * Leases a child scope of `parent` while mounted. Services registered by `register`
 * are constructed when the page opens and released with the scope when it closes.
 */
export function ScopeBoundary({
  parent,
  register,
  parentLifetime,
  children,
  fallback = null,
  renderError,
}: {
  parent: IInstantiationService;
  register: ScopeRegistrar;
  parentLifetime: AbortSignal;
  children: ReactNode;
  fallback?: ReactNode;
  renderError?: (error: unknown, retry: () => void) => ReactNode;
}) {
  const [lease, setLease] = useState<Lease | null>(null);
  const [errorState, setErrorState] = useState<{
    parent: IInstantiationService;
    register: ScopeRegistrar;
    error: unknown;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (parentLifetime.aborted) return;
    let active = true;
    let created: IInstantiationService | null = null;
    const registry = new ServiceRegistry();
    setErrorState(null);
    const finish = () => {
      if (!active || parentLifetime.aborted) {
        disposeUncommittedRegistry(registry);
        return;
      }
      created = parent.createChild(registry.makeCollection());
      setLease({ parent, register, scope: created });
    };
    const fail = (error: unknown) => {
      disposeUncommittedRegistry(registry);
      if (!active || parentLifetime.aborted) return;
      setErrorState({ parent, register, error });
    };
    try {
      const result = register(registry, parent);
      if (result && typeof (result as Promise<void>).then === "function") {
        void (result as Promise<void>).then(finish, fail);
      } else {
        finish();
      }
    } catch (error) {
      fail(error);
    }
    return () => {
      active = false;
      setLease(null);
      if (created && !parentLifetime.aborted) created.dispose();
    };
  }, [parent, register, parentLifetime, attempt]);

  if (parentLifetime.aborted) return null;
  if (
    errorState &&
    errorState.parent === parent &&
    errorState.register === register &&
    renderError
  ) {
    return (
      <>
        {renderError(errorState.error, () => {
          setErrorState(null);
          setAttempt((value) => value + 1);
        })}
      </>
    );
  }
  // React keeps this component's state when a route switches to another scoped page at the same
  // position, so the first render after navigation still holds the previous page's scope.
  if (!lease || lease.parent !== parent || lease.register !== register)
    return fallback;
  return (
    <InstantiationContext instantiationService={lease.scope}>
      {children}
    </InstantiationContext>
  );
}

/** Renders `children` in a retained scope, opening it on the first visit. */
export function RetainedScopeBoundary({
  scope,
  parent,
  children,
  fallback = null,
  renderError,
}: {
  scope: RetainedScope;
  parent?: IInstantiationService;
  children: ReactNode;
  fallback?: ReactNode;
  renderError?: (error: unknown, retry: () => void) => ReactNode;
}) {
  const [lease, setLease] = useState<{
    scope: RetainedScope;
    parent?: IInstantiationService;
    container: IInstantiationService;
  } | null>(() => {
    const existing = scope.openSync(parent);
    return existing ? { scope, parent, container: existing } : null;
  });
  const [errorState, setErrorState] = useState<{
    scope: RetainedScope;
    parent?: IInstantiationService;
    error: unknown;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setErrorState(null);
    const existing = scope.openSync(parent);
    if (existing) {
      setLease({ scope, parent, container: existing });
      return;
    }
    void scope.open(parent).then(
      (container) => {
        if (active && container) {
          setErrorState(null);
          setLease({ scope, parent, container });
        }
      },
      (error: unknown) => {
        if (active) {
          setErrorState({ scope, parent, error });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [scope, parent, attempt]);

  if (
    errorState &&
    errorState.scope === scope &&
    errorState.parent === parent &&
    renderError
  ) {
    return (
      <>
        {renderError(errorState.error, () => {
          setErrorState(null);
          setAttempt((value) => value + 1);
        })}
      </>
    );
  }
  if (lease?.scope !== scope || lease.parent !== parent) return fallback;
  return (
    <InstantiationContext instantiationService={lease.container}>
      {children}
    </InstantiationContext>
  );
}
