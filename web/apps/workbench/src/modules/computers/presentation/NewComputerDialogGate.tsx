import { Suspense, useCallback, useState, type ComponentProps } from "react";
import { ensureI18nNamespaces } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";

const newComputerDialog = preloadableLazy(
  async () => {
    const [{ NewComputerDialog }] = await Promise.all([
      import("./NewComputerDialog"),
      ensureI18nNamespaces(["computers"]),
    ]);
    return { default: NewComputerDialog };
  },
  "computers",
);
const LazyNewComputerDialog = newComputerDialog.Component;

export function preloadNewComputerDialog(): Promise<void> {
  return newComputerDialog.preload();
}

/**
 * Keeps NewComputerDialog and its CSS out of the Home initial bundle until
 * explicitly opened or hovered, then stays mounted so close transitions finish.
 */
export function NewComputerDialogGate(props: ComponentProps<typeof LazyNewComputerDialog>) {
  const [hasOpened, setHasOpened] = useState(props.open);
  if (props.open && !hasOpened) {
    setHasOpened(true);
  }
  const { onOpenChange } = props;
  const handleDismiss = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);
  if (!props.open && !hasOpened) return null;
  return (
    <OverlayErrorBoundary open={props.open} onDismiss={handleDismiss}>
      <Suspense fallback={null}>
        <LazyNewComputerDialog {...props} />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
