import { Suspense, useCallback, type ComponentProps } from "react";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";

const customMCPDialog = preloadableLazy(async () => ({
  default: (await import("./CustomMCPDialog")).CustomMCPDialog,
}));
const LazyCustomMCPDialog = customMCPDialog.Component;

/** Pages that open the dialog call this once shown, so the first click opens it at once. */
export function preloadCustomMCPDialog(): Promise<void> {
  return customMCPDialog.preload();
}

/** Keeps the dialog, which the page shows only on request, out of what the page loads first. */
export function CustomMCPDialogGate(props: ComponentProps<typeof LazyCustomMCPDialog>) {
  const { open, onOpenChange } = props;
  const handleDismiss = useCallback(() => onOpenChange(false), [onOpenChange]);
  if (!open) return null;
  return (
    <OverlayErrorBoundary open={open} onDismiss={handleDismiss}>
      <Suspense fallback={null}>
        <LazyCustomMCPDialog {...props} />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
