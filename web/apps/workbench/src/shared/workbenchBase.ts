export const workbenchBase = import.meta.env?.BASE_URL ?? "/workbench/";

export const legacyWorkbenchPrefix = /^\/workbench(?=\/|$)/;

export function stripWorkbenchPrefix(pathname: string): string {
  return pathname.replace(legacyWorkbenchPrefix, "") || "/";
}
