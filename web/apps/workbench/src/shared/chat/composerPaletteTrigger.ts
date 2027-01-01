import {
  promptMentionTrigger,
  promptSlashTrigger,
  type PromptMentionTrigger,
  type PromptSlashTrigger,
} from "./promptSlashCommands";
import type { PromptComposerLayout } from "./promptTypes";

export type ComposerPaletteTriggerKind = "@" | "$" | "/";

export type ComposerPaletteTriggerAction =
  | { readonly type: "noop-focus" }
  | { readonly type: "dismiss" }
  | { readonly type: "reopen" }
  /** `covers`: length of a bare trigger of another palette at the caret; picking an item replaces it. */
  | { readonly type: "open"; readonly covers: number };

export interface PlanComposerPaletteTriggerInput {
  readonly target: ComposerPaletteTriggerKind;
  readonly beforeCursor: string;
  readonly activePalette: ComposerPaletteTriggerKind | null;
  readonly composing: boolean;
  readonly inCode: boolean;
}

export interface ComposerShellPresentation {
  readonly controlsInPrompt: boolean;
  readonly persistentTwoRow: boolean;
  readonly morphSingleLine: boolean;
  readonly showMentionTrigger: boolean;
  readonly showWorkflowTrigger: boolean;
  readonly showSlashTrigger: boolean;
}

/**
 * Resolves the shell layout mode and quick-trigger visibility so non-router
 * composers (task detail, task drawer, automation editor) remain strictly on
 * the default single-row capsule without `@`/`$`/`/` trigger buttons.
 */
export function resolveComposerShellPresentation(input: {
  readonly controlsPlacement?: "footer" | "prompt-input";
  readonly composerLayout?: PromptComposerLayout;
  readonly showPaletteTriggers?: boolean;
  readonly hasMentions: boolean;
  readonly hasWorkflows: boolean;
  readonly hasSlash: boolean;
  readonly hasComputers: boolean;
}): ComposerShellPresentation {
  const controlsInPrompt = input.controlsPlacement === "prompt-input";
  const persistentTwoRow = controlsInPrompt && input.composerLayout === "two-row";
  const morphSingleLine = controlsInPrompt && !persistentTwoRow;
  const triggersEnabled = Boolean(input.showPaletteTriggers);
  return {
    controlsInPrompt,
    persistentTwoRow,
    morphSingleLine,
    showMentionTrigger: triggersEnabled && (input.hasMentions || input.hasSlash),
    showWorkflowTrigger: triggersEnabled && input.hasWorkflows,
    showSlashTrigger: triggersEnabled && (input.hasSlash || input.hasComputers),
  };
}

/** Finds the palette trigger at the caret; `@`, `$` and `/` never match at the same time. */
function triggerAtCaret(beforeCursor: string) {
  return promptMentionTrigger(beforeCursor) ?? promptSlashTrigger(beforeCursor);
}

/**
 * Decides what clicking the `@`, `$` or `/` toolbar button does. The button never
 * writes into the draft: it opens the palette at the caret, or closes it when open.
 * - Does nothing while IME composition is active or inside code spans/blocks.
 * - Reopens the palette of a trigger the user typed instead of opening a second one.
 */
export function planComposerPaletteTriggerAction(
  input: PlanComposerPaletteTriggerInput,
): ComposerPaletteTriggerAction {
  const { target, beforeCursor, activePalette, composing, inCode } = input;
  if (composing || inCode) return { type: "noop-focus" };
  if (activePalette === target) return { type: "dismiss" };
  const typed = triggerAtCaret(beforeCursor);
  if (typed?.prefix === target) return { type: "reopen" };
  return { type: "open", covers: typed?.query === "" ? typed.length : 0 };
}

/** A palette opened by its toolbar button; the trigger character is not in the draft. */
export interface ComposerButtonTrigger {
  readonly prefix: ComposerPaletteTriggerKind;
  /** Text before the caret when the button was clicked. */
  readonly beforeCursor: string;
  readonly covers: number;
}

/**
 * Resolves a button-opened trigger against the current text. What the user types next
 * filters the list, exactly as after a typed trigger; anything that would end a typed
 * trigger (whitespace, moving the caret away) ends this one too and returns null.
 */
export function resolveComposerButtonTrigger(
  trigger: ComposerButtonTrigger,
  beforeCursor: string,
): PromptMentionTrigger | PromptSlashTrigger | null {
  if (!beforeCursor.startsWith(trigger.beforeCursor)) return null;
  const typed = beforeCursor.slice(trigger.beforeCursor.length);
  if (/^[@$/]/.test(typed)) return null;
  const match = triggerAtCaret(`${trigger.prefix}${typed}`);
  if (match?.prefix !== trigger.prefix) return null;
  const start = trigger.beforeCursor.length - trigger.covers;
  const placed = { start, length: beforeCursor.length - start };
  return match.prefix === "@"
    ? { ...match, ...placed }
    : { ...match, ...placed, atStart: beforeCursor.slice(0, start).trim() === "" };
}
