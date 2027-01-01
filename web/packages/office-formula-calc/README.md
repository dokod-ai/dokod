# @dokod/office-formula-calc

XLSX formula recalculation backed by `dokod_ooxml_calc.wasm`.

## Browser / bytes

```ts
import { calculateXlsxFormulas } from "@dokod/office-formula-calc/browser";

const { bytes, summary } = await calculateXlsxFormulas(workbookBytes, {
  calcAssetBaseUrl: "/workbench/ooxml-convert/",
  fflateAssetBaseUrl: "/workbench/ooxml-convert/"
});
```

`calculateXlsxFormulaEntries` unzips the workbook once, runs formula calculation on demand (skipping WASM when formulas are absent or already cached and clean, unless `forceFullRecalc: true` is passed), and returns package entries directly without re-zipping. `calculateXlsxFormulas` wraps it and re-zips only when entries changed. Shared WASM entry logic lives in
`src/calc-core.ts`. Calculation runs on the main thread.

The WASM modules come from the npm package `@dokod/ooxml-wasm`. dokod Workbench copies them into
`/workbench/ooxml-convert/` during its build.
