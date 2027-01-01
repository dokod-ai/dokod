import { createElement, Suspense, type ComponentType } from "react";
import { ensureI18nNamespaces } from "../../i18n";
import { preloadableLazy } from "../../shared/preloadableLazy";
import { SurfaceErrorBoundary } from "../../shared/SurfaceErrorBoundary";

export {
  AssistantChannelsPage,
  AssistantPage,
  AssistantTopbarRouterConversations,
  NeedsYouTasksDriver,
  preloadAssistantChannelsPage,
  preloadAssistantPage,
} from "./pageEntries";

export { AssistantPageSkeleton } from "./presentation/AssistantPageSkeleton";
export {
  AssistantFeishuDialogs,
  AssistantFeishuIntegrationsProvider,
  AssistantHostedConnectorsProvider,
} from "./presentation/AssistantHostedIntegrations";
export { ASSISTANT_RAIL_DOCK_MIN_COLUMN_WIDTH } from "./domain/rightRailTabOrder";
export { requestOpenCreateAssistantProject } from "./presentation/createAssistantProjectIntent";
export {
  requestLocateAssistantConversation,
  type AssistantConversationLocateRequest,
} from "./presentation/locateAssistantConversationIntent";
export {
  AssistantProfileAvatar,
  type AssistantWorkActivity,
} from "./presentation/AssistantAvatar";
export { InboxMentionPill } from "./presentation/InboxMentionPill";
export { InboxItemDetailDrawerGate as InboxItemDetailDrawer } from "./presentation/InboxItemDetailDrawerGate";
export type { OpenRouterThread } from "./presentation/inboxQuoteSource";
export {
  LocalGitDiffDrawerGate as LocalGitDiffDrawer,
  preloadLocalGitDiffDrawer,
} from "./presentation/LocalGitDiffDrawerGate";
export { ThreadMentionPeekProvider } from "./presentation/ThreadMentionPeekProviderGate";
export { WorkbenchTaskDetailDrawersGate as WorkbenchTaskDetailDrawers, loadTaskDetailDrawers } from "./presentation/WorkbenchTaskDetailDrawersGate";
function createLazySettingsPanel<P extends object>(
  pick: (mod: typeof import("./presentation/WorkbenchSettingsPanels")) => ComponentType<P>,
) {
  const entry = preloadableLazy(
    async () => ({ default: pick(await import("./presentation/WorkbenchSettingsPanels")) }),
  );
  const retry = () => {
    void entry.preload().catch(() => undefined);
  };
  return Object.assign(function LazySettingsPanel(props: P) {
    return createElement(SurfaceErrorBoundary, {
      onRetry: retry,
      children: createElement(Suspense, { fallback: null }, createElement(entry.Component, props)),
    });
  }, { preload: retry });
}

export const DeveloperSettings = createLazySettingsPanel(
  (mod) => mod.DeveloperSettings,
);
const LazyAssistantTimeZoneSettings = createLazySettingsPanel(
  (mod) => mod.AssistantTimeZoneSettings as ComponentType<{ variant?: "row" | "field" }>,
);
export function AssistantTimeZoneSettings(props: { variant?: "row" | "field" } = {}) {
  return createElement(LazyAssistantTimeZoneSettings, props);
}

export function preloadSettingsPanels() {
  LazyAssistantTimeZoneSettings.preload();
  DeveloperSettings.preload();
  void import("./presentation/WorkbenchSettingsPanels")
    .then(mod => mod.preloadPromptDebugSettings()).catch(() => undefined);
}
export {
  RouterMigrationSection,
  routerMigrationCandidateKey,
  type RouterMigrationAction,
  type RouterMigrationCandidate,
} from "./presentation/RouterMigrationSection";

const assistantSettingsDialog = preloadableLazy(async () => {
  const [{ AssistantSettingsDialog }] = await Promise.all([
    import("./presentation/AssistantSettingsDialog"),
    ensureI18nNamespaces(["computers", "workspaces", "assistantSettings"]),
  ]);
  return { default: AssistantSettingsDialog };
}, "assistantSettings");
export const AssistantSettingsDialog = assistantSettingsDialog.Component;
export function preloadAssistantSettingsDialog(): Promise<void> {
  return assistantSettingsDialog.preload();
}

const primaryRouterDialog = preloadableLazy(async () => {
  const [{ PrimaryRouterDialog }] = await Promise.all([
    import("./presentation/PrimaryRouterDialog"),
    ensureI18nNamespaces(["computers", "assistantSettings"]),
  ]);
  return { default: PrimaryRouterDialog };
}, "primaryRouter");
export const PrimaryRouterDialog = primaryRouterDialog.Component;
export function preloadPrimaryRouterDialog(): Promise<void> {
  return primaryRouterDialog.preload();
}

