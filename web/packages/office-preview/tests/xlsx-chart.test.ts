import assert from "node:assert/strict";
import { test } from "node:test";
import { drawChart } from "../../office-render/src/xlsx/render/draw-chart.ts";
import { adaptOoxmlXlsxToRenderWorkbook } from "../src/adapter/xlsx/index.ts";

const SERIES_RGB = "FF123456";
const MONTHS = ["Jan", "Feb", "Mar", "Apr"];
const FULL = [10, 20, 30, 40];
const FEB_BLANK = [10, undefined, 30, 40];

type Values = (number | undefined)[];
type Point = [x: number, y: number];

const COLUMN_AXES = [
  { axisId: "1", axisKind: "catAx", axisPosition: "b", crossingAxisId: "2" },
  {
    axisId: "2",
    axisKind: "valAx",
    axisPosition: "l",
    crossingAxisId: "1",
    numberFormatCode: "General"
  }
];

const cachedPoints = (values: (number | string | undefined)[]) =>
  values.flatMap((value, index) =>
    value === undefined ? [] : [{ index: String(index), value: String(value) }]
  );

const savedInChart = (values: Values) => ({
  categoryValues: cachedPoints(MONTHS),
  values: cachedPoints(values)
});

const onlyInSheet = () => ({
  categoryRef: "S!$A$1:$A$4",
  valueRef: "S!$B$1:$B$4"
});

function draw(
  chartTypes: string,
  series: Record<string, unknown>,
  values: Values,
  {
    axes = COLUMN_AXES as Record<string, string>[],
    categories = MONTHS,
    categoryFormat = "",
    date1904 = "",
    displayBlanksAs = "gap"
  } = {}
) {
  const chartPart = "xl/charts/chart1.xml";
  const [object] = adaptOoxmlXlsxToRenderWorkbook({
    chartSummaries: [
      {
        axes,
        displayBlanksAs,
        legend: { position: "r" },
        partPath: chartPart,
        plots: chartTypes.split("+").map((chartType) => ({
          chartType,
          series: [
            { fillColorRgb: SERIES_RGB, lineColorRgb: SERIES_RGB, ...series }
          ]
        }))
      }
    ],
    kind: "workbook",
    sheets: [
      {
        drawingObjects: [{ chartResolvedTarget: chartPart }],
        name: "S",
        rows: categories.map((category, row) => ({
          cells: [
            {
              numberFormatCode: categoryFormat,
              ref: `A${row + 1}`,
              value: category
            },
            ...(values[row] === undefined
              ? []
              : [{ ref: `B${row + 1}`, value: String(values[row]) }])
          ],
          index: String(row + 1)
        }))
      }
    ],
    workbookPropertiesSummary: { date1904 }
  }).sheets[0]!.objects;
  assert.ok(object?.kind === "chart" && object.chart);

  const bars: number[][] = [];
  const dots: Point[] = [];
  const texts: { color: string; text: string; x: number }[] = [];
  let areas: Point[][] = [];
  let lines: Point[][] = [];
  let path: Point[][] = [];
  let swatch = "";
  const state = { fillStyle: "", strokeStyle: "" };
  const isSeries = (color: string) => color.toLowerCase() === "#123456";
  const context = {
    arc: (x: number, y: number) => dots.push([x, y]),
    beginPath: () => {
      path = [];
    },
    fill: () => {
      if (isSeries(state.fillStyle)) areas = path;
    },
    fillRect: (...bar: number[]) => {
      swatch = state.fillStyle;
      if (isSeries(state.fillStyle) && bar[2]! > 8) bars.push(bar);
    },
    fillText: (text: string, x: number) =>
      texts.push({ color: swatch, text, x }),
    lineTo: (x: number, y: number) => path.at(-1)?.push([x, y]),
    measureText: (text: string) => ({ width: text.length * 6 }),
    moveTo: (x: number, y: number) => path.push([[x, y]]),
    stroke: () => {
      if (isSeries(state.strokeStyle)) lines = path;
    }
  };
  drawChart(
    new Proxy(state, {
      get: (target, key) =>
        Reflect.get(context, key) ?? Reflect.get(target, key) ?? (() => {})
    }) as unknown as CanvasRenderingContext2D,
    object.chart,
    { height: 300, width: 480, x: 0, y: 0 } as Parameters<typeof drawChart>[2]
  );
  return { areas, bars, dots, lines, texts };
}

for (const [where, series] of [
  ["saved in the chart", savedInChart],
  ["only in the sheet", onlyInSheet]
] as const) {
  test(`a blank month has no bar and later bars keep their month (${where})`, () => {
    const [jan, , mar, apr] = draw("barChart", series(FULL), FULL).bars;
    assert.deepEqual(draw("barChart", series(FEB_BLANK), FEB_BLANK).bars, [
      jan,
      mar,
      apr
    ]);
  });
}

test("a line stops at a blank month", () => {
  const [[jan, , mar, apr]] = draw("lineChart", savedInChart(FULL), FULL)
    .lines as [Point[]];
  assert.deepEqual(
    draw("lineChart", savedInChart(FEB_BLANK), FEB_BLANK).lines,
    [[jan], [mar, apr]]
  );
});

test("a line crosses a blank month when the chart connects blanks", () => {
  const [[jan, , mar, apr]] = draw("lineChart", savedInChart(FULL), FULL)
    .lines as [Point[]];
  assert.deepEqual(
    draw("lineChart", savedInChart(FEB_BLANK), FEB_BLANK, {
      displayBlanksAs: "span"
    }).lines,
    [[jan, mar, apr]]
  );
});

test("an area falls to the axis at a blank month", () => {
  const [[start, jan, feb, mar, apr, end]] = draw(
    "areaChart",
    savedInChart(FULL),
    FULL
  ).areas as [Point[]];
  const febOnAxis = [feb![0], start![1]];
  assert.deepEqual(
    draw("areaChart", savedInChart(FEB_BLANK), FEB_BLANK).areas,
    [
      [start, jan, febOnAxis],
      [febOnAxis, mar, apr, end]
    ]
  );
});

test("a pie leaves a blank month out and keeps the other colours", () => {
  const legend = (values: Values) =>
    draw("pieChart", savedInChart(values), values).texts.map(
      ({ color, text }) => ({ color, text })
    );
  const [jan, , mar, apr] = legend(FULL);
  assert.deepEqual(legend(FEB_BLANK), [jan, mar, apr]);
});

test("a scatter point keeps its x when an earlier y is blank", () => {
  const series = (values: Values) => ({
    xValues: cachedPoints([1, 2, 3, 4]),
    yValues: cachedPoints(values)
  });
  const [jan, , mar, apr] = draw("scatterChart", series(FULL), FULL).dots;
  assert.deepEqual(
    draw("scatterChart", series(FEB_BLANK), FEB_BLANK).dots,
    [jan, mar, apr]
  );
});

for (const [values, numbers] of [
  [FULL, ["0", "20", "40"]],
  [
    [0.02, 0.04, 0.05, 0.08],
    ["0", "0.04", "0.08"]
  ]
] as const) {
  test(`a value axis in the General format shows ${numbers.join(", ")}`, () => {
    const { texts } = draw("barChart", savedInChart([...values]), [...values]);
    assert.deepEqual(
      texts
        .map(({ text }) => text)
        .filter((text) => text && !MONTHS.includes(text))
        .sort(),
      numbers
    );
  });
}

const HORIZONTAL_BAR_AXES = COLUMN_AXES.map((axis) => ({
  ...axis,
  axisPosition: axis.axisKind === "catAx" ? "l" : "b"
}));

for (const [name, axes] of [
  ["column", COLUMN_AXES],
  ["horizontal bar", HORIZONTAL_BAR_AXES]
] as const) {
  test(`each month of a ${name} chart is centred on its bar and line point`, () => {
    const { bars, lines, texts } = draw(
      "barChart+lineChart",
      savedInChart(FULL),
      FULL,
      { axes }
    );
    const centres = bars.map(([x, , width]) => Math.round(x! + width! / 2));
    const months = texts.filter(({ text }) => MONTHS.includes(text));
    assert.deepEqual(
      months.map(({ text }) => text),
      MONTHS
    );
    assert.deepEqual(
      months.map(({ x }) => Math.round(x)),
      centres
    );
    assert.deepEqual(
      lines[0]?.map(([x]) => Math.round(x)),
      centres
    );
  });
}

const FIRST_OF_MONTH = ["46023", "46054", "46082", "46113"];
const dateAxes = (format: Record<string, string>) => [
  { ...COLUMN_AXES[0]!, axisKind: "dateAx", ...format },
  COLUMN_AXES[1]!
];
const savedDates = (categoryFormatCode: string) => ({
  ...savedInChart(FULL),
  categoryFormatCode,
  categoryRef: "S!$A$1:$A$4",
  categoryValues: cachedPoints(FIRST_OF_MONTH)
});
const LINKED = { numberFormatCode: "General", numberFormatLinkedToSource: "1" };
const OWN = { numberFormatCode: "mmm yy", numberFormatLinkedToSource: "0" };

for (const [name, series, axis, categoryFormat, first] of [
  ["the saved format", savedDates("yyyy-mm-dd"), LINKED, "", "2026-01-01"],
  ["the format of the cells", savedDates("General"), LINKED, "d-mmm", "1-Jan"],
  ["the axis format", savedDates("yyyy-mm-dd"), OWN, "", "Jan 26"],
  ["the axis format without a cache", onlyInSheet(), OWN, "d-mmm", "Jan 26"],
  ["the cells without a cache", onlyInSheet(), LINKED, "d-mmm", "1-Jan"]
] as const) {
  test(`a date axis shows dates in ${name}`, () => {
    const { texts } = draw("lineChart", series, FULL, {
      axes: dateAxes(axis),
      categories: FIRST_OF_MONTH,
      categoryFormat
    });
    assert.ok(texts.some(({ text }) => text === first));
    assert.ok(!texts.some(({ text }) => FIRST_OF_MONTH.includes(text)));
  });
}

test("a date axis counts from 1904 when the workbook does", () => {
  const { texts } = draw("lineChart", savedDates("yyyy-mm-dd"), FULL, {
    axes: dateAxes(LINKED),
    categories: FIRST_OF_MONTH,
    date1904: "1"
  });
  assert.ok(texts.some(({ text }) => text === "2030-01-02"));
});

test("a scatter axis shows dates, not the letters of their format", () => {
  const { texts } = draw(
    "scatterChart",
    { xValues: cachedPoints(FIRST_OF_MONTH), yValues: cachedPoints(FULL) },
    FULL,
    {
      axes: [
        {
          axisId: "1",
          axisKind: "valAx",
          axisPosition: "b",
          crossingAxisId: "2",
          numberFormatCode: "yyyy-mm-dd"
        },
        { ...COLUMN_AXES[1]!, crossingAxisId: "1" }
      ]
    }
  );
  assert.ok(texts.some(({ text }) => /^202[56]-\d\d-\d\d$/u.test(text)));
  assert.ok(!texts.some(({ text }) => text.includes("yyyy")));
});
