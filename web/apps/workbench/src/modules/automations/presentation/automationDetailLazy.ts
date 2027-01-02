import { preloadableLazy } from "../../../shared/preloadableLazy";

const automationDetail = preloadableLazy(
  () =>
    import("./AutomationDetail").then(({ AutomationDetail }) => ({
      default: AutomationDetail,
    })),
  "automationDetail",
);

export const AutomationDetail = automationDetail.Component;

export function preloadAutomationDetail(): Promise<void> {
  return automationDetail.preload();
}
