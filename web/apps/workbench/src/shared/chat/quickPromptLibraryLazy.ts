import { preloadableLazy } from "../preloadableLazy";

const quickPromptLibraryModal = preloadableLazy(() =>
  import("./QuickPromptLibraryModal").then((mod) => ({
    default: mod.QuickPromptLibraryModal,
  })),
);

export const LazyQuickPromptLibraryModal = quickPromptLibraryModal.Component;

export function preloadQuickPromptLibraryModal(): void {
  void quickPromptLibraryModal.preload().catch(() => undefined);
}
