export const MAX_PREFERENCE_NOTE_LENGTH = 500;

export interface TaskPreferenceQuickTemplateSpec {
  readonly id: string;
  readonly labelKey: string;
  readonly textKey: string;
}

export interface ResolvedTaskPreferenceQuickTemplate {
  readonly id: string;
  readonly label: string;
  readonly text: string;
  readonly ready: boolean;
}

export const TASK_PREFERENCE_QUICK_TEMPLATES: readonly TaskPreferenceQuickTemplateSpec[] = [
  {
    id: "match-complexity",
    labelKey: "assistant.taskPreference.templates.matchComplexityLabel",
    textKey: "assistant.taskPreference.templates.matchComplexityText",
  },
  {
    id: "peer-review",
    labelKey: "assistant.taskPreference.templates.peerReviewLabel",
    textKey: "assistant.taskPreference.templates.peerReviewText",
  },
  {
    id: "low-quota-switch",
    labelKey: "assistant.taskPreference.templates.lowQuotaSwitchLabel",
    textKey: "assistant.taskPreference.templates.lowQuotaSwitchText",
  },
  {
    id: "cloud-browser-testing",
    labelKey: "assistant.taskPreference.templates.cloudBrowserTestingLabel",
    textKey: "assistant.taskPreference.templates.cloudBrowserTestingText",
  },
];

/**
 * Resolves quick-insert preference templates and marks a template ready only
 * when `assistantSettings` is loaded and neither label nor text fell back to
 * its raw translation key.
 */
export function resolveTaskPreferenceQuickTemplates(
  translate: (key: string) => string,
  namespaceLoaded: boolean,
): readonly ResolvedTaskPreferenceQuickTemplate[] {
  return TASK_PREFERENCE_QUICK_TEMPLATES.map((spec) => {
    const label = translate(spec.labelKey);
    const text = translate(spec.textKey);
    const ready =
      namespaceLoaded &&
      label.trim().length > 0 &&
      label !== spec.labelKey &&
      text.trim().length > 0 &&
      text !== spec.textKey;
    return {
      id: spec.id,
      label,
      text,
      ready,
    };
  });
}

export function limitPreferenceNote(value: string): string {
  return Array.from(value).slice(0, MAX_PREFERENCE_NOTE_LENGTH).join("");
}

export function hasPreferenceTemplateLine(current: string, addition: string): boolean {
  const normalized = addition.trim();
  if (!normalized) return true;
  return current.includes(normalized);
}

/**
 * Appends a quick-insert template line to a preference note textarea:
 * - Empty / whitespace-only input receives the template directly.
 * - Already-present template text is skipped so repeated clicks do not duplicate lines.
 * - Non-empty input trims trailing whitespace/newlines before joining with a single `\n`
 *   so repeated quick inserts never create duplicate blank lines.
 */
export function appendPreferenceTemplateLine(current: string, addition: string): string {
  if (hasPreferenceTemplateLine(current, addition)) {
    return limitPreferenceNote(current);
  }
  const normalizedAddition = addition.trim();
  const trimmedEnd = current.replace(/[ \t\r\n]+$/u, "");
  if (!trimmedEnd.trim()) {
    return limitPreferenceNote(normalizedAddition);
  }
  return limitPreferenceNote(`${trimmedEnd}\n${normalizedAddition}`);
}

/** What inserting a template would leave of the note and add to it; null when the note has no room or has it already. */
export function previewPreferenceTemplateLine(
  current: string,
  addition: string,
): { readonly kept: string; readonly added: string } | null {
  if (hasPreferenceTemplateLine(current, addition)) return null;
  const next = appendPreferenceTemplateLine(current, addition);
  const kept = current.trim() ? current.replace(/[ \t\r\n]+$/u, "") : "";
  const added = next.slice(kept.length);
  return added.trim() ? { kept, added } : null;
}
