import { Suspense, useState, type ComponentProps } from "react";
import { ensureI18nNamespaces } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";

const installAgentDialog = preloadableLazy(async () => {
  const [{ InstallAgentDialog }] = await Promise.all([
    import("./InstallAgentDialog"),
    ensureI18nNamespaces(["computers"]),
  ]);
  return { default: InstallAgentDialog };
}, "installAgentDialog");
const LazyInstallAgentDialog = installAgentDialog.Component;

export function preloadInstallAgentDialog(): Promise<void> {
  return installAgentDialog.preload();
}

export function InstallAgentDialogGate(props: ComponentProps<typeof LazyInstallAgentDialog>) {
  const [hasOpened, setHasOpened] = useState(props.open);
  if (props.open && !hasOpened) setHasOpened(true);
  if (!props.open && !hasOpened) return null;
  return (
    <OverlayErrorBoundary open={props.open} onDismiss={() => props.onOpenChange(false)}>
      <Suspense fallback={null}>
        <LazyInstallAgentDialog {...props} />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
