import { Suspense, useEffect, useState, type ComponentProps } from "react";
import { useSnapshot } from "valtio";
import { ensureI18nNamespaces } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { preloadKeyboardShortcuts } from "./keyboardShortcutsLazy";
import type { SettingsDialog } from "./SettingsDialog";

const settingsDialog = preloadableLazy(() => import("./SettingsDialog").then(mod => ({ default: mod.SettingsDialog })));

/** Loads the dialog itself. Every page does this while idle, so opening Settings does not wait for it. */
export function loadSettingsDialog(): Promise<void> {
  return settingsDialog.preload();
}

export function preloadSettingsDialog({ signedOut = false } = {}): void {
  void loadSettingsDialog().catch(() => undefined);
  if (!signedOut) preloadKeyboardShortcuts();
  void ensureI18nNamespaces(["assistantSettings", "accountCenter"]).catch(() => undefined);
}

/** Mounts SettingsDialog on first open and keeps it mounted so close animations and active tab state stay seamless. */
export function SettingsDialogGate(props: ComponentProps<typeof SettingsDialog>) {
  const { open } = useSnapshot(props.service.store);
  const [hasOpened, setHasOpened] = useState(open);
  if (open && !hasOpened) {
    setHasOpened(true);
  }
  useEffect(() => {
    if (!open && !hasOpened) return;
    void ensureI18nNamespaces(["assistantSettings", "accountCenter"]).catch(() => undefined);
  }, [hasOpened, open]);

  if (!open && !hasOpened) return null;
  return (
    <OverlayErrorBoundary open={open} onDismiss={() => props.service.setOpen(false)}>
      <Suspense fallback={null}>
        <settingsDialog.Component {...props} />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
