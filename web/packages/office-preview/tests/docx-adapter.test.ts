import assert from "node:assert/strict";
import { test } from "node:test";
import { adaptOoxmlDocxToRenderDocument } from "../src/adapter/docx/index.ts";

const styleDefinitions = [
  {
    styleId: "Base",
    type: "paragraph",
    runProperties: { b: { val: "1" }, color: { val: "333333" } },
    paragraphProperties: { jc: { val: "center" } }
  },
  {
    styleId: "Child",
    type: "paragraph",
    basedOn: "Base",
    runProperties: { color: { val: "FF0000" }, sz: { val: "30" } },
    paragraphProperties: { ind: { left: "720" } }
  },
  {
    styleId: "Grid",
    type: "table",
    tableStyleRegions: [{ type: "wholeTable", runProperties: { i: { val: "1" } } }]
  }
];

const paragraph = {
  type: "paragraph",
  styleId: "Child",
  inlines: [{ type: "textRun", text: "a" }]
};

const table = {
  type: "table",
  styleId: "Grid",
  rows: [{ cells: [{ blocks: [paragraph] }, { blocks: [paragraph] }] }]
};

test("a style chain applies the same to every paragraph that uses it", () => {
  const document = adaptOoxmlDocxToRenderDocument({
    kind: "document",
    styleDefinitions,
    body: [paragraph, table, paragraph]
  });
  const section = document.blocks[0];
  assert.ok(section?.type === "section");
  const [first, tableBlock, last] = section.blocks;
  assert.ok(first?.type === "paragraph" && last?.type === "paragraph");
  assert.ok(tableBlock?.type === "table");
  const inCells = tableBlock.rows[0]!.cells.map((cell) => {
    const block = cell.blocks[0];
    assert.ok(block?.type === "paragraph");
    return block;
  });
  const look = (block: typeof first) => ({
    style: block.style,
    inlines: block.inlines
  });
  const runs = (block: typeof first) =>
    block.inlines.map((inline) => {
      assert.ok(inline.type === "text");
      const { bold, color, fontSizePx, italic } = inline.style ?? {};
      return [inline.text, bold, color, fontSizePx, italic];
    });

  assert.equal(first.style?.textAlign, "center");
  assert.equal(first.style?.paddingLeftPx, 48);
  assert.deepEqual(runs(first), [["a", true, "#FF0000", 20, undefined]]);
  assert.deepStrictEqual(look(last), look(first));
  assert.deepStrictEqual(look(inCells[1]!), look(inCells[0]!));
  assert.deepEqual(runs(inCells[0]!), [["a", true, "#FF0000", 20, true]]);
});

const text = (value: string) => ({ type: "textRun", text: value });
const pageBreak = { type: "break", breakType: "page" };
const renderedBreak = { type: "specialCharacter", kind: "lastRenderedPageBreak" };

function adaptBody(body: unknown[], document: Record<string, unknown> = {}) {
  const section = adaptOoxmlDocxToRenderDocument({
    kind: "document",
    body,
    ...document
  }).blocks[0];
  assert.ok(section?.type === "section");
  return section;
}

test("a page starts where Word last broke it, and once per break", () => {
  const paragraphOf = (...inlines: unknown[]) => ({ type: "paragraph", inlines });
  const { blocks } = adaptBody([
    paragraphOf(text("one"), renderedBreak, text("two")),
    paragraphOf(pageBreak, renderedBreak, text("three"))
  ]);

  assert.deepEqual(
    blocks.map((block) => {
      assert.ok(block.type === "paragraph");
      return [
        block.inlines.map((inline) => inline.type === "text" && inline.text),
        block.style?.pageBreakBefore
      ];
    }),
    [
      [["one"], undefined],
      [["two"], true],
      [["three"], true]
    ]
  );
});

test("a list without a definition gets no invented number", () => {
  const item = {
    type: "paragraph",
    inlines: [text("item")],
    numberingId: "7",
    numberingLevel: "0"
  };
  const label = (levels: unknown[]) => {
    const [block] = adaptBody([item], {
      numberingDefinitions: [{ levels, numberingId: "7" }]
    }).blocks;
    assert.ok(block?.type === "paragraph");
    return block.list?.label;
  };

  assert.equal(label([{ format: "decimal", level: "0", start: "1", text: "(%1)" }]), "(1)");
  assert.equal(label([]), undefined);
});

test("a row takes the look its conditional style names", () => {
  const cell = { blocks: [{ type: "paragraph", inlines: [text("a")] }] };
  const region = (type: string, fill: string) => ({
    tableCellProperties: { shd: { fill } },
    type
  });
  const { blocks } = adaptBody(
    [
      {
        type: "table",
        styleId: "Grid",
        rows: [
          { cells: [cell], properties: { cnfStyle: { val: "100000000000" } } },
          { cells: [cell], properties: { cnfStyle: { lastRow: "1" } } }
        ]
      }
    ],
    {
      styleDefinitions: [
        {
          styleId: "Grid",
          tableStyleRegions: [region("firstRow", "4F81BD"), region("lastRow", "C0504D")],
          type: "table"
        }
      ]
    }
  );
  assert.ok(blocks[0]?.type === "table");

  assert.deepEqual(
    blocks[0].rows.map(({ cells }) => cells[0]?.style?.backgroundColor),
    ["#4F81BD", "#C0504D"]
  );
});

test("docx hyperlinks allow only safe schemes and degrade disallowed links to plain text", () => {
  const link = (target: string, label: string) => ({
    type: "hyperlink",
    target,
    inlines: [text(label)]
  });
  const [block] = adaptBody([
    {
      type: "paragraph",
      inlines: [
        link("javascript:alert(1)", "js"),
        link("java\tscript:alert(1)", "tab-js"),
        link("data:text/html,<script>alert(1)</script>", "data"),
        link("file:///etc/passwd", "file"),
        link("ftp://example.com/file", "ftp"),
        link("https://example.com/docs", "https"),
        link("mailto:user@example.com", "mail"),
        link("tel:+15551234567", "tel"),
        { type: "hyperlink", anchor: "section-1", inlines: [text("anchor")] }
      ]
    }
  ]).blocks;
  assert.ok(block?.type === "paragraph");

  assert.deepEqual(
    block.inlines.map((inline) =>
      inline.type === "hyperlink"
        ? { type: "hyperlink", href: inline.href }
        : { type: inline.type, text: inline.type === "text" ? inline.text : "" }
    ),
    [
      { type: "text", text: "js" },
      { type: "text", text: "tab-js" },
      { type: "text", text: "data" },
      { type: "text", text: "file" },
      { type: "text", text: "ftp" },
      { type: "hyperlink", href: "https://example.com/docs" },
      { type: "hyperlink", href: "mailto:user@example.com" },
      { type: "hyperlink", href: "tel:+15551234567" },
      { type: "hyperlink", href: "#section-1" }
    ]
  );
});

test("docx images drop remote, blob, and svg external URLs while keeping inline raster data and embedded parts", () => {
  const drawing = (imageTarget: string, imageTargetMode?: string) => ({
    type: "drawing",
    name: imageTarget,
    imageTarget,
    imageTargetMode
  });
  const section = adaptOoxmlDocxToRenderDocument(
    {
      kind: "document",
      body: [
        {
          type: "paragraph",
          inlines: [
            drawing("https://tracker.example/pixel.png", "External"),
            drawing("//tracker.example/pixel.png", "External"),
            drawing("blob:https://app.example/secret", "External"),
            drawing("data:image/svg+xml,<svg/>", "External"),
            drawing("data:image/png;base64,iVBORw0KGgo=", "External"),
            drawing("word/media/image1.png")
          ]
        }
      ]
    },
    {
      resolveResourceUrl: (partPath) => `blob:internal/${partPath}`
    }
  ).blocks[0];
  assert.ok(section?.type === "section");
  const [block] = section.blocks;
  assert.ok(block?.type === "paragraph");

  assert.deepEqual(
    block.inlines.map((inline) => (inline.type === "image" ? inline.src : undefined)),
    [
      undefined,
      undefined,
      undefined,
      undefined,
      "data:image/png;base64,iVBORw0KGgo=",
      "blob:internal/word/media/image1.png"
    ]
  );
});
