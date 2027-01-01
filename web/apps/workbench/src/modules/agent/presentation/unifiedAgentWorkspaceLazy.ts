import { ensureI18nNamespaces } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";

const unifiedAgentWorkspacePage = preloadableLazy(async () => {
  const [{ UnifiedAgentWorkspacePage }] = await Promise.all([
    import("./UnifiedAgentWorkspacePage"),
    ensureI18nNamespaces(["computers", "workspaces", "assistantSettings"]),
  ]);
  return { default: UnifiedAgentWorkspacePage };
});

export const UnifiedAgentWorkspacePage = unifiedAgentWorkspacePage.Component;

export function preloadUnifiedAgentWorkspacePage(): Promise<void> {
  return unifiedAgentWorkspacePage.preload();
}
