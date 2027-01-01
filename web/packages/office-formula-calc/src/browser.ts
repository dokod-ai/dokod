import {
  type CalcWasmModule,
  calculateEntries,
  changedPartsFromResult,
  deletedPartsFromResult,
  entryNameFromPartPath,
  type XlsxFormulaCalcResult
} from "./calc-core";
import { cachePromise } from "./promise-cache";

export interface XlsxFormulaCalculationSummary {
  changed: boolean;
  durationMs: number;
  formulaCount?: number;
  recalculatedFormulaCount?: number;
}

export interface XlsxFormulaCalculationOptions {
  calcAssetBaseUrl: string;
  fflateAssetBaseUrl: string;
  forceFullRecalc?: boolean;
  fflate?: FflateModule;
  calcModule?: CalcWasmModule;
}

type CalcWasmModuleFactory = (options?: {
  locateFile?: (path: string, prefix?: string) => string;
}) => Promise<CalcWasmModule>;

export interface FflateModule {
  unzipSync(bytes: Uint8Array): Record<string, Uint8Array>;
  zipSync(
    entries: Record<string, Uint8Array>,
    options?: { level?: number }
  ): Uint8Array;
}

type AssetImporter = (url: string) => Promise<unknown>;

const moduleFactories = new Map<string, Promise<CalcWasmModuleFactory>>();
const moduleInstances = new Map<string, Promise<CalcWasmModule>>();
const fflateModules = new Map<string, Promise<FflateModule>>();
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const WORKBOOK_RECALC_ATTR_RE =
  /\b(?:fullCalcOnLoad\s*=\s*(?:"(?:1|true)"|'(?:1|true)')|calcCompleted\s*=\s*(?:"(?:0|false)"|'(?:0|false)'))/iu;
const VOLATILE_FORMULA_RE =
  /\b(?:NOW|TODAY|RAND|RANDBETWEEN|OFFSET|INDIRECT|CELL|INFO)\s*\(/iu;
const WORKSHEET_ENTRY_RE = /^xl\/worksheets\/.+\.xml$/iu;
const FORMULA_ALWAYS_CALC_RE = /\bca\s*=\s*(?:"(?:1|true)"|'(?:1|true)')/iu;
const CACHED_VALUE_RE =
  /<(?:[\w.-]+:)?v(?:\s[^>]*)?>[^<]+<\/(?:[\w.-]+:)?v>/u;

const defaultAssetImporter: AssetImporter = (url) =>
  import(/* webpackIgnore: true */ /* @vite-ignore */ url);
let assetImporter: AssetImporter = defaultAssetImporter;

function decodeUtf8(bytes: Uint8Array): string {
  return bytes.buffer instanceof ArrayBuffer
    ? textDecoder.decode(bytes)
    : textDecoder.decode(bytes.slice());
}

function inspectWorksheetFormulas(xml: string): {
  hasFormulas: boolean;
  needsRecalc: boolean;
} {
  if (!xml.includes("<f") && !xml.includes(":f")) {
    return { hasFormulas: false, needsRecalc: false };
  }

  const formulaTagRe = /<(?:[\w.-]+:)?f(?:\s([^>]*?))?(\/?)>/gu;
  const cellCloseRe = /<\/(?:[\w.-]+:)?c\s*>/gu;
  let hasFormulas = false;

  for (
    let match = formulaTagRe.exec(xml);
    match !== null;
    match = formulaTagRe.exec(xml)
  ) {
    hasFormulas = true;
    const attrs = match[1] ?? "";
    const selfClosing = match[2] === "/";

    if (FORMULA_ALWAYS_CALC_RE.test(attrs)) {
      return { hasFormulas: true, needsRecalc: true };
    }

    let afterFormulaStart = formulaTagRe.lastIndex;
    if (!selfClosing) {
      const closeStart = xml.indexOf("</", afterFormulaStart);
      if (closeStart < 0) {
        return { hasFormulas: true, needsRecalc: true };
      }
      const formulaBody = xml.slice(afterFormulaStart, closeStart);
      if (VOLATILE_FORMULA_RE.test(formulaBody)) {
        return { hasFormulas: true, needsRecalc: true };
      }
      const closeEnd = xml.indexOf(">", closeStart);
      afterFormulaStart = closeEnd >= 0 ? closeEnd + 1 : closeStart;
    }

    cellCloseRe.lastIndex = afterFormulaStart;
    const cellEnd = cellCloseRe.exec(xml);
    if (!cellEnd) {
      return { hasFormulas: true, needsRecalc: true };
    }

    const tailInsideCell = xml.slice(afterFormulaStart, cellEnd.index);
    if (!CACHED_VALUE_RE.test(tailInsideCell)) {
      return { hasFormulas: true, needsRecalc: true };
    }

    formulaTagRe.lastIndex = cellEnd.index + cellEnd[0].length;
  }

  return { hasFormulas, needsRecalc: false };
}

function inspectWorkbookFormulaNeeds(entries: Record<string, Uint8Array>): {
  hasFormulas: boolean;
  needsRecalc: boolean;
} {
  const workbookBytes = entries["xl/workbook.xml"];
  const workbookRequestsRecalc =
    workbookBytes !== undefined &&
    WORKBOOK_RECALC_ATTR_RE.test(decodeUtf8(workbookBytes));

  let hasFormulas = false;
  for (const [name, data] of Object.entries(entries)) {
    if (!WORKSHEET_ENTRY_RE.test(name)) {
      continue;
    }
    const sheet = inspectWorksheetFormulas(decodeUtf8(data));
    if (!sheet.hasFormulas) {
      continue;
    }
    hasFormulas = true;
    if (workbookRequestsRecalc || sheet.needsRecalc) {
      return { hasFormulas: true, needsRecalc: true };
    }
  }

  return { hasFormulas, needsRecalc: false };
}

/**
 * Unzips an XLSX workbook once and runs formula calculation on demand,
 * returning the resulting package entries directly without re-zipping.
 */
export async function calculateXlsxFormulaEntries(
  bytes: ArrayBuffer,
  options: XlsxFormulaCalculationOptions
): Promise<{
  entries: Record<string, Uint8Array>;
  summary: XlsxFormulaCalculationSummary;
}> {
  const startedAt = performance.now();
  const fflate =
    options.fflate ?? (await loadFflate(options.fflateAssetBaseUrl));
  const entries = fflate.unzipSync(new Uint8Array(bytes));
  const forceFullRecalc = Boolean(options.forceFullRecalc);

  if (!forceFullRecalc) {
    const inspection = inspectWorkbookFormulaNeeds(entries);
    if (!inspection.needsRecalc) {
      return {
        entries,
        summary: {
          changed: false,
          durationMs: Math.round(performance.now() - startedAt),
          formulaCount: inspection.hasFormulas ? undefined : 0,
          recalculatedFormulaCount: 0
        }
      };
    }
  }

  const calcModule =
    options.calcModule ?? (await loadCalcModule(options.calcAssetBaseUrl));
  const result = calculateEntries(
    calcModule,
    Object.entries(entries).map(([name, data]) => ({ data, name })),
    { forceFullRecalc }
  );

  if (result.status === "error") {
    throw new Error(
      `XLSX formula calculation failed: ${JSON.stringify(result.diagnostics ?? [])}`
    );
  }

  const outputEntries = result.changed
    ? applyCalcResult(entries, result)
    : entries;
  return {
    entries: outputEntries,
    summary: {
      changed: result.changed,
      durationMs: Math.round(performance.now() - startedAt),
      formulaCount: result.stats?.formulaCount ?? result.stats?.formula_count,
      recalculatedFormulaCount:
        result.stats?.recalculatedFormulaCount ??
        result.stats?.recalculated_formula_count
    }
  };
}

/**
 * Browser formula calc runs unzip + on-demand WASM + optional zip on the main thread.
 */
export async function calculateXlsxFormulas(
  bytes: ArrayBuffer,
  options: XlsxFormulaCalculationOptions
): Promise<{
  bytes: ArrayBuffer;
  entries: Record<string, Uint8Array>;
  summary: XlsxFormulaCalculationSummary;
}> {
  const { entries, summary } = await calculateXlsxFormulaEntries(
    bytes,
    options
  );
  if (!summary.changed) {
    return {
      bytes: bytes.slice(0),
      entries,
      summary
    };
  }
  const fflate =
    options.fflate ?? (await loadFflate(options.fflateAssetBaseUrl));
  return {
    bytes: arrayBufferFromUint8(fflate.zipSync(entries, { level: 0 })),
    entries,
    summary
  };
}

function applyCalcResult(
  entries: Record<string, Uint8Array>,
  result: XlsxFormulaCalcResult
): Record<string, Uint8Array> {
  const nextEntries: Record<string, Uint8Array> = { ...entries };
  for (const partPath of deletedPartsFromResult(result)) {
    delete nextEntries[entryNameFromPartPath(partPath)];
  }
  for (const changedPart of changedPartsFromResult(result)) {
    const partPath = changedPart.partPath ?? changedPart.part_path;
    if (!partPath) {
      continue;
    }
    nextEntries[entryNameFromPartPath(partPath)] = textEncoder.encode(
      changedPart.xml
    );
  }
  return nextEntries;
}

function loadCalcModule(assetBaseUrl: string): Promise<CalcWasmModule> {
  const normalizedBaseUrl = normalizeAssetBaseUrl(assetBaseUrl);
  return cachePromise(moduleInstances, normalizedBaseUrl, () =>
    loadCalcModuleFactory(normalizedBaseUrl).then((factory) =>
      factory({
        locateFile: (path) => `${normalizedBaseUrl}${path}`
      })
    )
  );
}

function loadCalcModuleFactory(
  assetBaseUrl: string
): Promise<CalcWasmModuleFactory> {
  return cachePromise(moduleFactories, assetBaseUrl, async () => {
    const module = (await assetImporter(
      `${assetBaseUrl}dokod_ooxml_calc.js`
    )) as { default?: CalcWasmModuleFactory };
    if (!module.default) {
      throw new Error(`Invalid dokod-ooxml calc wasm module at ${assetBaseUrl}`);
    }
    return module.default;
  });
}

function loadFflate(assetBaseUrl: string): Promise<FflateModule> {
  const normalizedBaseUrl = normalizeAssetBaseUrl(assetBaseUrl);
  return cachePromise(
    fflateModules,
    normalizedBaseUrl,
    () =>
      assetImporter(`${normalizedBaseUrl}fflate.js`) as Promise<FflateModule>
  );
}

function normalizeAssetBaseUrl(assetBaseUrl: string): string {
  return assetBaseUrl.endsWith("/") ? assetBaseUrl : `${assetBaseUrl}/`;
}

function arrayBufferFromUint8(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}
