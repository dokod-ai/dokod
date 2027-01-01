import type { QuickPromptValidationError } from "./quickPromptsStore";

export type QuickPromptLibraryTab = "mine" | "templates";
export type QuickPromptLibraryEntryMode = QuickPromptLibraryTab | "create";

export interface QuickPromptEditorState {
  readonly mode: "create" | "edit";
  readonly id?: string;
  readonly title: string;
  readonly content: string;
  readonly initialTitle?: string;
  readonly initialContent?: string;
  readonly openedDirectly?: boolean;
}

export interface QuickPromptLibraryOpenState {
  readonly open: boolean;
  readonly tab: QuickPromptLibraryTab;
  readonly query: string;
  readonly editor: QuickPromptEditorState | null;
  readonly errorCode: QuickPromptValidationError | null;
}

export interface QuickPromptLibraryOpenInput {
  readonly open: boolean;
  readonly promptCount: number;
  readonly initialMode?: QuickPromptLibraryEntryMode;
  readonly templatesOnly?: boolean;
}

export function resolveQuickPromptLibraryDefaultTab(
  promptCount: number,
  initialMode?: QuickPromptLibraryEntryMode,
  templatesOnly = false,
): QuickPromptLibraryTab {
  if (templatesOnly) {
    return "templates";
  }
  if (initialMode === "mine" || initialMode === "templates") {
    return initialMode;
  }
  return promptCount > 0 ? "mine" : "templates";
}

export function createQuickPromptLibraryOpenState({
  open,
  promptCount,
  initialMode,
  templatesOnly = false,
}: QuickPromptLibraryOpenInput): QuickPromptLibraryOpenState {
  return {
    open,
    tab: resolveQuickPromptLibraryDefaultTab(
      promptCount,
      initialMode,
      templatesOnly,
    ),
    query: "",
    editor:
      !templatesOnly && open && initialMode === "create"
        ? {
            mode: "create",
            title: "",
            content: "",
            openedDirectly: true,
          }
        : null,
    errorCode: null,
  };
}

/**
 * Resolves modal state when `open` transitions.
 * Default tab selection only runs on closed -> open so adding or removing
 * prompts while the dialog is open never jumps the user to another tab.
 */
export function syncQuickPromptLibraryOpenState(
  current: QuickPromptLibraryOpenState,
  next: QuickPromptLibraryOpenInput,
): QuickPromptLibraryOpenState {
  const justOpened = next.open && !current.open;
  if (!justOpened) {
    if (
      next.templatesOnly &&
      (current.tab !== "templates" ||
        current.editor !== null ||
        current.query !== "" ||
        current.errorCode !== null)
    ) {
      return {
        open: next.open,
        tab: "templates",
        query: "",
        editor: null,
        errorCode: null,
      };
    }
    return current.open === next.open
      ? current
      : { ...current, open: next.open };
  }
  return createQuickPromptLibraryOpenState(next);
}
