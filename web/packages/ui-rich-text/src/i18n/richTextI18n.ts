import {
  createI18nRuntime,
  createScopedI18nRuntime,
  type I18nDictionary,
  type I18nRuntime
} from "@dokod/ui-i18n-runtime";

export const richTextI18nNamespace = "richText";

const richTextEn = {
  richTextAt: {
    removeReferenceActionLabel: "Remove reference"
  }
} as const satisfies I18nDictionary;

export type RichTextI18nKey = "richTextAt.removeReferenceActionLabel";

export type RichTextI18nRuntime = I18nRuntime<RichTextI18nKey>;

const defaultRichTextI18n = createI18nRuntime({
  dictionaries: [{ [richTextI18nNamespace]: richTextEn }]
});

export function createRichTextI18nRuntime(
  runtime?: I18nRuntime<string>
): RichTextI18nRuntime {
  return createScopedI18nRuntime<RichTextI18nKey>(
    runtime ?? defaultRichTextI18n,
    richTextI18nNamespace
  );
}

export function createDefaultRichTextI18nRuntime(): RichTextI18nRuntime {
  return createRichTextI18nRuntime();
}
