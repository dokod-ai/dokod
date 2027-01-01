import { useEffect, useState, type ComponentProps } from "react";
import { useSnapshot } from "valtio";
import { ensureI18nNamespaces } from "../../../i18n";
import { SettingsDialog, preloadKeyboardShortcuts } from "./SettingsDialog";

export function preloadSettingsDialog(): void {
  preloadKeyboardShortcuts();
  // SettingsDialog is bundled synchronously as a Level-1 surface; warm deferred namespaces used inside it.
  void ensureI18nNamespaces(["assistantSettings", "accountCenter"]).catch(() => undefined);
}

/** Mounts SettingsDialog synchronously on first open and keeps it mounted so close animations and active tab state stay seamless. */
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
  return <SettingsDialog {...props} />;
}
