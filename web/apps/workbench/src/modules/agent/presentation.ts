export { AgentWorkbench } from "./presentation/AgentWorkbench";
export {
  WorkbenchNavigation,
  workbenchSurfaceGlyphs,
  workbenchSurfaceIcons,
} from "./presentation/WorkbenchNavigation";

export {
  ThreadConversation,
  type FocusedMatterSliceInput,
  type ThreadUnreadRecap,
} from "./presentation/ThreadConversation";
export const loadSubTaskCard = async () =>
  (await import("./presentation/SubTaskCard")).SubTaskCard;
export { useListedThreads } from "./presentation/useListedThreads";
export { useTurnProcessingLabel } from "./presentation/useTurnProcessingLabel";
export { ThreadArtifactPresentationProvider } from "./presentation/ThreadArtifactPresentationProvider";
export { PendingInitialDraftUserMessage, ThreadUserInput } from "./presentation/ThreadUserInput";

export { ThreadComposer } from "./presentation/ThreadComposer";
export { useComposerSlashCommands } from "./presentation/composerSlashCommands";
export {
  ComposerHostedConnectorsProvider,
  useComposerExtensionMentions,
  type ComposerHostedConnectorsSource,
} from "./presentation/composerExtensionMentions";


export { composerThreadCatalog } from "./domain/composerThreadCatalog";
