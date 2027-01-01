import { isRecord } from "./guards";
import type {
  OoxmlDocxStyleDefaults,
  OoxmlDocxStyleDefinition,
  OoxmlParagraphFrameProperties
} from "./ooxml-docx-types";

type ParagraphBorderSide = "Between" | "Bottom" | "Left" | "Right" | "Top";
type ParagraphBorderProperties = {
  [K in `border${ParagraphBorderSide}${"Color" | "Size" | "Space" | "Style"}`]?: string;
};

export interface OoxmlDefaultParagraphProperties
  extends ParagraphBorderProperties {
  alignment?: string;
  contextualSpacing?: string;
  framePr?: OoxmlParagraphFrameProperties;
  indentFirstLine?: string;
  indentFirstLineChars?: string;
  indentHanging?: string;
  indentHangingChars?: string;
  indentLeft?: string;
  indentLeftChars?: string;
  indentRight?: string;
  indentRightChars?: string;
  keepLines?: string;
  keepNext?: string;
  numberingId?: string;
  numberingLevel?: string;
  outlineLevel?: string;
  pageBreakBefore?: string;
  shadingFill?: string;
  spacingAfter?: string;
  spacingAfterAutospacing?: string;
  spacingAfterLines?: string;
  spacingBefore?: string;
  spacingBeforeAutospacing?: string;
  spacingBeforeLines?: string;
  spacingLine?: string;
  spacingLineRule?: string;
}

export interface OoxmlDefaultRunProperties {
  bold?: string;
  caps?: string;
  characterScale?: string;
  characterSpacing?: string;
  color?: string;
  dstrike?: string;
  fontAscii?: string;
  fontComplexScript?: string;
  fontEastAsia?: string;
  fontHAnsi?: string;
  highlight?: string;
  italic?: string;
  language?: string;
  languageBidi?: string;
  languageEastAsia?: string;
  position?: string;
  shadingFill?: string;
  size?: string;
  smallCaps?: string;
  strike?: string;
  underline?: string;
  underlineColor?: string;
  vanish?: string;
  vertAlign?: string;
}

/**
 * Reads one value from an element's properties as the parser writes them:
 * child elements by name, each with its attributes, e.g. `{ind: {left: "720"}}`.
 */
export function ooxmlProperty(
  properties: unknown,
  ...path: string[]
): string | undefined {
  let current = properties;
  for (const key of path) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[key];
  }
  return typeof current === "string" ? current.trim() || undefined : undefined;
}

function normalizedBuiltInStyleName(
  value: string | undefined
): string | undefined {
  return value?.replace(/[\s_-]+/gu, "").toLowerCase();
}

export function builtInHeadingOutlineLevelFromStyleText(
  ...values: Array<string | undefined>
): string | undefined {
  for (const value of values) {
    const match = /^heading([1-9])$/u.exec(
      normalizedBuiltInStyleName(value) ?? ""
    );
    if (match?.[1]) {
      return String(Number(match[1]) - 1);
    }
  }
  return undefined;
}

function builtInHeadingOutlineLevelFromStyle(
  style: OoxmlDocxStyleDefinition
): string | undefined {
  if (style.type && style.type !== "paragraph") {
    return undefined;
  }
  return builtInHeadingOutlineLevelFromStyleText(style.styleId, style.name);
}

// Every paragraph, run and cell reads the same style objects, so each is read
// once. Callers share the result and must not write into it.
function cachedByObject<S, T>(read: (source: S) => T): (source: S) => T {
  const results = new WeakMap<object, T>();
  return (source) => {
    if (typeof source !== "object" || !source) {
      return read(source);
    }
    if (!results.has(source)) {
      results.set(source, read(source));
    }
    return results.get(source) as T;
  };
}

function definedValues<T extends object>(properties: T): T | undefined {
  return Object.values(properties as Record<string, unknown>).some(
    (value) => value !== undefined
  )
    ? properties
    : undefined;
}

function readParagraphProperties(
  properties: unknown
): OoxmlDefaultParagraphProperties | undefined {
  const read = (...path: string[]) => ooxmlProperty(properties, ...path);
  const border = (side: string, attribute: string) =>
    read("pBdr", side, attribute);
  const framePr = isRecord(properties) ? properties.framePr : undefined;
  return definedValues<OoxmlDefaultParagraphProperties>({
    alignment: read("jc", "val"),
    borderBetweenColor: border("between", "color"),
    borderBetweenSize: border("between", "sz"),
    borderBetweenSpace: border("between", "space"),
    borderBetweenStyle: border("between", "val"),
    borderBottomColor: border("bottom", "color"),
    borderBottomSize: border("bottom", "sz"),
    borderBottomSpace: border("bottom", "space"),
    borderBottomStyle: border("bottom", "val"),
    borderLeftColor: border("left", "color"),
    borderLeftSize: border("left", "sz"),
    borderLeftSpace: border("left", "space"),
    borderLeftStyle: border("left", "val"),
    borderRightColor: border("right", "color"),
    borderRightSize: border("right", "sz"),
    borderRightSpace: border("right", "space"),
    borderRightStyle: border("right", "val"),
    borderTopColor: border("top", "color"),
    borderTopSize: border("top", "sz"),
    borderTopSpace: border("top", "space"),
    borderTopStyle: border("top", "val"),
    contextualSpacing: read("contextualSpacing", "val"),
    framePr: isRecord(framePr)
      ? (framePr as OoxmlParagraphFrameProperties)
      : undefined,
    indentFirstLine: read("ind", "firstLine"),
    indentFirstLineChars: read("ind", "firstLineChars"),
    indentHanging: read("ind", "hanging"),
    indentHangingChars: read("ind", "hangingChars"),
    indentLeft: read("ind", "left") ?? read("ind", "start"),
    indentLeftChars: read("ind", "leftChars") ?? read("ind", "startChars"),
    indentRight: read("ind", "right") ?? read("ind", "end"),
    indentRightChars: read("ind", "rightChars") ?? read("ind", "endChars"),
    keepLines: read("keepLines", "val"),
    keepNext: read("keepNext", "val"),
    numberingId: read("numPr", "numId", "val"),
    numberingLevel: read("numPr", "ilvl", "val"),
    outlineLevel: read("outlineLvl", "val"),
    pageBreakBefore: read("pageBreakBefore", "val"),
    shadingFill: read("shd", "fill"),
    spacingAfter: read("spacing", "after"),
    spacingAfterAutospacing: read("spacing", "afterAutospacing"),
    spacingAfterLines: read("spacing", "afterLines"),
    spacingBefore: read("spacing", "before"),
    spacingBeforeAutospacing: read("spacing", "beforeAutospacing"),
    spacingBeforeLines: read("spacing", "beforeLines"),
    spacingLine: read("spacing", "line"),
    spacingLineRule: read("spacing", "lineRule")
  });
}

export const paragraphPropertiesFromOoxml = cachedByObject(
  readParagraphProperties
);

export function defaultParagraphPropertiesFromOoxml(
  defaults: OoxmlDocxStyleDefaults | undefined
): OoxmlDefaultParagraphProperties | undefined {
  return paragraphPropertiesFromOoxml(defaults?.paragraphProperties);
}

function readRunProperties(
  properties: unknown
): OoxmlDefaultRunProperties | undefined {
  const read = (...path: string[]) => ooxmlProperty(properties, ...path);
  return definedValues<OoxmlDefaultRunProperties>({
    bold: read("b", "val"),
    caps: read("caps", "val"),
    characterScale: read("w", "val"),
    characterSpacing: read("spacing", "val"),
    color: read("color", "val"),
    dstrike: read("dstrike", "val"),
    fontAscii: read("rFonts", "ascii"),
    fontComplexScript: read("rFonts", "cs"),
    fontEastAsia: read("rFonts", "eastAsia"),
    fontHAnsi: read("rFonts", "hAnsi"),
    highlight: read("highlight", "val"),
    italic: read("i", "val"),
    language: read("lang", "val"),
    languageBidi: read("lang", "bidi"),
    languageEastAsia: read("lang", "eastAsia"),
    position: read("position", "val"),
    shadingFill: read("shd", "fill"),
    size: read("sz", "val"),
    smallCaps: read("smallCaps", "val"),
    strike: read("strike", "val"),
    underline: read("u", "val"),
    underlineColor: read("u", "color"),
    vanish: read("vanish", "val"),
    vertAlign: read("vertAlign", "val")
  });
}

export const runPropertiesFromOoxml = cachedByObject(readRunProperties);

export function defaultRunPropertiesFromOoxml(
  defaults: OoxmlDocxStyleDefaults | undefined
): OoxmlDefaultRunProperties | undefined {
  return runPropertiesFromOoxml(defaults?.runProperties);
}

export function mergeParagraphProperties(
  ...properties: Array<OoxmlDefaultParagraphProperties | undefined>
): OoxmlDefaultParagraphProperties | undefined {
  const merged: OoxmlDefaultParagraphProperties = {};
  for (const property of properties) {
    for (const [key, value] of Object.entries(property ?? {})) {
      if (value !== undefined) {
        merged[key as keyof OoxmlDefaultParagraphProperties] = value;
      }
    }
  }
  return definedValues(merged);
}

export function mergeRunProperties(
  ...properties: Array<OoxmlDefaultRunProperties | undefined>
): OoxmlDefaultRunProperties | undefined {
  const merged: OoxmlDefaultRunProperties = {};
  for (const property of properties) {
    for (const [key, value] of Object.entries(property ?? {})) {
      if (value !== undefined) {
        merged[key as keyof OoxmlDefaultRunProperties] = value;
      }
    }
  }
  return definedValues(merged);
}

function readStylesById(
  definitions: OoxmlDocxStyleDefinition[] | undefined
): Map<string, OoxmlDocxStyleDefinition> {
  const styles = new Map<string, OoxmlDocxStyleDefinition>();
  for (const style of definitions ?? []) {
    if (style.styleId) {
      styles.set(style.styleId, style);
    }
  }
  return styles;
}

const styleById = cachedByObject(readStylesById);

function styleChainFromId(
  styles: Map<string, OoxmlDocxStyleDefinition>,
  styleId: string | undefined,
  seen = new Set<string>()
): OoxmlDocxStyleDefinition[] {
  if (!styleId || seen.has(styleId)) {
    return [];
  }

  seen.add(styleId);
  const style = styles.get(styleId);
  if (!style) {
    return [];
  }

  return [...styleChainFromId(styles, style.basedOn, seen), style];
}

function isTruthyOoxml(value: string | undefined): boolean {
  return (
    value !== undefined &&
    !["0", "false", "none", "off"].includes(value.trim().toLowerCase())
  );
}

function defaultStyleIdForType(
  definitions: OoxmlDocxStyleDefinition[] | undefined,
  styleType: OoxmlDocxStyleDefinition["type"] | undefined
): string | undefined {
  if (!styleType) {
    return undefined;
  }
  return definitions?.find(
    (style) =>
      style.type === styleType && isTruthyOoxml(style.default) && style.styleId
  )?.styleId;
}

export function docxStyleChainFromDefinitions(options: {
  resolvedStyleChain?: string[];
  styleDefinitions?: OoxmlDocxStyleDefinition[];
  styleId?: string;
  styleType?: OoxmlDocxStyleDefinition["type"];
}): OoxmlDocxStyleDefinition[] {
  const styles = styleById(options.styleDefinitions);
  return options.resolvedStyleChain?.length
    ? options.resolvedStyleChain.flatMap((styleId) => styles.get(styleId) ?? [])
    : styleChainFromId(
        styles,
        options.styleId ??
          defaultStyleIdForType(options.styleDefinitions, options.styleType)
      );
}

export function paragraphPropertiesFromStyleChain(options: {
  resolvedStyleChain?: string[];
  styleDefinitions?: OoxmlDocxStyleDefinition[];
  styleId?: string;
}): OoxmlDefaultParagraphProperties | undefined {
  return mergeParagraphProperties(
    ...docxStyleChainFromDefinitions({
      ...options,
      styleType: "paragraph"
    }).map((style) =>
      mergeParagraphProperties(
        { outlineLevel: builtInHeadingOutlineLevelFromStyle(style) },
        paragraphPropertiesFromOoxml(style.paragraphProperties)
      )
    )
  );
}

export function runPropertiesFromStyleChain(options: {
  resolvedStyleChain?: string[];
  styleDefinitions?: OoxmlDocxStyleDefinition[];
  styleId?: string;
  styleType?: OoxmlDocxStyleDefinition["type"];
}): OoxmlDefaultRunProperties | undefined {
  return mergeRunProperties(
    ...docxStyleChainFromDefinitions(options).map((style) => {
      const properties = runPropertiesFromOoxml(style.runProperties);
      if (
        options.styleType !== "character" ||
        properties?.highlight === undefined
      ) {
        return properties;
      }

      const { highlight: _ignoredHighlight, ...rest } = properties;
      return definedValues(rest);
    })
  );
}
