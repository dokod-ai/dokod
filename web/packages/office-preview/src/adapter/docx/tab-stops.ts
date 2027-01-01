import type { DocxRenderParagraphTabStop } from "@dokod/office-render/docx/model";
import { arrayOfRecords } from "./guards";
import type {
  OoxmlDocxStyleDefinition,
  OoxmlParagraphTabStop
} from "./ooxml-docx-types";
import { docxStyleChainFromDefinitions } from "./style-defaults";
import { twipsToPx } from "./units";

export function docxTabStopsFromOoxml(
  tabStops: OoxmlParagraphTabStop[] | undefined
): DocxRenderParagraphTabStop[] | undefined {
  if (!tabStops?.length) {
    return undefined;
  }

  const normalized: DocxRenderParagraphTabStop[] = [];
  for (const tabStop of tabStops) {
    const position = tabStop.position || undefined;
    const positionPx = twipsToPx(position);
    const existingIndex =
      position === undefined
        ? -1
        : normalized.findIndex((current) => current.position === position);

    if (tabStop.alignment === "clear") {
      if (existingIndex >= 0) {
        normalized.splice(existingIndex, 1);
      }
      continue;
    }

    const renderTabStop = {
      alignment: tabStop.alignment || undefined,
      leader: tabStop.leader || undefined,
      position,
      positionPx
    };
    if (existingIndex >= 0) {
      normalized[existingIndex] = renderTabStop;
    } else {
      normalized.push(renderTabStop);
    }
  }

  normalized.sort((left, right) => {
    if (left.positionPx === undefined || right.positionPx === undefined) {
      return left.positionPx === undefined ? 1 : -1;
    }
    return left.positionPx - right.positionPx;
  });

  return normalized.length ? normalized : undefined;
}

function styleTabStops(
  style: OoxmlDocxStyleDefinition
): OoxmlParagraphTabStop[] {
  const tabs = style.paragraphProperties?.tabs;
  return arrayOfRecords<Record<"leader" | "pos" | "val", string>>(tabs).map(
    ({ leader, pos, val }) => ({ alignment: val, leader, position: pos })
  );
}

export function paragraphDocxTabStopsFromOoxml(options: {
  paragraphTabStops?: OoxmlParagraphTabStop[];
  resolvedStyleChain?: string[];
  styleDefinitions?: OoxmlDocxStyleDefinition[];
  styleId?: string;
}): DocxRenderParagraphTabStop[] | undefined {
  const inheritedTabStops = docxStyleChainFromDefinitions({
    resolvedStyleChain: options.resolvedStyleChain,
    styleDefinitions: options.styleDefinitions,
    styleId: options.styleId,
    styleType: "paragraph"
  }).flatMap(styleTabStops);
  return docxTabStopsFromOoxml([
    ...inheritedTabStops,
    ...(options.paragraphTabStops ?? [])
  ]);
}
