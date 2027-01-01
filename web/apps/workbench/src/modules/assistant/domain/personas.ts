import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";

export const MAX_CUSTOM_PERSONAS = 10;
export const MAX_PERSONA_NAME_RUNES = 40;
export const MAX_PERSONA_PROMPT_RUNES = 4000;

export interface CustomPersonaDraft {
  readonly id?: string;
  readonly name: string;
  readonly prompt: string;
}

export type PersonaFieldError = "required" | "tooLong" | "invalidControl";

export interface CustomPersonaValidation {
  readonly valid: boolean;
  readonly nameRunes: number;
  readonly promptRunes: number;
  readonly nameError: PersonaFieldError | null;
  readonly promptError: PersonaFieldError | null;
}

export function countRunes(value: string): number {
  return Array.from(value).length;
}

function hasDisallowedControl(value: string, allowMultiline: boolean): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (allowMultiline && (code === 0x0a || code === 0x0d || code === 0x09)) {
      continue;
    }
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function validateField(
  raw: string,
  maxRunes: number,
  allowMultiline: boolean,
): { readonly runes: number; readonly error: PersonaFieldError | null } {
  const normalized = allowMultiline ? raw.replace(/\r\n?/g, "\n") : raw;
  const trimmed = normalized.trim();
  const runes = countRunes(trimmed);
  if (hasDisallowedControl(normalized, allowMultiline)) {
    return { runes, error: "invalidControl" };
  }
  if (runes === 0) {
    return { runes: 0, error: "required" };
  }
  if (runes > maxRunes) {
    return { runes, error: "tooLong" };
  }
  return { runes, error: null };
}

export function validateCustomPersonaDraft(draft: CustomPersonaDraft): CustomPersonaValidation {
  const name = validateField(draft.name, MAX_PERSONA_NAME_RUNES, false);
  const prompt = validateField(draft.prompt, MAX_PERSONA_PROMPT_RUNES, true);
  return {
    valid: !name.error && !prompt.error,
    nameRunes: name.runes,
    promptRunes: prompt.runes,
    nameError: name.error,
    promptError: prompt.error,
  };
}

/** A persona prompt as plain text for the card preview. */
export function personaPromptPreview(prompt: string): string {
  const lines = prompt
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    // Horizontal rules carry no text.
    .filter((line) => !/^(?:[-*_]\s*){3,}$/.test(line));
  return stripMarkdownForPlainText(lines.join("\n"), { stripFencedCode: false });
}
