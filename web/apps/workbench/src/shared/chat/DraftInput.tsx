import type { Ref } from "react";
import { DraftInputRich } from "./DraftInputRich";
import type { DraftPreview } from "./draftPreview";
import type { PromptSlashCommand } from "./promptTypes";

export interface DraftTriggerContext {
  readonly focused: boolean;
  readonly composing: boolean;
  readonly inCode: boolean;
  readonly beforeCursor: string;
}

export interface DraftTriggerEdit {
  readonly text: string;
  readonly replaceBefore?: number;
  readonly atEndIfBlurred?: boolean;
  readonly focus?: boolean;
  readonly expectedBefore?: string;
}

export interface DraftInputHandle {
  focus(): void;
  blur(): void;
  insert(text: string, replaceBefore: number): void;
  /** Inserts plain text verbatim in a single ProseMirror transaction (no Markdown/Skill parsing). */
  insertPlainText(text: string): void;
  readTriggerContext(): DraftTriggerContext;
  applyTriggerEdit(edit: DraftTriggerEdit): void;
  /** An utterance starts; its words go to the end of the draft, wherever the user types later. */
  beginDictation(): void;
  /** Writes what has been heard of the utterance so far; empty takes back what it wrote. */
  dictate(heard: string, takeFocus: boolean): void;
  /** The utterance is over; one undo now takes its words back. */
  endDictation(): void;
  /** Runs `action` once all dictated words are in the draft. */
  whenDictated(action: () => void): void;
  /** Puts `text` in at the caret as a paste of any length would; false when the draft cannot take it. */
  pasteText(text: string): boolean;
  /** Draws something at the end of the draft without changing the draft, its undo history, or the caret. */
  showPreview(preview: DraftPreview | null): void;
  getValue(): string;
  /** Empties the draft that was sent; an utterance still going on continues with new words only. */
  clear(): void;
}

export interface DraftShellSelection {
  readonly start: number;
  readonly end: number;
  readonly scrollTop: number;
}

export interface DraftInputKeyDownContext {
  readonly preventSubmitOnEnter?: boolean;
}

export interface DraftInputChangeMeta {
  /** True when the text update originated from programmatic insertion (e.g. `/` palette, `@` mention, template modal, or queued insert). */
  readonly programmatic?: boolean;
}

export interface DraftInputProps {
  ref: Ref<DraftInputHandle>;
  value: string;
  disabled: boolean;
  label: string;
  placeholder: string;
  submitOnEnter?: boolean;
  onChange(value: string, meta?: DraftInputChangeMeta): void;
  onCursor(text: string, meta?: { readonly docChanged?: boolean; readonly programmatic?: boolean }): void;
  onFocusChange(focused: boolean, relatedTarget?: EventTarget | null): void;
  onFiles?: (files: File[]) => void;
  /** Takes a paste too long for the draft; without it every paste goes into the draft. */
  onLongPaste?: (text: string) => void;
  onCompositionEnd?: () => void;
  onDraftElementChange?: () => void;
  takePendingInsert?: () => string | undefined;
  onMentionClick?: (href: string) => void;
  peekThreadTitle?: (threadId: string) => string | null;
  resolveThreadTitle?: (threadId: string) => Promise<string | null>;
  knownSkills?: readonly PromptSlashCommand[];
  promptSuggestion?: string;
  onKeyDown(event: KeyboardEvent, context?: DraftInputKeyDownContext): void;
}

/** Synchronous rich composer input backed directly by Tiptap + ProseMirror. */
export function DraftInput(props: DraftInputProps) {
  return <DraftInputRich {...props} />;
}
