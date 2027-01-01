import type {
  DocxRenderBlock,
  DocxRenderComment,
  DocxRenderDocument,
  DocxRenderDocumentVariable,
  DocxRenderFlowBlock,
  DocxRenderFontDefinition,
  DocxRenderLatentStyles,
  DocxRenderNote,
  DocxRenderNumberingDefinition,
  DocxRenderNumberingLevel,
  DocxRenderSettingsSummary,
  DocxRenderStyleDefaults,
  DocxRenderStyleDefinition,
  DocxRenderTableStyleRegion
} from "@dokod/office-render/docx/model";
import { adaptDocxBlocks, type DocxBlockAdapterContext } from "./block-adapter";
import { isRecord } from "./guards";
import type {
  OoxmlDocxBlock,
  OoxmlDocxComment,
  OoxmlDocxDocument,
  OoxmlDocxFontDefinition,
  OoxmlDocxLatentStyles,
  OoxmlDocxNote,
  OoxmlDocxNumberingDefinition,
  OoxmlDocxNumberingLevel,
  OoxmlDocxSettingsSummary,
  OoxmlDocxStyleDefaults,
  OoxmlDocxStyleDefinition,
  OoxmlDocxTableStyleRegion
} from "./ooxml-docx-types";
import { adaptDocxPage } from "./page-adapter";
import { adaptDocxRootBlocks } from "./section-adapter";
import { adaptDocxStories } from "./story-adapter";
import {
  defaultParagraphPropertiesFromOoxml,
  defaultRunPropertiesFromOoxml
} from "./style-defaults";
import { twipsToPx } from "./units";

export interface AdaptOoxmlDocxOptions {
  resolveResourceUrl?: (
    partPath: string,
    contentType?: string
  ) => string | undefined;
}

function blocksFromModel(model: OoxmlDocxDocument): OoxmlDocxBlock[] {
  return Array.isArray(model.body) ? model.body : [];
}

function sidecarBlockContext(
  options: AdaptOoxmlDocxOptions,
  model?: OoxmlDocxDocument
): DocxBlockAdapterContext {
  return {
    listCounters: new Map(),
    numberingDefinitions: model?.numberingDefinitions,
    resolveResourceUrl: options.resolveResourceUrl,
    styleDefinitions: model?.styleDefinitions,
    themeColorScheme: model?.settingsSummary
  };
}

function adaptSidecarBlocks(
  blocks: OoxmlDocxBlock[] | undefined,
  options: AdaptOoxmlDocxOptions,
  model?: OoxmlDocxDocument
): DocxRenderFlowBlock[] {
  return adaptDocxBlocks(
    blocks ?? [],
    sidecarBlockContext(options, model)
  ).filter(
    (block: DocxRenderBlock): block is DocxRenderFlowBlock =>
      block.type !== "section"
  );
}

function adaptComments(
  comments: OoxmlDocxComment[] | undefined,
  options: AdaptOoxmlDocxOptions,
  model?: OoxmlDocxDocument
): DocxRenderComment[] | undefined {
  if (!comments?.length) {
    return undefined;
  }

  return comments.map((comment, index) => ({
    author: comment.author || undefined,
    blocks: adaptSidecarBlocks(comment.blocks, options, model),
    id: comment.id || `comment-${index}`,
    partPath: comment.partPath || undefined,
    text: comment.text || undefined
  }));
}

function adaptNotes(
  notes: OoxmlDocxNote[] | undefined,
  options: AdaptOoxmlDocxOptions,
  model?: OoxmlDocxDocument
): DocxRenderNote[] | undefined {
  if (!notes?.length) {
    return undefined;
  }

  return notes.map((note, index) => ({
    blocks: adaptSidecarBlocks(note.blocks, options, model),
    id: note.id || `note-${index}`,
    noteType: note.noteType || "note",
    partPath: note.partPath || undefined,
    text: note.text || undefined
  }));
}

function adaptStyleDefaults(
  defaults: OoxmlDocxStyleDefaults | undefined
): DocxRenderStyleDefaults | undefined {
  if (!defaults) {
    return undefined;
  }

  return {
    hasParagraphProperties: Boolean(defaults.paragraphProperties),
    hasRunProperties: Boolean(defaults.runProperties),
    source: defaults.source
  };
}

function adaptLatentStyles(
  latentStyles: OoxmlDocxLatentStyles | undefined
): DocxRenderLatentStyles | undefined {
  if (!latentStyles) {
    return undefined;
  }

  return {
    count: latentStyles.count || undefined,
    defaultLockedState: latentStyles.defaultLockedState || undefined,
    defaultQFormat: latentStyles.defaultQFormat || undefined,
    defaultSemiHidden: latentStyles.defaultSemiHidden || undefined,
    defaultUiPriority: latentStyles.defaultUiPriority || undefined,
    defaultUnhideWhenUsed: latentStyles.defaultUnhideWhenUsed || undefined,
    source: latentStyles.source
  };
}

function adaptDocumentVariables(
  variables: OoxmlDocxSettingsSummary["documentVariables"]
): DocxRenderDocumentVariable[] | undefined {
  return variables?.length
    ? variables.map((variable) => ({
        name: variable.name || undefined,
        source: variable.source,
        value: variable.value || undefined
      }))
    : undefined;
}

function adaptSettingsSummary(
  settings: OoxmlDocxSettingsSummary | undefined
): DocxRenderSettingsSummary | undefined {
  if (!settings) {
    return undefined;
  }

  return {
    attachedTemplateRelationshipId:
      settings.attachedTemplateRelationshipId || undefined,
    colorSchemeAccent1: settings.colorSchemeAccent1 || undefined,
    colorSchemeAccent2: settings.colorSchemeAccent2 || undefined,
    colorSchemeAccent3: settings.colorSchemeAccent3 || undefined,
    colorSchemeAccent4: settings.colorSchemeAccent4 || undefined,
    colorSchemeAccent5: settings.colorSchemeAccent5 || undefined,
    colorSchemeAccent6: settings.colorSchemeAccent6 || undefined,
    colorSchemeBackground1: settings.colorSchemeBackground1 || undefined,
    colorSchemeBackground2: settings.colorSchemeBackground2 || undefined,
    colorSchemeFollowedHyperlink:
      settings.colorSchemeFollowedHyperlink || undefined,
    colorSchemeHyperlink: settings.colorSchemeHyperlink || undefined,
    colorSchemeText1: settings.colorSchemeText1 || undefined,
    colorSchemeText2: settings.colorSchemeText2 || undefined,
    compatibilityMode: settings.compatibilityMode || undefined,
    defaultTabStop: settings.defaultTabStop || undefined,
    documentVariables: adaptDocumentVariables(settings.documentVariables),
    evenAndOddHeaders: settings.evenAndOddHeaders || undefined,
    gutterAtTop: settings.gutterAtTop || undefined,
    mirrorMargins: settings.mirrorMargins || undefined,
    proofStateGrammar: settings.proofStateGrammar || undefined,
    proofStateSpelling: settings.proofStateSpelling || undefined,
    source: settings.source,
    themeFontLanguage: settings.themeFontLanguage || undefined,
    themeFontLanguageBidi: settings.themeFontLanguageBidi || undefined,
    themeFontLanguageEastAsia: settings.themeFontLanguageEastAsia || undefined,
    trackRevisions: settings.trackRevisions || undefined,
    updateFields: settings.updateFields || undefined,
    zoomPercent: settings.zoomPercent || undefined
  };
}

function adaptFontDefinitions(
  definitions: OoxmlDocxFontDefinition[] | undefined
): DocxRenderFontDefinition[] | undefined {
  return definitions?.length
    ? definitions.map((font) => ({
        alternateName: font.alternateName || undefined,
        charset: font.charset || undefined,
        family: font.family || undefined,
        name: font.name || undefined,
        panose: font.panose || undefined,
        pitch: font.pitch || undefined,
        source: font.source,
        ...(font.signatureUsb0 ? { signatureUsb0: font.signatureUsb0 } : {}),
        ...(font.signatureUsb1 ? { signatureUsb1: font.signatureUsb1 } : {}),
        ...(font.signatureUsb2 ? { signatureUsb2: font.signatureUsb2 } : {}),
        ...(font.signatureUsb3 ? { signatureUsb3: font.signatureUsb3 } : {})
      }))
    : undefined;
}

function adaptNumberingLevel(
  level: OoxmlDocxNumberingLevel
): DocxRenderNumberingLevel {
  return {
    source: level.source,
    ...(level.fontAscii ? { fontAscii: level.fontAscii } : {}),
    ...(level.fontCs ? { fontCs: level.fontCs } : {}),
    ...(level.fontEastAsia ? { fontEastAsia: level.fontEastAsia } : {}),
    ...(level.fontHAnsi ? { fontHAnsi: level.fontHAnsi } : {}),
    ...(level.format ? { format: level.format } : {}),
    ...(level.indentFirstLine
      ? { indentFirstLine: level.indentFirstLine }
      : {}),
    ...(level.indentHanging ? { indentHanging: level.indentHanging } : {}),
    ...(level.indentLeft ? { indentLeft: level.indentLeft } : {}),
    ...(level.isLegal ? { isLegal: level.isLegal } : {}),
    ...(level.justification ? { justification: level.justification } : {}),
    ...(level.level ? { level: level.level } : {}),
    ...(level.runBold ? { runBold: level.runBold } : {}),
    ...(level.runColor ? { runColor: level.runColor } : {}),
    ...(level.runItalic ? { runItalic: level.runItalic } : {}),
    ...(level.runPosition ? { runPosition: level.runPosition } : {}),
    ...(level.runSize ? { runSize: level.runSize } : {}),
    ...(level.start ? { start: level.start } : {}),
    ...(level.suffix ? { suffix: level.suffix } : {}),
    ...(level.text ? { text: level.text } : {})
  };
}

function adaptNumberingDefinitions(
  definitions: OoxmlDocxNumberingDefinition[] | undefined
): DocxRenderNumberingDefinition[] | undefined {
  return definitions?.length
    ? definitions.map((definition) => ({
        abstractNumberingId: definition.abstractNumberingId || undefined,
        levelOverrides: definition.levelOverrides?.length
          ? definition.levelOverrides.map(adaptNumberingLevel)
          : undefined,
        levels: definition.levels?.length
          ? definition.levels.map(adaptNumberingLevel)
          : undefined,
        numberingId: definition.numberingId || undefined,
        source: definition.source
      }))
    : undefined;
}

function adaptTableStyleRegion(
  region: OoxmlDocxTableStyleRegion
): DocxRenderTableStyleRegion {
  return {
    paragraphAlignment: region.paragraphAlignment || undefined,
    paragraphProperties: region.paragraphProperties ?? undefined,
    runBold: region.runBold || undefined,
    runColor: region.runColor || undefined,
    runItalic: region.runItalic || undefined,
    runProperties: region.runProperties ?? undefined,
    source: region.source,
    tableCellProperties: region.tableCellProperties ?? undefined,
    tableRowProperties: region.tableRowProperties ?? undefined,
    tableCellShadingFill: region.tableCellShadingFill || undefined,
    tableCellVerticalAlign: region.tableCellVerticalAlign || undefined,
    tableShadingFill: region.tableShadingFill || undefined,
    type: region.type || undefined
  };
}

function adaptStyleDefinitions(
  definitions: OoxmlDocxStyleDefinition[] | undefined
): DocxRenderStyleDefinition[] | undefined {
  if (!definitions?.length) {
    return undefined;
  }

  return definitions.map((style) => ({
    aliases: style.aliases || undefined,
    autoRedefine: style.autoRedefine || undefined,
    basedOn: style.basedOn || undefined,
    customStyle: style.customStyle || undefined,
    default: style.default || undefined,
    hidden: style.hidden || undefined,
    link: style.link || undefined,
    locked: style.locked || undefined,
    name: style.name || undefined,
    next: style.next || undefined,
    personal: style.personal || undefined,
    personalCompose: style.personalCompose || undefined,
    personalReply: style.personalReply || undefined,
    qFormat: style.qFormat || undefined,
    semiHidden: style.semiHidden || undefined,
    source: style.source,
    styleId: style.styleId || undefined,
    tableProperties: style.tableProperties ?? undefined,
    tableStyleRegions: style.tableStyleRegions?.length
      ? style.tableStyleRegions.map(adaptTableStyleRegion)
      : undefined,
    type: style.type || undefined,
    uiPriority: style.uiPriority || undefined,
    unhideWhenUsed: style.unhideWhenUsed || undefined
  }));
}

function adapterContextFromDocument(
  documentModel: OoxmlDocxDocument,
  options: AdaptOoxmlDocxOptions
): DocxBlockAdapterContext {
  return {
    backgroundColor: documentModel.background?.color,
    defaultTabStopPx: twipsToPx(documentModel.settingsSummary?.defaultTabStop),
    defaultParagraphProperties: defaultParagraphPropertiesFromOoxml(
      documentModel.styleDefaults
    ),
    defaultRunProperties: defaultRunPropertiesFromOoxml(
      documentModel.styleDefaults
    ),
    listCounters: new Map(),
    numberingDefinitions: documentModel.numberingDefinitions,
    resolveResourceUrl: options.resolveResourceUrl,
    styleDefinitions: documentModel.styleDefinitions,
    themeColorScheme: documentModel.settingsSummary,
    themeFormatScheme: documentModel.themeFormatScheme
  };
}

export function adaptOoxmlDocxToRenderDocument(
  model: unknown,
  options: AdaptOoxmlDocxOptions = {}
): DocxRenderDocument {
  if (!isRecord(model) || model.kind !== "document") {
    throw new Error("OOXML adapter expected a document model");
  }

  const documentModel = model as OoxmlDocxDocument;
  const blocks = blocksFromModel(documentModel);
  const storySet = adaptDocxStories(
    documentModel.stories,
    adapterContextFromDocument(documentModel, options)
  );

  return {
    blocks: adaptDocxRootBlocks(
      blocks,
      adapterContextFromDocument(documentModel, options),
      storySet,
      documentModel.settingsSummary
    ),
    comments: adaptComments(documentModel.comments, options, documentModel),
    fontDefinitions: adaptFontDefinitions(documentModel.fontDefinitions),
    kind: "docx-render-document",
    latentStyles: adaptLatentStyles(documentModel.latentStyles),
    notes: adaptNotes(documentModel.notes, options, documentModel),
    numberingDefinitions: adaptNumberingDefinitions(
      documentModel.numberingDefinitions
    ),
    page: adaptDocxPage(blocks, documentModel.background?.color),
    settingsSummary: adaptSettingsSummary(documentModel.settingsSummary),
    styleDefaults: adaptStyleDefaults(documentModel.styleDefaults),
    styleDefinitions: adaptStyleDefinitions(documentModel.styleDefinitions)
  };
}

export type { OoxmlDocxDocument } from "./ooxml-docx-types";
