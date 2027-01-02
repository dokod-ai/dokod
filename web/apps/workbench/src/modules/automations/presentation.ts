import { ensureI18nNamespaces } from "../../i18n";
import { preloadableLazy } from "../../shared/preloadableLazy";
import { preloadAutomationDetail } from "./presentation/automationDetailLazy";

export { AutomationsLoading } from "./presentation/AutomationsLoading";
export { AutomationMentionCard } from "./presentation/AutomationMentionCard";

const automationsPage = preloadableLazy(async () => {
  const [{ AutomationsPage }] = await Promise.all([
    import("./presentation/AutomationsPage"),
    ensureI18nNamespaces(["automations", "assistantSettings"]),
  ]);
  return { default: AutomationsPage };
}, "automations");
export const AutomationsPage = automationsPage.Component;
export function preloadAutomationsPage(): Promise<void> {
  return Promise.all([
    automationsPage.preload(),
    preloadAutomationDetail(),
  ]).then(() => undefined);
}
