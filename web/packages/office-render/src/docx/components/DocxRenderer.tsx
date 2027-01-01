import { createDocxLayout } from "../layout/create-docx-layout";
import type {
  DocxRenderDocument,
  DocxRenderFontDefinition,
  DocxRenderSettingsSummary,
  DocxRenderStyleDefinition
} from "../model";
import { DocxLayoutPageRenderer } from "./DocxLayoutPageRenderer";

interface DocxRendererProps {
  document: DocxRenderDocument;
  maxPages?: number;
}

interface DocxDocumentProps {
  "data-attached-template-relationship-id"?: string;
  "data-comment-count"?: string;
  "data-compatibility-mode"?: string;
  "data-default-tab-stop"?: string;
  "data-document-background-color"?: string;
  "data-document-variable-count"?: string;
  "data-even-and-odd-headers"?: string;
  "data-font-alternate-name-count"?: string;
  "data-font-charset-count"?: string;
  "data-font-definition-count"?: string;
  "data-font-family-count"?: string;
  "data-font-names"?: string;
  "data-font-panose-count"?: string;
  "data-font-pitch-count"?: string;
  "data-font-signature-count"?: string;
  "data-gutter-at-top"?: string;
  "data-latent-style-count"?: string;
  "data-mirror-margins"?: string;
  "data-note-count"?: string;
  "data-numbering-definition-count"?: string;
  "data-numbering-level-count"?: string;
  "data-numbering-level-override-count"?: string;
  "data-proof-state-grammar"?: string;
  "data-proof-state-spelling"?: string;
  "data-settings-color-scheme-slot-count"?: string;
  "data-settings-color-scheme-slots"?: string;
  "data-settings-summary"?: string;
  "data-style-defaults"?: string;
  "data-style-definition-count"?: string;
  "data-table-style-region-count"?: string;
  "data-theme-font-language"?: string;
  "data-theme-font-language-bidi"?: string;
  "data-theme-font-language-east-asia"?: string;
  "data-track-revisions"?: string;
  "data-update-fields"?: string;
  "data-zoom-percent"?: string;
}

function countString(value: number): string | undefined {
  return value > 0 ? String(value) : undefined;
}

function settingsColorSchemeSlots(
  settings: DocxRenderSettingsSummary | undefined
): string[] {
  if (!settings) {
    return [];
  }

  return [
    ["accent1", settings.colorSchemeAccent1],
    ["accent2", settings.colorSchemeAccent2],
    ["accent3", settings.colorSchemeAccent3],
    ["accent4", settings.colorSchemeAccent4],
    ["accent5", settings.colorSchemeAccent5],
    ["accent6", settings.colorSchemeAccent6],
    ["background1", settings.colorSchemeBackground1],
    ["background2", settings.colorSchemeBackground2],
    ["followedHyperlink", settings.colorSchemeFollowedHyperlink],
    ["hyperlink", settings.colorSchemeHyperlink],
    ["text1", settings.colorSchemeText1],
    ["text2", settings.colorSchemeText2]
  ].flatMap(([slot, value]) => (value ? [`${slot}:${value}`] : []));
}

function listString(values: string[] | undefined): string | undefined {
  return values?.length ? values.join(" ") : undefined;
}

function uniqueValues(values: Array<string | undefined>): string[] {
  return [
    ...new Set(values.filter((value): value is string => Boolean(value)))
  ];
}

function fontSignatureCount(
  fonts: DocxRenderFontDefinition[] | undefined
): number {
  return (
    fonts?.filter(
      (font) =>
        font.signatureUsb0 ||
        font.signatureUsb1 ||
        font.signatureUsb2 ||
        font.signatureUsb3
    ).length ?? 0
  );
}

function tableStyleRegionCount(
  styles: DocxRenderStyleDefinition[] | undefined
): number {
  return (
    styles?.reduce(
      (total, style) => total + (style.tableStyleRegions?.length ?? 0),
      0
    ) ?? 0
  );
}

export function docxDocumentProps(
  document: DocxRenderDocument
): DocxDocumentProps {
  const numberingLevelCount =
    document.numberingDefinitions?.reduce(
      (total, definition) => total + (definition.levels?.length ?? 0),
      0
    ) ?? 0;
  const numberingLevelOverrideCount =
    document.numberingDefinitions?.reduce(
      (total, definition) => total + (definition.levelOverrides?.length ?? 0),
      0
    ) ?? 0;
  const colorSchemeSlots = settingsColorSchemeSlots(document.settingsSummary);
  const fontDefinitions = document.fontDefinitions ?? [];

  return {
    "data-attached-template-relationship-id":
      document.settingsSummary?.attachedTemplateRelationshipId,
    "data-comment-count": countString(document.comments?.length ?? 0),
    "data-compatibility-mode": document.settingsSummary?.compatibilityMode,
    "data-default-tab-stop": document.settingsSummary?.defaultTabStop,
    ...(document.settingsSummary?.documentBackgroundColor
      ? {
          "data-document-background-color":
            document.settingsSummary.documentBackgroundColor
        }
      : {}),
    "data-document-variable-count": countString(
      document.settingsSummary?.documentVariables?.length ?? 0
    ),
    "data-even-and-odd-headers": document.settingsSummary?.evenAndOddHeaders,
    "data-font-alternate-name-count": countString(
      fontDefinitions.filter((font) => font.alternateName).length
    ),
    "data-font-charset-count": countString(
      fontDefinitions.filter((font) => font.charset).length
    ),
    "data-font-definition-count": countString(
      document.fontDefinitions?.length ?? 0
    ),
    "data-font-family-count": countString(
      fontDefinitions.filter((font) => font.family).length
    ),
    "data-font-names": listString(
      uniqueValues(fontDefinitions.map((font) => font.name))
    ),
    "data-font-panose-count": countString(
      fontDefinitions.filter((font) => font.panose).length
    ),
    "data-font-pitch-count": countString(
      fontDefinitions.filter((font) => font.pitch).length
    ),
    "data-font-signature-count": countString(
      fontSignatureCount(fontDefinitions)
    ),
    "data-latent-style-count": document.latentStyles?.count,
    "data-gutter-at-top": document.settingsSummary?.gutterAtTop,
    "data-mirror-margins": document.settingsSummary?.mirrorMargins,
    "data-note-count": countString(document.notes?.length ?? 0),
    "data-numbering-definition-count": countString(
      document.numberingDefinitions?.length ?? 0
    ),
    "data-numbering-level-count": countString(numberingLevelCount),
    "data-numbering-level-override-count": countString(
      numberingLevelOverrideCount
    ),
    "data-proof-state-grammar": document.settingsSummary?.proofStateGrammar,
    "data-proof-state-spelling": document.settingsSummary?.proofStateSpelling,
    "data-settings-color-scheme-slot-count": countString(
      colorSchemeSlots.length
    ),
    "data-settings-color-scheme-slots": listString(colorSchemeSlots),
    "data-settings-summary": document.settingsSummary ? "1" : undefined,
    "data-style-defaults":
      document.styleDefaults?.hasParagraphProperties ||
      document.styleDefaults?.hasRunProperties
        ? "1"
        : undefined,
    "data-style-definition-count": countString(
      document.styleDefinitions?.length ?? 0
    ),
    "data-table-style-region-count": countString(
      tableStyleRegionCount(document.styleDefinitions)
    ),
    "data-theme-font-language": document.settingsSummary?.themeFontLanguage,
    "data-theme-font-language-bidi":
      document.settingsSummary?.themeFontLanguageBidi,
    "data-theme-font-language-east-asia":
      document.settingsSummary?.themeFontLanguageEastAsia,
    "data-track-revisions": document.settingsSummary?.trackRevisions,
    "data-update-fields": document.settingsSummary?.updateFields,
    "data-zoom-percent": document.settingsSummary?.zoomPercent
  };
}

export function DocxRenderer({ document, maxPages }: DocxRendererProps) {
  const layout = createDocxLayout(document);

  return (
    <article className="tsh-docx-document" {...docxDocumentProps(document)}>
      {layout.pages.slice(0, maxPages).map((page) => (
        <DocxLayoutPageRenderer
          key={page.id}
          gutterAtTop={document.settingsSummary?.gutterAtTop}
          mirrorMargins={document.settingsSummary?.mirrorMargins}
          page={page}
          pageCount={layout.pages.length}
        />
      ))}
    </article>
  );
}
