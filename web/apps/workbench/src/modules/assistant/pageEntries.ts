import { ensureI18nNamespaces } from "../../i18n";
import { preloadableLazy } from "../../shared/preloadableLazy";

const assistantPage = preloadableLazy(() =>
  import("./presentation/AssistantPage").then(({ AssistantPage }) => ({
    default: AssistantPage,
  })),
  "home",
);
export const AssistantPage = assistantPage.Component;
const assistantTopbar = preloadableLazy(() =>
  import("./presentation/AssistantTopbarRouterConversations").then(({ AssistantTopbarRouterConversations }) => ({
    default: AssistantTopbarRouterConversations,
  })),
  "home",
);
export const AssistantTopbarRouterConversations = assistantTopbar.Component;
export async function preloadAssistantPage(): Promise<void> {
  await Promise.all([assistantPage.preload(), assistantTopbar.preload()]);
}

const assistantChannelsPage = preloadableLazy(async () => {
  const [{ AssistantChannelsPage }] = await Promise.all([
    import("./presentation/AssistantChannelsPage"),
    ensureI18nNamespaces(["assistantSettings"]),
  ]);
  return { default: AssistantChannelsPage };
}, "channels");
export const AssistantChannelsPage = assistantChannelsPage.Component;
export function preloadAssistantChannelsPage(): Promise<void> {
  return assistantChannelsPage.preload();
}
