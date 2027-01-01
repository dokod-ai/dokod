const EAST_ASIAN_TEXT_PATTERN =
  /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/u;
const COMPLEX_SCRIPT_TEXT_PATTERN =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u;

export interface OoxmlFontSlots {
  ascii?: string;
  complexScript?: string;
  eastAsia?: string;
  hAnsi?: string;
}

function optionalFontFamily(value: string | undefined): string | undefined {
  const fontFamily = value?.trim();
  return fontFamily ? fontFamily : undefined;
}

export function ooxmlFontFamilyForText(
  text: string | undefined,
  fonts: OoxmlFontSlots
): string | undefined {
  const ascii = optionalFontFamily(fonts.ascii);
  const hAnsi = optionalFontFamily(fonts.hAnsi);
  const eastAsia = optionalFontFamily(fonts.eastAsia);
  const complexScript = optionalFontFamily(fonts.complexScript);

  if (text && COMPLEX_SCRIPT_TEXT_PATTERN.test(text) && complexScript) {
    return complexScript;
  }

  if (text && EAST_ASIAN_TEXT_PATTERN.test(text) && eastAsia) {
    return eastAsia;
  }

  return ascii || hAnsi || eastAsia || complexScript;
}
