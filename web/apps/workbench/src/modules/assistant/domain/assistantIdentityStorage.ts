export const ASSISTANT_DISPLAY_NAME = "doko";

export function resolveAssistantLocalizedNameSuffix(
  displayName: string,
  localizedSuffix: string,
): string {
  if (displayName !== ASSISTANT_DISPLAY_NAME) return "";
  return localizedSuffix.trim() ? localizedSuffix : "";
}

export const ASSISTANT_IDENTITY_STORAGE_KEY = "dokod:assistant-identity-profile";

export interface StoredAssistantAvatarAppearance<TColor extends string> {
  presetId: TColor | null;
}

export interface StoredAssistantAvatarValidators<TColor extends string> {
  readonly isColorId: (value: string) => value is TColor;
}

/**
 * Parses persisted assistant avatar appearance from storage. Only a valid
 * `presetId` is read; anything else falls back to the circular orb with the
 * default color preset and fixed display name (`doko`).
 */
export function parseStoredAssistantIdentityProfile<TColor extends string>(
  raw: string | null,
  validators: StoredAssistantAvatarValidators<TColor>,
): StoredAssistantAvatarAppearance<TColor> {
  const fallback: StoredAssistantAvatarAppearance<TColor> = {
    presetId: null,
  };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return fallback;
    const presetId =
      typeof parsed.presetId === "string" && validators.isColorId(parsed.presetId)
        ? parsed.presetId
        : null;
    return { presetId };
  } catch {
    return fallback;
  }
}

