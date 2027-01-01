import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import * as React from "react";

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) {
      return { format: "module", source: "export default '';", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const requireFromWorkbench = createRequire(
  new URL("../../../apps/workbench/package.json", import.meta.url)
);
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");
const { createRoot } = requireFromWorkbench(
  "react-dom/client"
) as typeof import("react-dom/client");

const { parseRtfStructure, hasRtfSignature } = await import(
  "../src/rtf/parseRtfStructure.ts"
);
const { renderRtfDocumentToElements } = await import(
  "../src/rtf/renderRtfDocument.ts"
);
const { createDefaultWorkspaceFileViewerCatalog } = await import(
  "../src/presets/index.ts"
);
const { WorkspaceFileViewer } = await import(
  "../src/react/WorkspaceFileViewer.tsx"
);

// Valid 1x1 red PNG as hex for RTF \pict\pngblip
const ONE_BY_ONE_PNG_HEX =
  "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de" +
  "0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082";

function encodeAscii(rtf: string): ArrayBuffer {
  const bytes = new Uint8Array(rtf.length);
  for (let i = 0; i < rtf.length; i += 1) {
    bytes[i] = rtf.charCodeAt(i) & 0xff;
  }
  return bytes.buffer;
}

function withDomEnv<T>(run: (dom: InstanceType<typeof JSDOM>) => Promise<T>): Promise<T> {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
    SVGElement: globalThis.SVGElement,
    DOMParser: globalThis.DOMParser,
    MutationObserver: globalThis.MutationObserver,
    getComputedStyle: globalThis.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>)
      .IS_REACT_ACT_ENVIRONMENT,
  };
  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.DOMParser = dom.window.DOMParser;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return run(dom).finally(() => {
    Object.assign(globalThis, prev);
  });
}

function mountRendered(dom: InstanceType<typeof JSDOM>, elements: HTMLElement[]): HTMLElement {
  const container = dom.window.document.createElement("div");
  for (const el of elements) {
    container.appendChild(el);
  }
  return container;
}

function normalizedText(el: Element | null | undefined): string {
  return (el?.textContent ?? "").replace(/\s+/g, " ").trim();
}

describe("RTF table parsing & rendering (QA-010)", () => {
  it("reconstructs two-column multi-row CJK+English table without flattening cells or swallowing trailing text", async () => {
    await withDomEnv(async (dom) => {
      // Uses both \u Unicode escapes and GBK (\ansicpg936) hex escapes (\'b1\'be\'c2\'d6 = 本轮)
      // and omits \par before \cell / \row just like qa-office-multi.rtf.
      const rtf = String.raw`{\rtf1\ansi\ansicpg936\deff0
{\fonttbl{\f0\fnil\fcharset134 SimSun;}}
\pard Intro paragraph\par
\trowd\trhdr\cellx4200\cellx8400
\pard\intbl QA\endash CELL\endash 1\cell \u21015? 2\cell\row
\trowd\cellx4200\cellx8400
\pard\intbl \'b1\'be\'c2\'d6\u26679?\u26412?\cell 1\cell\row
\pard Trailing paragraph\par
}`;

      const elements = await renderRtfDocumentToElements(encodeAscii(rtf), {
        doc: dom.window.document,
      });
      const root = mountRendered(dom, elements);

      const tables = root.querySelectorAll("table");
      assert.equal(tables.length, 1, "expected exactly one rendered table");

      const rows = tables[0]!.querySelectorAll("tbody > tr");
      assert.equal(rows.length, 2, "expected 2 table rows");
      assert.equal(rows[0]!.dataset.rtfHeader, "true");

      const row0Cells = rows[0]!.querySelectorAll("th, td");
      assert.equal(row0Cells.length, 2);
      assert.equal(row0Cells[0]!.tagName, "TH");
      assert.equal(normalizedText(row0Cells[0]), "QA–CELL–1");
      assert.equal(normalizedText(row0Cells[1]), "列 2");

      const row1Cells = rows[1]!.querySelectorAll("td");
      assert.equal(row1Cells.length, 2);
      assert.equal(normalizedText(row1Cells[0]), "本轮样本");
      assert.equal(normalizedText(row1Cells[1]), "1");

      // Column widths from \cellx4200\cellx8400 should be 50% / 50%
      const cols = tables[0]!.querySelectorAll("colgroup > col");
      assert.equal(cols.length, 2);
      assert.equal((cols[0] as HTMLElement).style.width, "50%");
      assert.equal((cols[1] as HTMLElement).style.width, "50%");

      // Intro and trailing paragraphs must remain outside <table>
      const allText = normalizedText(root);
      assert.ok(allText.includes("Intro paragraph"));
      assert.ok(allText.includes("Trailing paragraph"));
      assert.equal(
        normalizedText(tables[0]).includes("Trailing paragraph"),
        false,
        "trailing body text must not be swallowed into table"
      );
    });
  });

  it("supports row definitions (\\trowd...\\cellx) placed at the end of a row before \\row and inherited across rows", async () => {
    await withDomEnv(async (dom) => {
      const rtf = String.raw`{\rtf1\ansi\ansicpg1252\deff0
{\fonttbl{\f0 Arial;}}
\pard\intbl Left A\cell Right A\cell
\trowd\cellx3000\cellx9000\row
\pard\intbl Left B\cell Right B\cell\row
\pard After\par
}`;

      const elements = await renderRtfDocumentToElements(encodeAscii(rtf), {
        doc: dom.window.document,
      });
      const root = mountRendered(dom, elements);
      const table = root.querySelector("table");
      assert.ok(table, "expected table for trailing-trowd syntax");

      const rows = table.querySelectorAll("tbody > tr");
      assert.equal(rows.length, 2);
      assert.deepEqual(
        Array.from(rows[0]!.querySelectorAll("td")).map(normalizedText),
        ["Left A", "Right A"]
      );
      assert.deepEqual(
        Array.from(rows[1]!.querySelectorAll("td")).map(normalizedText),
        ["Left B", "Right B"]
      );

      const cols = table.querySelectorAll("colgroup > col");
      assert.equal(cols.length, 2);
      assert.equal((cols[0] as HTMLElement).style.width, "33.33%");
      assert.equal((cols[1] as HTMLElement).style.width, "66.67%");
    });
  });

  it("keeps multi-paragraph cells (\\par + \\pard\\intbl) inside one <td> and auto-closes unclosed tables", async () => {
    await withDomEnv(async (dom) => {
      const rtf = String.raw`{\rtf1\ansi\ansicpg1252\deff0
{\fonttbl{\f0 Arial;}}
\trowd\cellx4000\cellx8000
\pard\intbl\b Para 1\par
\pard\plain\qc\intbl Para 2\cell
\pard\intbl Single\cell\row
\trowd\cellx4000\cellx8000
\pard\intbl Unclosed Cell A\cell Unclosed Cell B\par
\pard Body after unclosed table\par
}`;

      const elements = await renderRtfDocumentToElements(encodeAscii(rtf), {
        doc: dom.window.document,
      });
      const root = mountRendered(dom, elements);
      const tables = root.querySelectorAll("table");
      assert.equal(tables.length, 1);

      const rows = tables[0]!.querySelectorAll("tbody > tr");
      assert.equal(rows.length, 2, "expected both closed and auto-closed rows");

      const multiCell = rows[0]!.querySelectorAll("td")[0]!;
      const cellParagraphs = Array.from(multiCell.children).map(normalizedText);
      assert.deepEqual(cellParagraphs, ["Para 1", "Para 2"]);
      assert.equal(
        multiCell.children[0]!.querySelector("span")?.style.fontWeight,
        "bold"
      );
      assert.equal(
        multiCell.children[1]!.querySelector("span")?.style.fontWeight ?? "",
        ""
      );
      assert.equal((multiCell.children[1] as HTMLElement).style.textAlign, "center");

      const unclosedCells = Array.from(rows[1]!.querySelectorAll("td")).map(normalizedText);
      assert.deepEqual(unclosedCells, ["Unclosed Cell A", "Unclosed Cell B"]);

      assert.equal(
        normalizedText(tables[0]).includes("Body after unclosed table"),
        false,
        "unclosed table must auto-close before non-table paragraph"
      );
      assert.ok(normalizedText(root).includes("Body after unclosed table"));
    });
  });

  it("renders embedded \\pict and \\shppict PNG images inside table cells without corrupting sibling columns", async () => {
    await withDomEnv(async (dom) => {
      const rtf =
        "{\\rtf1\\ansi\\ansicpg1252\\deff0" +
        "{\\fonttbl{\\f0 Arial;}}" +
        "\\trowd\\cellx4000\\cellx8000" +
        `\\pard\\intbl Label cell\\cell {\\pict\\pngblip\\picw1\\pich1 ${ONE_BY_ONE_PNG_HEX}}\\cell\\row` +
        "\\trowd\\cellx4000\\cellx8000" +
        `\\pard\\intbl {\\shppict{\\pict\\pngblip\\picw1\\pich1 ${ONE_BY_ONE_PNG_HEX}}}\\cell Caption cell\\cell\\row` +
        "}";

      const elements = await renderRtfDocumentToElements(encodeAscii(rtf), {
        doc: dom.window.document,
      });
      const root = mountRendered(dom, elements);
      const rows = root.querySelectorAll("table tbody > tr");
      assert.equal(rows.length, 2);

      const r0Cells = rows[0]!.querySelectorAll("td");
      assert.equal(normalizedText(r0Cells[0]), "Label cell");
      const img0 = r0Cells[1]!.querySelector("img");
      assert.ok(img0, "expected embedded PNG image in row 0 col 1");
      assert.ok(img0.src.startsWith("data:image/png;base64,"));

      const r1Cells = rows[1]!.querySelectorAll("td");
      const img1 = r1Cells[0]!.querySelector("img");
      assert.ok(img1, "expected shppict PNG image in row 1 col 0");
      assert.ok(img1.src.startsWith("data:image/png;base64,"));
      assert.equal(normalizedText(r1Cells[1]), "Caption cell");
    });
  });

  it("handles horizontal (\\clmgf/\\clmrg) and vertical (\\clvmgf/\\clvmrg) cell merges and multi-page multiple tables", async () => {
    await withDomEnv(async (dom) => {
      const rtf = String.raw`{\rtf1\ansi\ansicpg1252\deff0
{\fonttbl{\f0 Arial;}}
\pard Page 1 Heading\par
\trowd\clmgf\cellx3000\clmrg\cellx6000\cellx9000
\pard\intbl Merged Header\cell\cell Right Header\cell\row
\trowd\clvmgf\cellx3000\cellx6000\cellx9000
\pard\intbl Tall Left\cell Mid 1\cell Right 1\cell\row
\trowd\clvmrg\cellx3000\cellx6000\cellx9000
\pard\intbl\cell Mid 2\cell Right 2\cell\row
\page
\pard Page 2 Heading\par
\trowd\cellx4500\cellx9000
\pard\intbl P2 Col 1\cell P2 Col 2\cell\row
\pard Final Footer\par
}`;

      const elements = await renderRtfDocumentToElements(encodeAscii(rtf), {
        doc: dom.window.document,
      });
      const root = mountRendered(dom, elements);
      const tables = root.querySelectorAll("table");
      assert.equal(tables.length, 2, "expected 2 separate tables across pages");

      // Table 1 merge checks
      const t1Rows = tables[0]!.querySelectorAll("tbody > tr");
      assert.equal(t1Rows.length, 3);

      const t1r0 = t1Rows[0]!.querySelectorAll("td");
      assert.equal(t1r0.length, 2);
      assert.equal(t1r0[0]!.colSpan, 2);
      assert.equal(normalizedText(t1r0[0]), "Merged Header");
      assert.equal(normalizedText(t1r0[1]), "Right Header");

      const t1r1 = t1Rows[1]!.querySelectorAll("td");
      assert.equal(t1r1.length, 3);
      assert.equal(t1r1[0]!.rowSpan, 2);
      assert.equal(normalizedText(t1r1[0]), "Tall Left");
      assert.equal(normalizedText(t1r1[1]), "Mid 1");
      assert.equal(normalizedText(t1r1[2]), "Right 1");

      const t1r2 = t1Rows[2]!.querySelectorAll("td");
      assert.equal(t1r2.length, 2, "vertically merged cell must be omitted from row 2");
      assert.equal(normalizedText(t1r2[0]), "Mid 2");
      assert.equal(normalizedText(t1r2[1]), "Right 2");

      // Table 2 check
      const t2Cells = Array.from(tables[1]!.querySelectorAll("td")).map(normalizedText);
      assert.deepEqual(t2Cells, ["P2 Col 1", "P2 Col 2"]);

      const textOrder = normalizedText(root);
      assert.ok(textOrder.indexOf("Page 1 Heading") < textOrder.indexOf("Merged Header"));
      assert.ok(textOrder.indexOf("Right 2") < textOrder.indexOf("Page 2 Heading"));
      assert.ok(textOrder.indexOf("Page 2 Heading") < textOrder.indexOf("P2 Col 1"));
      assert.ok(textOrder.indexOf("P2 Col 2") < textOrder.indexOf("Final Footer"));
    });
  });

  it("degrades nested tables safely without letting \\nesttableprops corrupt outer columns", async () => {
    await withDomEnv(async (dom) => {
      const rtf = String.raw`{\rtf1\ansi\ansicpg1252\deff0
{\fonttbl{\f0 Arial;}}
\trowd\cellx4500\cellx9000
\pard\intbl Outer Left\cell
\pard\intbl\itap2 Inner A1\nestcell{\nonesttables\par}Inner A2\nestcell{\nonesttables\par}{\*\nesttableprops\trowd\cellx1500\cellx3000\nestrow}\nestrow
\pard\intbl\itap1\cell\row
}`;

      const elements = await renderRtfDocumentToElements(encodeAscii(rtf), {
        doc: dom.window.document,
      });
      const root = mountRendered(dom, elements);
      const tables = root.querySelectorAll("table");
      assert.equal(tables.length, 1);

      const cells = tables[0]!.querySelectorAll("tbody > tr > td");
      assert.equal(cells.length, 2);
      assert.equal(normalizedText(cells[0]), "Outer Left");
      assert.ok(normalizedText(cells[1]).includes("Inner A1"));
      assert.ok(normalizedText(cells[1]).includes("Inner A2"));

      // Outer column widths must remain 50% / 50% (not overwritten by nesttableprops)
      const cols = tables[0]!.querySelectorAll("colgroup > col");
      assert.equal(cols.length, 2);
      assert.equal((cols[0] as HTMLElement).style.width, "50%");
      assert.equal((cols[1] as HTMLElement).style.width, "50%");
    });
  });

  it("handles groups spanning across \\cell boundaries and unclosed tables at EOF cleanly", async () => {
    await withDomEnv(async (dom) => {
      const rtf = String.raw`{\rtf1\ansi\ansicpg1252\deff0
{\fonttbl{\f0 Arial;}}
\trowd\cellx4000\cellx8000
\pard\intbl {\b Bold A\cell Still Bold B}\cell\row
\trowd\cellx4000\cellx8000
\pard\intbl EOF Left\cell EOF Right
}`;

      const elements = await renderRtfDocumentToElements(encodeAscii(rtf), {
        doc: dom.window.document,
      });
      const root = mountRendered(dom, elements);
      const rows = root.querySelectorAll("table tbody > tr");
      assert.equal(rows.length, 2);

      const r0Cells = rows[0]!.querySelectorAll("td");
      assert.equal(normalizedText(r0Cells[0]), "Bold A");
      assert.equal(normalizedText(r0Cells[1]), "Still Bold B");
      assert.equal(
        r0Cells[0]!.querySelector("span")?.style.fontWeight,
        "bold"
      );
      assert.equal(
        r0Cells[1]!.querySelector("span")?.style.fontWeight,
        "bold"
      );

      const r1Cells = rows[1]!.querySelectorAll("td");
      assert.deepEqual(Array.from(r1Cells).map(normalizedText), [
        "EOF Left",
        "EOF Right",
      ]);
    });
  });

  it("preserves fast-path non-table RTF rendering with codepages, bold text, and images", async () => {
    await withDomEnv(async (dom) => {
      const rtf =
        "{\\rtf1\\ansi\\ansicpg936\\deff0" +
        "{\\fonttbl{\\f0\\fnil\\fcharset134 SimSun;}}" +
        "\\pard {\\b Hello} \\'b1\\'be\\'c2\\'d6\\par" +
        `{\\pict\\pngblip\\picw1\\pich1 ${ONE_BY_ONE_PNG_HEX}}\\par` +
        "}";

      const parsed = parseRtfStructure(encodeAscii(rtf));
      assert.equal(parsed.hasTables, false);

      const elements = await renderRtfDocumentToElements(encodeAscii(rtf), {
        doc: dom.window.document,
      });
      const root = mountRendered(dom, elements);
      assert.equal(root.querySelectorAll("table").length, 0);
      assert.ok(normalizedText(root).includes("Hello 本轮"));
      assert.ok(root.querySelector("img")?.src.startsWith("data:image/png;base64,"));
    });
  });

  it("strips unsafe hyperlink schemes and isolates external links in plain and table RTF documents", async () => {
    await withDomEnv(async (dom) => {
      const plainRtf = String.raw`{\rtf1\ansi
{\field{\*\fldinst HYPERLINK "javascript:alert(1)"}{\fldrslt Evil JS}}
{\field{\*\fldinst HYPERLINK "file:///etc/passwd"}{\fldrslt Local File}}
{\field{\*\fldinst HYPERLINK "https://example.com/docs"}{\fldrslt Safe Docs}}
{\field{\*\fldinst HYPERLINK "mailto:user@example.com"}{\fldrslt Email}}
{\field{\*\fldinst HYPERLINK "#sec-1"}{\fldrslt Section}}
}`;
      const plainRoot = mountRendered(
        dom,
        await renderRtfDocumentToElements(encodeAscii(plainRtf), {
          doc: dom.window.document,
        })
      );
      const plainAnchors = Array.from(plainRoot.querySelectorAll("a"));
      assert.equal(plainAnchors.length, 5);
      assert.equal(normalizedText(plainAnchors[0]), "Evil JS");
      assert.equal(plainAnchors[0]!.getAttribute("href"), null);
      assert.equal(normalizedText(plainAnchors[1]), "Local File");
      assert.equal(plainAnchors[1]!.getAttribute("href"), null);
      assert.equal(plainAnchors[2]!.getAttribute("href"), "https://example.com/docs");
      assert.equal(plainAnchors[2]!.getAttribute("target"), "_blank");
      assert.equal(plainAnchors[2]!.getAttribute("rel"), "noopener noreferrer");
      assert.equal(plainAnchors[3]!.getAttribute("href"), "mailto:user@example.com");
      assert.equal(plainAnchors[3]!.getAttribute("target"), null);
      assert.equal(plainAnchors[4]!.getAttribute("href"), "#sec-1");
      assert.equal(plainAnchors[4]!.getAttribute("target"), null);

      const tableRtf = String.raw`{\rtf1\ansi
\trowd\cellx4200\cellx8400
\pard\intbl {\field{\*\fldinst HYPERLINK "javascript:alert(2)"}{\fldrslt Bad Cell}}\cell
{\field{\*\fldinst HYPERLINK "https://example.com/table"}{\fldrslt Good Cell}}\cell\row
}`;
      const tableRoot = mountRendered(
        dom,
        await renderRtfDocumentToElements(encodeAscii(tableRtf), {
          doc: dom.window.document,
        })
      );
      const tableAnchors = Array.from(tableRoot.querySelectorAll("a"));
      assert.equal(tableAnchors.length, 2);
      assert.equal(normalizedText(tableAnchors[0]), "Bad Cell");
      assert.equal(tableAnchors[0]!.getAttribute("href"), null);
      assert.equal(tableAnchors[1]!.getAttribute("href"), "https://example.com/table");
      assert.equal(tableAnchors[1]!.getAttribute("target"), "_blank");
      assert.equal(tableAnchors[1]!.getAttribute("rel"), "noopener noreferrer");
    });
  });
});
