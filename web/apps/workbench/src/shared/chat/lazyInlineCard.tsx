import { Suspense, type ComponentType, type ReactNode } from "react";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { preloadableLazy } from "../preloadableLazy";
import { SurfaceErrorBoundary } from "../SurfaceErrorBoundary";

const preloads: (() => Promise<void>)[] = [];

/** Loads every card declared so far, so that one shown later is there at once instead of after a spinner. */
export function preloadInlineCards(): Promise<unknown> {
  return Promise.all(preloads.map((preload) => preload()));
}

export function lazyInlineCard<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  options?: { readonly fallback?: ReactNode },
) {
  const card = preloadableLazy(load);
  preloads.push(card.preload);
  const retry = () => {
    void card.preload().catch(() => undefined);
  };
  const fallback = options?.fallback ?? <Spinner size={16} />;
  return function LazyInlineCard(props: Props) {
    return (
      <SurfaceErrorBoundary onRetry={retry}>
        <Suspense fallback={fallback}>
          <card.Component {...props} />
        </Suspense>
      </SurfaceErrorBoundary>
    );
  };
}
