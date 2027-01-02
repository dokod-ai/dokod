import { preloadableLazy } from "../../../shared/preloadableLazy";

/** Apart from the dialog, so both load side by side when Settings opens straight on the shortcuts. */
export const keyboardShortcuts = preloadableLazy(() =>
  import("../../../shared/KeyboardShortcutsDialog").then(mod => ({ default: mod.KeyboardShortcutsContent })),
);

export function preloadKeyboardShortcuts() {
  void keyboardShortcuts.preload().catch(() => undefined);
}
