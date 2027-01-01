import type { OoxmlDocxParagraph } from "./ooxml-docx-types";

export function hasSectionPageBorder(paragraph: OoxmlDocxParagraph): boolean {
  return Boolean(
    paragraph.pageBorderDisplay ||
    paragraph.pageBorderOffsetFrom ||
    paragraph.pageBorderZOrder ||
    paragraph.pageBorderTopStyle ||
    paragraph.pageBorderTopColor ||
    paragraph.pageBorderTopSize ||
    paragraph.pageBorderTopSpace ||
    paragraph.pageBorderTopShadow ||
    paragraph.pageBorderTopFrame ||
    paragraph.pageBorderTopThemeColor ||
    paragraph.pageBorderTopThemeShade ||
    paragraph.pageBorderTopThemeTint ||
    paragraph.pageBorderRightStyle ||
    paragraph.pageBorderRightColor ||
    paragraph.pageBorderRightSize ||
    paragraph.pageBorderRightSpace ||
    paragraph.pageBorderRightShadow ||
    paragraph.pageBorderRightFrame ||
    paragraph.pageBorderRightThemeColor ||
    paragraph.pageBorderRightThemeShade ||
    paragraph.pageBorderRightThemeTint ||
    paragraph.pageBorderBottomStyle ||
    paragraph.pageBorderBottomColor ||
    paragraph.pageBorderBottomSize ||
    paragraph.pageBorderBottomSpace ||
    paragraph.pageBorderBottomShadow ||
    paragraph.pageBorderBottomFrame ||
    paragraph.pageBorderBottomThemeColor ||
    paragraph.pageBorderBottomThemeShade ||
    paragraph.pageBorderBottomThemeTint ||
    paragraph.pageBorderLeftStyle ||
    paragraph.pageBorderLeftColor ||
    paragraph.pageBorderLeftSize ||
    paragraph.pageBorderLeftSpace ||
    paragraph.pageBorderLeftShadow ||
    paragraph.pageBorderLeftFrame ||
    paragraph.pageBorderLeftThemeColor ||
    paragraph.pageBorderLeftThemeShade ||
    paragraph.pageBorderLeftThemeTint
  );
}

export function hasSectionSetup(paragraph: OoxmlDocxParagraph): boolean {
  return Boolean(
    paragraph.pageWidth ||
    paragraph.pageHeight ||
    paragraph.marginTop ||
    paragraph.marginRight ||
    paragraph.marginBottom ||
    paragraph.marginLeft ||
    paragraph.marginHeader ||
    paragraph.marginFooter ||
    paragraph.marginGutter ||
    paragraph.columns ||
    paragraph.columnSpace ||
    paragraph.columnsEqualWidth ||
    paragraph.columnsSeparator ||
    paragraph.columnDefinitions?.length ||
    paragraph.sectionType ||
    paragraph.sectionBidi ||
    paragraph.sectionFormProtection ||
    paragraph.sectionRtlGutter ||
    paragraph.titlePage ||
    paragraph.pageNumberStart ||
    paragraph.pageNumberFormat ||
    paragraph.pageNumberChapterSeparator ||
    paragraph.pageNumberChapterStyle ||
    paragraph.paperSourceFirst ||
    paragraph.paperSourceOther ||
    paragraph.lineNumberStart ||
    paragraph.lineNumberCountBy ||
    paragraph.lineNumberDistance ||
    paragraph.lineNumberRestart ||
    paragraph.verticalAlignment ||
    paragraph.textDirection ||
    paragraph.docGridType ||
    paragraph.docGridLinePitch ||
    paragraph.docGridCharSpace ||
    hasSectionPageBorder(paragraph) ||
    paragraph.sectionReferences?.length
  );
}
