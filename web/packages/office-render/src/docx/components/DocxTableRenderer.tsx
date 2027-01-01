import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import type {
  DocxRenderBoxEdges,
  DocxRenderTable,
  DocxRenderTableCell,
  DocxRenderTableColumn,
  DocxRenderTableRow
} from "../model";
import { tableCellStyle, tableRowStyle, tableStyle } from "../styles/to-css";
import { DocxBlockRenderer } from "./DocxBlockRenderer";
import type { DocxRenderContext } from "./render-context";
import { keyForBlock } from "./render-keys";

interface DocxTableRendererProps {
  block: DocxRenderTable;
  context?: DocxRenderContext;
}

interface TableAccessibilityProps {
  "aria-label"?: string;
  "aria-description"?: string;
}

interface TableMetadataProps {
  "data-bidi-visual"?: string;
  "data-cell-spacing"?: string;
  "data-default-cell-margin-bottom"?: string;
  "data-default-cell-margin-left"?: string;
  "data-default-cell-margin-right"?: string;
  "data-default-cell-margin-top"?: string;
  "data-floating-horizontal-anchor"?: string;
  "data-floating-overlap"?: string;
  "data-floating-vertical-anchor"?: string;
  "data-floating-x-offset"?: string;
  "data-floating-x-spec"?: string;
  "data-floating-y-offset"?: string;
  "data-floating-y-spec"?: string;
  "data-source-node-path"?: string;
  "data-source-package-path"?: string;
  "data-style-chain"?: string;
  "data-style-id"?: string;
  "data-table-column-band-size"?: string;
  "data-table-layout"?: string;
  "data-table-look"?: string;
  "data-table-row-band-size"?: string;
  "data-width-percent"?: string;
  "data-width-type"?: string;
  "data-width-value"?: string;
}

interface TableColumnMetadataProps {
  "data-column-id"?: string;
  "data-width-type"?: string;
  "data-width-value"?: string;
}

interface TableRowMetadataProps {
  "data-cant-split"?: string;
  "data-row-height"?: string;
  "data-row-height-rule"?: string;
  "data-table-header"?: string;
}

interface TableCellMetadataProps {
  "data-cell-margin-bottom"?: string;
  "data-cell-margin-left"?: string;
  "data-cell-margin-right"?: string;
  "data-cell-margin-top"?: string;
  "data-cell-no-wrap"?: string;
  "data-cell-text-direction"?: string;
  "data-col-span"?: string;
  "data-omitted-grid-cell"?: string;
  "data-row-span"?: string;
  "data-width-percent"?: string;
  "data-width-type"?: string;
  "data-width-value"?: string;
}

function trimmedText(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text ? text : undefined;
}

function numberString(value: number | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

function booleanString(value: boolean | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

function boxEdgeProps(
  prefix: string,
  edges: DocxRenderBoxEdges | undefined
): Record<string, string | undefined> {
  return {
    [`data-${prefix}-bottom`]: numberString(edges?.bottomPx),
    [`data-${prefix}-left`]: numberString(edges?.leftPx),
    [`data-${prefix}-right`]: numberString(edges?.rightPx),
    [`data-${prefix}-top`]: numberString(edges?.topPx)
  };
}

export function tableAccessibilityProps(
  style: DocxRenderTable["style"]
): TableAccessibilityProps {
  return {
    "aria-label": trimmedText(style.caption),
    "aria-description": trimmedText(style.description)
  };
}

export function tableMetadataProps(block: DocxRenderTable): TableMetadataProps {
  return {
    "data-bidi-visual":
      block.style.effectiveBidiVisual ?? block.style.bidiVisual,
    "data-cell-spacing": numberString(block.style.cellSpacingPx),
    ...boxEdgeProps("default-cell-margin", block.style.defaultCellMargins),
    "data-floating-horizontal-anchor":
      block.style.floatingPosition?.horizontalAnchor,
    "data-floating-overlap": block.style.overlap,
    "data-floating-vertical-anchor":
      block.style.floatingPosition?.verticalAnchor,
    "data-floating-x-offset": numberString(
      block.style.floatingPosition?.xOffsetPx
    ),
    "data-floating-x-spec": block.style.floatingPosition?.xSpec,
    "data-floating-y-offset": numberString(
      block.style.floatingPosition?.yOffsetPx
    ),
    "data-floating-y-spec": block.style.floatingPosition?.ySpec,
    "data-source-node-path": block.source?.nodePath,
    "data-source-package-path": block.source?.packagePath,
    "data-style-chain": block.style.resolvedStyleChain?.length
      ? block.style.resolvedStyleChain.join(" ")
      : undefined,
    "data-style-id": block.style.styleId,
    "data-table-column-band-size": block.style.styleColumnBandSize,
    "data-table-layout": block.style.layout,
    "data-table-look": block.style.look,
    "data-table-row-band-size": block.style.styleRowBandSize,
    "data-width-percent": numberString(block.style.width?.percent),
    "data-width-type": block.style.width?.type,
    "data-width-value": block.style.width?.value
  };
}

export function tableColumnMetadataProps(
  column: DocxRenderTableColumn
): TableColumnMetadataProps {
  return {
    "data-column-id": column.id,
    "data-width-type": column.width?.type,
    "data-width-value": column.width?.value
  };
}

export function tableRowMetadataProps(
  row: DocxRenderTableRow
): TableRowMetadataProps {
  return {
    "data-cant-split": booleanString(row.style?.avoidBreakInside),
    "data-row-height": numberString(row.style?.heightPx),
    "data-row-height-rule": row.style?.heightRule,
    "data-table-header": booleanString(row.style?.isHeader)
  };
}

export function tableCellMetadataProps(
  cell: DocxRenderTableCell
): TableCellMetadataProps {
  return {
    ...boxEdgeProps("cell-margin", cell.style.sourceMargins),
    "data-cell-no-wrap": booleanString(cell.style.noWrap),
    "data-cell-text-direction": cell.style.textDirection,
    "data-col-span":
      cell.colSpan && cell.colSpan > 1 ? String(cell.colSpan) : undefined,
    "data-omitted-grid-cell": cell.omittedGrid,
    "data-row-span":
      cell.rowSpan && cell.rowSpan > 1 ? String(cell.rowSpan) : undefined,
    "data-width-percent": numberString(cell.style.width?.percent),
    "data-width-type": cell.style.width?.type,
    "data-width-value": cell.style.width?.value
  };
}

function columnWidthStyle(column: DocxRenderTableColumn): string | undefined {
  if (column.width?.percent !== undefined) {
    return `${column.width.percent}%`;
  }
  if (column.width?.px !== undefined) {
    return `${column.width.px}px`;
  }
  return column.widthPx ? `${column.widthPx}px` : undefined;
}

const WORD_REPEAT_HEADER_ROW_LIMIT = 10;

export function splitLeadingHeaderRows(rows: DocxRenderTableRow[]): {
  bodyRows: DocxRenderTableRow[];
  headerRows: DocxRenderTableRow[];
} {
  const firstBodyRowIndex = rows.findIndex((row) => !row.style?.isHeader);
  if (firstBodyRowIndex <= 0) {
    return {
      bodyRows: rows,
      headerRows: []
    };
  }
  if (firstBodyRowIndex > WORD_REPEAT_HEADER_ROW_LIMIT) {
    return {
      bodyRows: rows,
      headerRows: []
    };
  }

  return {
    bodyRows: rows.slice(firstBodyRowIndex),
    headerRows: rows.slice(0, firstBodyRowIndex)
  };
}

function DocxTableRows({
  context,
  rows
}: {
  context?: DocxRenderContext;
  rows: DocxRenderTableRow[];
}) {
  return rows.map((row) => (
    <tr
      className={
        row.style?.isHeader
          ? "tsh-docx-table-row tsh-docx-table-row-header"
          : "tsh-docx-table-row"
      }
      key={row.id}
      style={tableRowStyle(row.style)}
      {...tableRowMetadataProps(row)}
    >
      {row.cells.map((cell) => (
        <td
          className="tsh-docx-table-cell"
          colSpan={cell.colSpan}
          key={cell.id}
          rowSpan={cell.rowSpan}
          style={tableCellStyle(cell.style)}
          {...tableCellMetadataProps(cell)}
        >
          {cell.blocks.map((cellBlock) => (
            <DocxBlockRenderer
              block={cellBlock}
              context={context}
              key={keyForBlock(cellBlock)}
            />
          ))}
        </td>
      ))}
    </tr>
  ));
}

export function DocxTableRenderer({ block, context }: DocxTableRendererProps) {
  const { bodyRows, headerRows } = splitLeadingHeaderRows(block.rows);
  const description = trimmedText(block.style.description);

  const tableNode = (
    <table
      className="tsh-docx-table"
      style={tableStyle(block.style)}
      {...tableAccessibilityProps(block.style)}
      {...tableMetadataProps(block)}
    >
      {block.columns?.length ? (
        <colgroup>
          {block.columns.map((column) => (
            <col
              key={column.id}
              style={{ width: columnWidthStyle(column) }}
              {...tableColumnMetadataProps(column)}
            />
          ))}
        </colgroup>
      ) : null}
      {headerRows.length ? (
        <thead className="tsh-docx-table-head">
          <DocxTableRows context={context} rows={headerRows} />
        </thead>
      ) : null}
      <tbody>
        <DocxTableRows context={context} rows={bodyRows} />
      </tbody>
    </table>
  );

  return description ? (
    <QuickTooltip label={description}>{tableNode}</QuickTooltip>
  ) : (
    tableNode
  );
}
