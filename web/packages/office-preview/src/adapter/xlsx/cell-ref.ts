export interface XlsxCellPoint {
  col: number;
  row: number;
}

export interface XlsxCellRange extends XlsxCellPoint {
  colSpan: number;
  rowSpan: number;
}

const CELL_REF_PATTERN = /^([A-Z]+)(\d+)$/iu;

export function cellKey(row: number, col: number): string {
  return `${row}:${col}`;
}

export function pointFromCellRef(
  ref: string | undefined
): XlsxCellPoint | undefined {
  const match = ref?.trim().match(CELL_REF_PATTERN);
  if (!match) {
    return undefined;
  }

  const label = match[1] ?? "";
  let col = 0;
  for (const char of label.toUpperCase()) {
    col = col * 26 + char.charCodeAt(0) - 64;
  }

  const row = Number(match[2]);
  if (!Number.isFinite(row) || row < 1 || col < 1) {
    return undefined;
  }

  return { col: col - 1, row: row - 1 };
}

export function rangeFromRef(
  ref: string | undefined
): XlsxCellRange | undefined {
  const [startRef, endRef = startRef] = ref?.trim().split(":") ?? [];
  const start = pointFromCellRef(startRef);
  const end = pointFromCellRef(endRef);
  if (!start || !end) {
    return undefined;
  }

  const col = Math.min(start.col, end.col);
  const row = Math.min(start.row, end.row);
  return {
    col,
    colSpan: Math.abs(end.col - start.col) + 1,
    row,
    rowSpan: Math.abs(end.row - start.row) + 1
  };
}
