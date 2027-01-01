import { createContext, useContext } from "react";

export type TaskPeekPlacementMode = "palette" | "conversation" | "rail";

export interface TaskPeekEnterOptions {
  readonly onDismissPalette?: () => void;
  readonly onRestoreFocus?: () => void;
  readonly placementMode?: TaskPeekPlacementMode;
  readonly fallbackAnchorElement?: HTMLElement | null;
  /** Pointer position on a wide row, so the card opens within reach of it. */
  readonly pointerX?: () => number | undefined;
  /** Goes to the task's latest reply below this row; unset when the row is the latest. */
  readonly onLocateLatest?: () => void;
}

export interface TaskPeekDismissOptions {
  readonly preserveSuspended?: boolean;
  readonly respectHoldOpen?: boolean;
}

export interface PromptThreadPeekController {
  onRowPointerEnter(
    threadId: string,
    rowElement: HTMLElement,
    options?: TaskPeekEnterOptions,
  ): void;
  onRowPointerLeave(
    threadId: string,
    relatedTarget: EventTarget | null,
  ): void;
  onDismiss(threadId?: string, options?: TaskPeekDismissOptions): void;
  /** Returns true while this host's peek card is held open by an active menu, dialog, or viewer. */
  isHeldOpen?(): boolean;
  /**
   * Registers an external peek host (such as the right-hand HomeTasksPanel rail)
   * so opening a peek card here immediately dismisses the external peek card,
   * guaranteeing at most one Task Peek Card is visible globally.
   */
  registerExternalPeekHost?(
    dismiss: () => void,
    isHeldOpen?: () => boolean,
  ): () => void;
}

export const PromptThreadPeekContext = createContext<PromptThreadPeekController | null>(null);

export function usePromptThreadPeek(): PromptThreadPeekController | null {
  return useContext(PromptThreadPeekContext);
}
