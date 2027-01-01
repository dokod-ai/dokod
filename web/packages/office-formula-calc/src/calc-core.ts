export type CalcWasmModule = {
  ccall(
    name: string,
    returnType: string | null,
    argTypes: string[],
    args: unknown[]
  ): unknown;
};

export type XlsxDirtyCell = {
  address: string;
  sheetName: string;
};

export type XlsxFormulaCalcStats = {
  dirtyFormulaCount?: number;
  dirty_formula_count?: number;
  formulaCount?: number;
  formula_count?: number;
  fullRecalc?: boolean;
  full_recalc?: boolean;
  recalculatedFormulaCount?: number;
  recalculated_formula_count?: number;
};

export type XlsxFormulaCalcChangedPart = {
  partPath?: string;
  part_path?: string;
  xml: string;
};

export type XlsxFormulaCalcResult = {
  changed: boolean;
  changedParts?: XlsxFormulaCalcChangedPart[];
  changed_parts?: XlsxFormulaCalcChangedPart[];
  deletedParts?: string[];
  deleted_parts?: string[];
  diagnostics?: unknown[];
  stats?: XlsxFormulaCalcStats;
  status?: string;
};

export type CalcPackagePart = {
  data: Uint8Array;
  name: string;
};

export type CalculateEntriesOptions = {
  dirtyCells?: XlsxDirtyCell[];
  forceFullRecalc?: boolean;
};

const textDecoder = new TextDecoder();

export function isTextPackagePart(name: string): boolean {
  return name.endsWith(".xml") || name.endsWith(".rels");
}

export function packagePartPath(entryName: string): string {
  return `/${entryName.replace(/^\/+/u, "")}`;
}

export function entryNameFromPartPath(partPath: string): string {
  return partPath.replace(/^\/+/u, "");
}

export function changedPartsFromResult(
  result: XlsxFormulaCalcResult
): XlsxFormulaCalcChangedPart[] {
  return result.changedParts ?? result.changed_parts ?? [];
}

export function deletedPartsFromResult(
  result: XlsxFormulaCalcResult
): string[] {
  return result.deletedParts ?? result.deleted_parts ?? [];
}

export function calculateEntries(
  module: CalcWasmModule,
  parts: readonly CalcPackagePart[],
  options: CalculateEntriesOptions = {}
): XlsxFormulaCalcResult {
  const packagePointer = module.ccall(
    "dokod_ooxml_calc_create",
    "number",
    [],
    []
  ) as number;

  try {
    for (const part of parts) {
      const partPath = packagePartPath(part.name);

      if (isTextPackagePart(part.name)) {
        module.ccall(
          "dokod_ooxml_calc_add_text_part",
          null,
          ["number", "string", "string", "string"],
          [packagePointer, partPath, textDecoder.decode(part.data), ""]
        );
      } else {
        module.ccall(
          "dokod_ooxml_calc_add_part_metadata",
          null,
          ["number", "string", "string"],
          [packagePointer, partPath, ""]
        );
      }
    }

    module.ccall(
      "dokod_ooxml_calc_build_relationship_graph",
      null,
      ["number"],
      [packagePointer]
    );

    if (options.forceFullRecalc) {
      module.ccall(
        "dokod_ooxml_calc_set_force_full_recalc",
        null,
        ["number", "boolean"],
        [packagePointer, true]
      );
    }

    for (const dirtyCell of options.dirtyCells ?? []) {
      module.ccall(
        "dokod_ooxml_calc_add_dirty_cell",
        null,
        ["number", "string", "string"],
        [packagePointer, dirtyCell.sheetName, dirtyCell.address.toUpperCase()]
      );
    }

    const json = module.ccall(
      "dokod_ooxml_calc_calculate_xlsx",
      "string",
      ["number"],
      [packagePointer]
    ) as string;
    return JSON.parse(json) as XlsxFormulaCalcResult;
  } finally {
    module.ccall("dokod_ooxml_calc_destroy", null, ["number"], [packagePointer]);
  }
}
