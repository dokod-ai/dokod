import { dokoAppearance, dokoIcon } from "./assistant-avatar/flowAppearance";
import { proxy } from "valtio/vanilla";
import { isDocumentDarkTheme } from "../../../shared/useDocumentDarkTheme";
import {
  AVATAR_COLOR_BY_ID,
  DEFAULT_AVATAR_COLOR,
  renderStaticAssistantSvgDataUrl,
  type AssistantAvatarColorId,
  type AssistantAvatarColorDef,
} from "./assistant-avatar";

export type {
  AssistantAvatarColorId,
  AssistantAvatarColorDef,
} from "./assistant-avatar";

export {
  AVATAR_COLORS,
  DEFAULT_AVATAR_COLOR,
} from "./assistant-avatar";

import {
  ASSISTANT_DISPLAY_NAME,
  ASSISTANT_IDENTITY_STORAGE_KEY,
  parseStoredAssistantIdentityProfile,
  resolveAssistantLocalizedNameSuffix,
} from "./assistantIdentityStorage";

export { ASSISTANT_DISPLAY_NAME, resolveAssistantLocalizedNameSuffix };

export type AssistantAvatarPresetId = AssistantAvatarColorId;

export interface AssistantIdentityProfile {
  presetId: AssistantAvatarPresetId | null;
}

const IDENTITY_VALIDATORS = {
  isColorId: (value: string): value is AssistantAvatarColorId => AVATAR_COLOR_BY_ID.has(value),
} as const;

function loadStoredAssistantIdentityProfile(): AssistantIdentityProfile {
  try {
    const raw =
      typeof window !== "undefined"
        ? window.localStorage.getItem(ASSISTANT_IDENTITY_STORAGE_KEY)
        : null;
    return parseStoredAssistantIdentityProfile(raw, IDENTITY_VALIDATORS);
  } catch {
    return {
      presetId: null,
    };
  }
}

export const assistantIdentityProfileStore = proxy<AssistantIdentityProfile>(loadStoredAssistantIdentityProfile());

/** Default color when the user has not chosen a preset: adaptive monochrome ink on both light and dark themes. */
export function defaultAssistantAvatarColor(): AssistantAvatarColorId {
  return DEFAULT_AVATAR_COLOR;
}

export function resolveAssistantAvatar(
  profile: { readonly presetId?: string | null },
  options?: { readonly frontFacing?: boolean; readonly darkTheme?: boolean },
): {
  readonly src: string;
  readonly colorId: AssistantAvatarColorId;
  readonly color: AssistantAvatarColorDef;
} {
  const darkTheme = options?.darkTheme ?? isDocumentDarkTheme();
  const fallbackColorId = defaultAssistantAvatarColor();
  const colorId: AssistantAvatarColorId =
    profile.presetId && AVATAR_COLOR_BY_ID.has(profile.presetId)
      ? (profile.presetId as AssistantAvatarColorId)
      : fallbackColorId;
  const color = AVATAR_COLOR_BY_ID.get(colorId) ?? AVATAR_COLOR_BY_ID.get(fallbackColorId)!;

  return {
    src: dokoAppearance.form === "classic" ? renderStaticAssistantSvgDataUrl({
      colorId,
      frontFacing: options?.frontFacing,
      darkTheme,
    }) : dokoIcon(darkTheme),
    colorId,
    color,
  };
}
