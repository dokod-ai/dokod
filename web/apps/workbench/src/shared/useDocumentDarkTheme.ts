import { useSyncExternalStore } from "react";
import { isDocumentDarkTheme, subscribeDocumentDarkTheme } from "@dokod/ui-system/document-theme";

export { isDocumentDarkTheme, subscribeDocumentDarkTheme };

export function useDocumentDarkTheme(): boolean {
  return useSyncExternalStore(
    subscribeDocumentDarkTheme,
    isDocumentDarkTheme,
    () => false,
  );
}
