import assert from "node:assert/strict";
import { test } from "node:test";
import { drawSlide } from "./pptx-slide.ts";

type Cells = (number | string | undefined)[];

const MONTHS = ["Jan", "Feb", "Mar", "Apr"];
const FULL = [10, 20, 30, 40];
const FEB_BLANK = [10, undefined, 30, 40];

/** Like the converter, one text per cell and an empty one for a blank cell. */
const texts = (cells: Cells) => cells.map((cell) => String(cell ?? ""));

async function draw(
  chartType: string,
  rows: Cells[],
  {
    axisFormat = "General",
    axisLinked = "1",
    categories = MONTHS as Cells,
    categoryFormat = "General",
    date1904 = "0",
    displayBlanksAs = "gap"
  } = {}
) {
  const document = await drawSlide([
    {
      chartSummary: {
        axes: [
          {
            axisKind: "dateAx",
            numberFormatCode: axisFormat,
            numberFormatLinkedToSource: axisLinked
          }
        ],
        categories: texts(categories),
        categoryFormatCode: categoryFormat,
        chartType,
        date1904,
        displayBlanksAs,
        series: rows.map((row, index) => ({
          index: String(index),
          name: `Series ${index}`,
          values: texts(row)
        }))
      },
      transformCx: "4572000",
      transformCy: "2743200"
    }
  ]);
  const read = (selector: string, ...names: string[]) =>
    Array.from(document.querySelectorAll(selector), (element) =>
      names.map((name) => element.getAttribute(name)).join(" ")
    );
  const series = "[data-tsh-pptx-chart-series-index]";
  const labels = Array.from(document.querySelectorAll("text"), (element) => ({
    text: element.textContent,
    x: Number(element.getAttribute("x"))
  }));
  return {
    areas: read(`${series} > path[opacity]`, "d"),
    bars: read(`${series} > rect`, "x", "y", "width", "height"),
    dots: read(`${series} circle`, "cx", "cy"),
    labels: labels.filter(({ text }) => MONTHS.includes(text)),
    lines: read(`${series} > path[fill=none]`, "d"),
    slices: read("[data-tsh-pptx-chart-slice]", "fill"),
    texts: labels.map(({ text }) => text)
  };
}

for (const blank of [1, 3]) {
  test(`without ${MONTHS[blank]} the other bars keep their month`, async () => {
    const cells = [40, 20, 30, 10];
    const full = await draw("bar", [cells]);
    const { bars, labels } = await draw("bar", [
      cells.map((cell, month) => (month === blank ? undefined : cell))
    ]);
    assert.deepEqual(
      bars,
      full.bars.filter((_, month) => month !== blank)
    );
    assert.deepEqual(labels, full.labels);
  });
}

test("a pie leaves a blank month out and keeps the other colours", async () => {
  const [jan, , mar, apr] = (await draw("pie", [FULL])).slices;
  const { labels, slices } = await draw("pie", [FEB_BLANK]);
  assert.deepEqual(slices, [jan, mar, apr]);
  assert.deepEqual(
    labels.map(({ text }) => text),
    ["Jan", "Mar", "Apr"]
  );
});

for (const [axis, cells, categories] of [
  ["y", FEB_BLANK, [1, 2, 3, 4]],
  ["x", FULL, [1, undefined, 3, 4]]
] as const) {
  test(`a scatter point without ${axis} is left out and the others stay`, async () => {
    const [jan, , mar, apr] = (
      await draw("scatter", [FULL], { categories: [1, 2, 3, 4] })
    ).dots;
    const { dots } = await draw("scatter", [[...cells]], {
      categories: [...categories]
    });
    assert.deepEqual(dots, [jan, mar, apr]);
  });
}

test("a month without a name leaves the other names in place", async () => {
  const [jan, , mar, apr] = (await draw("bar", [FULL])).labels;
  const { labels } = await draw("bar", [FULL], {
    categories: ["Jan", undefined, "Mar", "Apr"]
  });
  assert.deepEqual(labels, [jan, mar, apr]);
});

const FIRST_OF_MONTH = ["46023.0", undefined, "46082.0", "46113.0"];

for (const [name, format, dates] of [
  ["the saved format", {}, ["2026-01-01", "2026-03-01", "2026-04-01"]],
  [
    "the axis format",
    { axisFormat: "mmm yy", axisLinked: "0" },
    ["Jan 26", "Mar 26", "Apr 26"]
  ],
  [
    "a presentation that counts from 1904",
    { date1904: "1" },
    ["2030-01-02", "2030-03-02", "2030-04-02"]
  ]
] as const) {
  test(`a date axis shows dates in ${name}`, async () => {
    const { texts } = await draw("line", [FULL], {
      categories: FIRST_OF_MONTH,
      categoryFormat: "yyyy\\-mm\\-dd",
      ...format
    });
    assert.deepEqual(
      texts.filter((text) => text && !/^\d+$|^Series/u.test(text)),
      dates
    );
  });
}
