import assert from "node:assert/strict";
import { test } from "node:test";
import {
  safeHyperlinkHref,
  xlsxHyperlinkHref
} from "@dokod/office-render/hyperlink";
import { adaptOoxmlXlsxToRenderWorkbook } from "../src/adapter/xlsx/index.ts";

const RED = "FFFF0000";
const GREEN = "FF00FF00";
const BLUE = "FF0000FF";

function adaptSheet(sheet: Record<string, unknown>) {
  return adaptOoxmlXlsxToRenderWorkbook({
    kind: "workbook",
    sheets: [sheet]
  }).sheets[0]!;
}

function columnA(values: string[]) {
  return values.map((value, index) => ({
    index: String(index + 1),
    cells: [{ ref: `A${index + 1}`, value }]
  }));
}

const dataBar = {
  dataBarSummary: {
    color: { rgb: "FF638EC6" },
    valueObjects: [{ type: "min" }, { type: "max" }]
  }
};

const colorScale = {
  colorScaleSummary: {
    colors: [{ rgb: RED }, { rgb: BLUE }, { rgb: GREEN }],
    valueObjects: [{ type: "min" }, { type: "num", value: "0" }, { type: "max" }]
  }
};

const manyRows = columnA(
  Array.from({ length: 150_000 }, (_, index) => String(index))
);

test("opens a data bar over 150,000 numeric cells", () => {
  const { cellMap } = adaptSheet({
    rows: manyRows,
    conditionalFormattingRules: [{ rules: [dataBar], sqref: "A1:A150000" }]
  });

  assert.equal(cellMap["0:0"]?.dataBar?.length, 0.1);
  assert.equal(cellMap["149999:0"]?.dataBar?.length, 0.9);
});

test("opens a colour scale over 150,000 numeric cells", () => {
  const { cellMap } = adaptSheet({
    rows: manyRows,
    conditionalFormattingRules: [{ rules: [colorScale], sqref: "A1:A150000" }]
  });

  assert.equal(cellMap["0:0"]?.style?.backgroundColor, "#FF0000");
  assert.equal(cellMap["149999:0"]?.style?.backgroundColor, "#00FF00");
});

const smallRows = columnA(["-10", "0", "5", "10", "text"]);

test("draws data bars and colour scales from the values of the rule", () => {
  const { cellMap } = adaptSheet({
    rows: smallRows,
    conditionalFormattingRules: [{ rules: [dataBar, colorScale], sqref: "A1:A5" }]
  });
  const cells = [0, 1, 2, 3, 4].map((row) => cellMap[`${row}:0`]!);

  assert.deepEqual(
    cells.map(
      (cell) =>
        cell.dataBar && [
          cell.dataBar.direction,
          Number(cell.dataBar.length.toFixed(3)),
          cell.dataBar.zeroPoint
        ]
    ),
    [[-1, 0.5, 0.5], [1, 0.1, 0.5], [1, 0.3, 0.5], [1, 0.5, 0.5], undefined]
  );
  assert.deepEqual(
    cells.map((cell) => cell.style?.backgroundColor),
    ["#FF0000", "#0000FF", "#008080", "#00FF00", undefined]
  );
});

test("a rule over the whole sheet renders like a rule over its values", () => {
  const adapt = (sqref: string) =>
    adaptSheet({
      rows: smallRows,
      conditionalFormattingRules: [{ rules: [dataBar, colorScale], sqref }]
    });

  assert.deepStrictEqual(adapt("A1:XFD1048576"), adapt("A1:A5"));
});

test("a link over the whole sheet reaches its cells and yields to a later link", () => {
  const { cellMap } = adaptSheet({
    rows: smallRows,
    hyperlinkRefs: [
      { ref: "A1:XFD1048576", target: "https://example.test/all" },
      { ref: "A2", target: "https://example.test/one" }
    ]
  });

  assert.deepEqual(
    [0, 1, 4].map((row) => cellMap[`${row}:0`]?.link?.target),
    ["https://example.test/all", "https://example.test/one", "https://example.test/all"]
  );
});

test("a list of allowed values reaches every cell of its range", () => {
  const { cellMap } = adaptSheet({
    dataValidationRules: [{ formula1: '"yes,no"', sqref: "A1:A2 A4", type: "list" }],
    rows: smallRows
  });

  assert.deepEqual(
    [0, 1, 2, 3].map((row) => cellMap[`${row}:0`]?.dataValidation?.rule.formula1),
    ['"yes,no"', '"yes,no"', undefined, '"yes,no"']
  );
});

const themeColors = [
  { rgb: "FFFFFF", schemeName: "lt1" },
  { rgb: "4F81BD", schemeName: "accent1" }
];

test("a sparkline skips blank cells", () => {
  const { sparklines } = adaptSheet({
    rows: [
      {
        index: "1",
        cells: [
          { ref: "A1", value: "5" },
          { ref: "B1", value: "" },
          { ref: "C1", value: "  " },
          { ref: "D1", value: "(7)" }
        ]
      }
    ],
    sparklineGroups: [
      { sparklines: [{ sqref: "E1", formula: "Sheet1!A1:D1" }] }
    ]
  });

  assert.deepEqual(sparklines?.[0]?.values, [5, -7]);
});

test("a month in a cell shows as a month, and text in that cell stays", () => {
  const cell = (ref: string, value: string, cellType = "") => ({
    cellType,
    displayText: value,
    numberFormatCode: 'yyyy"年"m"月"',
    ref,
    value
  });
  const { cellMap } = adaptSheet({
    rows: [{ index: "1", cells: [cell("A1", "46054"), cell("B1", "46054", "s")] }]
  });

  assert.equal(cellMap["0:0"]?.formattedText, "2026年2月");
  assert.equal(cellMap["0:1"]?.formattedText, "46054");
});

test("xlsx and shared office hyperlink helpers allow safe schemes and reject unsafe targets", () => {
  assert.equal(xlsxHyperlinkHref({ target: "https://example.com/a" }), "https://example.com/a");
  assert.equal(xlsxHyperlinkHref({ target: "http://example.com/a" }), "http://example.com/a");
  assert.equal(xlsxHyperlinkHref({ target: "mailto:user@example.com" }), "mailto:user@example.com");
  assert.equal(xlsxHyperlinkHref({ target: "tel:+15551234567" }), "tel:+15551234567");
  assert.equal(xlsxHyperlinkHref({ target: "user@example.com" }), "mailto:user@example.com");
  assert.equal(xlsxHyperlinkHref({ target: "//example.com/path" }), "https://example.com/path");
  assert.equal(xlsxHyperlinkHref({ target: "example.com/docs" }), "http://example.com/docs");
  assert.equal(xlsxHyperlinkHref({ target: "example.com:8080/docs" }), "http://example.com:8080/docs");

  for (const unsafe of [
    "javascript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ftp://example.com/archive.zip",
    "vbscript:msgbox(1)",
    "///etc/passwd",
    "https:evil"
  ]) {
    assert.equal(xlsxHyperlinkHref({ target: unsafe }), undefined, unsafe);
    assert.equal(safeHyperlinkHref(unsafe), undefined, unsafe);
  }

  assert.equal(safeHyperlinkHref("#slide-2"), "#slide-2");
  assert.equal(safeHyperlinkHref("https://example.com"), "https://example.com");
});
