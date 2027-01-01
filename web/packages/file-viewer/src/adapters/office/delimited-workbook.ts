import type {
  SpreadsheetRenderWorkbook,
  SpreadsheetRenderCell
} from "@dokod/office-render/xlsx";

const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
const MAX_PREVIEW_CELLS = 100_000;

/** CSV/TSV have no typed cells: preserve text, including leading zeros and formulas. */
export function createDelimitedWorkbook(
  buffer: ArrayBuffer,
  delimiter: "," | "\t",
  name: string
): SpreadsheetRenderWorkbook {
  if (buffer.byteLength > MAX_PREVIEW_BYTES)
    throw new Error(
      "CSV/TSV preview is limited to 8 MiB. Download the original file to view it."
    );
  const bytes = new Uint8Array(buffer);
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  const values = parseDelimitedText(
    new TextDecoder(encoding, { fatal: true }).decode(bytes),
    delimiter
  );
  const rowCount = Math.max(1, values.length);
  const columnCount = Math.max(
    1,
    values.reduce((max, row) => Math.max(max, row.length), 0)
  );
  const cells: SpreadsheetRenderCell[] = values.flatMap((row, r) =>
    row.map((value, c) => ({
      id: `${r}:${c}`,
      row: r,
      col: c,
      clipboardText: value,
      formattedText: value,
      style: { horizontalAlign: "left", verticalAlign: "top", wrapText: true }
    }))
  );
  let yPx = 0;
  const rows = Array.from({ length: rowCount }, (_, index) => {
    const lines = (values[index] ?? []).reduce(
      (max, value) => Math.max(max, value.split(/\r\n|\r|\n/u).length),
      1
    );
    const heightPx = Math.max(24, lines * 20 + 4);
    const row = { index, yPx, heightPx };
    yPx += heightPx;
    return row;
  });
  return {
    kind: "spreadsheet-render-workbook",
    activeSheetIndex: 0,
    sheets: [
      {
        id: "delimited-sheet",
        name,
        rowCount,
        columnCount,
        cells,
        cellMap: Object.fromEntries(cells.map((cell) => [cell.id, cell])),
        defaultColumnWidthPx: 160,
        defaultRowHeightPx: 24,
        rows,
        columns: Array.from({ length: columnCount }, (_, index) => ({
          index,
          xPx: index * 160,
          widthPx: 160
        })),
        merges: [],
        objects: [],
        sparklines: [],
        tables: [],
        showGridLines: true,
        showHeaders: true
      }
    ]
  };
}

export function parseDelimitedText(
  text: string,
  delimiter: "," | "\t"
): string[][] {
  if (text.length === 0) return [];
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "";
  let cellCount = 0;
  const pushCell = () => {
    if (++cellCount > MAX_PREVIEW_CELLS)
      throw new Error(
        "CSV/TSV preview is limited to 100,000 cells. Download the original file to view it."
      );
    row.push(cell);
  };
  let state: "plain" | "quoted" | "closed" = "plain";
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (state === "quoted") {
      if (char !== '"') {
        cell += char;
        continue;
      }
      if (text[index + 1] === '"') {
        cell += '"';
        index++;
        continue;
      }
      state = "closed";
      continue;
    }
    if (char === delimiter) {
      pushCell();
      cell = "";
      state = "plain";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      pushCell();
      rows.push(row);
      row = [];
      cell = "";
      state = "plain";
      continue;
    }
    if (state === "closed")
      throw new Error("Unexpected content after a quoted field");
    if (char === '"') {
      if (cell.length > 0)
        throw new Error("Unexpected quote in an unquoted field");
      state = "quoted";
      continue;
    }
    cell += char;
  }
  if (state === "quoted") throw new Error("Unclosed quoted field");
  if (cell.length > 0 || row.length > 0 || state === "closed") {
    pushCell();
    rows.push(row);
  }
  return rows;
}
