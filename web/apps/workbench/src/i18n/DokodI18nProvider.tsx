import type { ReactNode } from "react";

export function DokodI18nProvider({ children }: { children: ReactNode }) {
  // Consumers subscribe granularly via `useDokodI18n()`.
  return <>{children}</>;
}
