import { createDecorator } from "@dokod/infra/di";

export type PromptSuggestionEntryStatus =
  | "idle"
  | "pending"
  | "resolved"
  | "empty"
  | "dismissed";

export interface PromptSuggestionEntry {
  readonly status: PromptSuggestionEntryStatus;
  readonly text: string;
}

export interface PromptSuggestionsState {
  readonly loaded: boolean;
  readonly enabled: boolean;
  readonly saving: boolean;
  readonly error: string;
  readonly entries: Readonly<Record<string, PromptSuggestionEntry>>;
}

export function promptSuggestionKey(threadId: string, runId: string): string {
  return `${threadId}:${runId}`;
}

/** Account-scoped PromptSuggestion switch and per-(thread, run) suggestion cache. */
export interface PromptSuggestionsService {
  readonly _serviceBrand: undefined;
  readonly store: PromptSuggestionsState;
  load(): Promise<void>;
  save(enabled: boolean): Promise<void>;
  /** Requests a suggestion at most once per (threadId, runId) while the setting is enabled. */
  requestForRun(threadId: string, runId: string): void;
  /** Permanently dismisses the suggestion for (threadId, runId) (typing, paste, attach, Escape, accept, send). */
  dismiss(threadId: string, runId: string): void;
}

export const IPromptSuggestions = createDecorator<PromptSuggestionsService>(
  "dokod-prompt-suggestions",
);
