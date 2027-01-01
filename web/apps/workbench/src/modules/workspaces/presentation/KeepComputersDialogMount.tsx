import { Suspense } from "react";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { FallbackErrorBoundary } from "../../../shared/SurfaceErrorBoundary";

const keepComputersDialogGate = preloadableLazy(async () => ({
  default: (await import("./KeepComputersDialogGate")).KeepComputersDialogGate,
}));

/** Loads after the shell: few accounts ever have Cloud Computers to choose from. */
export function KeepComputersDialogMount() {
  return (
    <FallbackErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <keepComputersDialogGate.Component />
      </Suspense>
    </FallbackErrorBoundary>
  );
}
