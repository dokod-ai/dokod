import type { ComponentType, Ref } from "react";
import type { PromptComputerPaletteProps } from "./PromptComputerPalette";
import type { PromptComputerCatalog, PromptComputerMention } from "./promptTypes";

/** One folder on the way down from a computer's starting folder. */
export interface PromptFolderStep {
  /** Path below the computer's starting folder, without a leading slash. */
  readonly path: string;
  readonly name: string;
}

/** A place to work in: a folder, or with an empty path and name the computer without a folder. */
export interface PromptFolder extends PromptFolderStep {
  readonly computerId: string;
  /** From just below the starting folder down to this folder's parent. */
  readonly parents: readonly PromptFolderStep[];
}

/** Why a computer's folders cannot be listed; each has its own way out for the user. */
export type PromptFolderProblem = "offline" | "denied" | "update_required" | "failed";

export class PromptFolderError extends Error {
  constructor(
    readonly problem: PromptFolderProblem,
    /** What to tell the user instead of the general text. */
    readonly detail = "",
  ) {
    super(problem);
    this.name = "PromptFolderError";
  }
}

export interface WorkspacePaletteControls {
  /** Returns whether the palette took the key. */
  onKeyDown(event: KeyboardEvent): boolean;
}

export interface WorkspacePaletteProps extends PromptComputerPaletteProps {
  readonly ref?: Ref<WorkspacePaletteControls>;
  readonly source: PromptFolderSource;
  /** Every computer; `items` are those matching what the user typed. */
  readonly computers: readonly PromptComputerMention[];
  readonly tab: "once" | "fixed";
  onTab(tab: "once" | "fixed"): void;
  /** A new value moves the "Fixed workspace" tab to its folder, or to the pinned one without it. */
  readonly start?: { readonly folder?: PromptFolder };
  onClearQuery(): void;
  onPinned(): void;
}

export interface FixedWorkspacePickerProps {
  readonly source: PromptFolderSource;
  readonly computers: readonly PromptComputerMention[];
  readonly OverloadStatus?: PromptComputerCatalog["OverloadStatus"];
  readonly disabled: boolean;
  onOpen?(): void;
  /** Returns to the draft after the fixed workspace was chosen or removed. */
  onRestoreFocus(): void;
}

/**
 * Folders of the account's computers and the one the composer stays on. The composer offers
 * "Fixed workspace" only when its computer catalog carries a source, which brings its own
 * components so the composer does not load them otherwise.
 */
export interface PromptFolderSource {
  readonly Palette: ComponentType<WorkspacePaletteProps>;
  readonly Picker: ComponentType<FixedWorkspacePickerProps>;
  readonly pinned: PromptFolder | null;
  /** Places a message was sent with while they were fixed, latest first, including on computers this account does not have. */
  recentAll(): readonly PromptFolder[];
  /** Why this computer's folders cannot be browsed at all, before asking it. */
  unavailable?(computerId: string): PromptFolderProblem | null;
  /** Folders directly below `path` ("" is the starting folder). Rejects with `PromptFolderError`. */
  list(computerId: string, path: string, signal: AbortSignal): Promise<readonly PromptFolder[]>;
  /** Wakes a paused Cloud Computer; the computer catalog then reports it ready. */
  wake(computerId: string): Promise<void>;
  pin(folder: PromptFolder): void;
  unpin(): void;
  /** A message was sent while this place was fixed. */
  markUsed(folder: PromptFolder): void;
  /** Where a folder dropped on the composer is; null when this client cannot tell. */
  locateDropped(file: File): Promise<PromptFolder | null>;
}
