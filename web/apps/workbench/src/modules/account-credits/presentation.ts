import { ensureI18nNamespaces } from "../../i18n";
import { preloadableLazy } from "../../shared/preloadableLazy";

export { AccountCenterGate, UsagePage, preloadAccountCenter, preloadUsagePage, type AccountCenterEntry } from "./presentation/AccountCenterGate";
export { AccountTierLabel } from "./presentation/AccountTierLabel";

export const billingFaq = preloadableLazy(async () => {
  const [faq] = await Promise.all([import("./presentation/billingFaqItems"), ensureI18nNamespaces(["accountCenter"])]);
  return faq;
});
export const accountCreditsMenu = preloadableLazy(() =>
  import("./presentation/AccountCreditsMenuItem").then(mod => ({ default: mod.AccountCreditsMenuItem })),
);
