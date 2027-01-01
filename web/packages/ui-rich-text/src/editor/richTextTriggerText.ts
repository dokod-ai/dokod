import {
  createDefaultRichTextI18nRuntime,
  type RichTextI18nRuntime
} from "../i18n/richTextI18n.ts";

export interface RichTextTriggerTextOverrides {
  removeReferenceActionLabel?: string;
}

export interface ResolvedRichTextTriggerText {
  removeReferenceActionLabel: string;
}

const defaultRichTextI18n = createDefaultRichTextI18nRuntime();

export function resolveRichTextTriggerText(
  overrides?: RichTextTriggerTextOverrides,
  removeDecorationAriaLabel?: string,
  i18n: RichTextI18nRuntime = defaultRichTextI18n
): ResolvedRichTextTriggerText {
  return {
    removeReferenceActionLabel:
      removeDecorationAriaLabel?.trim() ||
      overrides?.removeReferenceActionLabel?.trim() ||
      i18n.t("richTextAt.removeReferenceActionLabel")
  };
}

export const defaultRichTextTriggerText = resolveRichTextTriggerText();
