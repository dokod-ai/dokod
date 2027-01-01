import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JSDOM } from "jsdom";
import {
  extractInlineChoices,
  extractRenderableInlineChoices,
} from "./inlineChoices.ts";
import {
  buildHandDrawnArrowGeometry,
  buildHighlighterStrokeGeometry,
  measureChoiceHighlight,
  measureHighlightLines,
  readChoiceQuoteExcerpt,
  resolveChoiceQuoteRanges,
  stripInlineMarkdownForQuote,
} from "./choiceQuoteHighlight.ts";

function withDom<T>(html: string, fn: (root: HTMLElement, win: JSDOM["window"]) => T): T {
  const dom = new JSDOM(`<div id="root">${html}</div>`);
  const prevDoc = globalThis.document;
  const prevNodeFilter = globalThis.NodeFilter;
  const prevElement = globalThis.Element;
  Object.assign(globalThis, {
    document: dom.window.document,
    NodeFilter: dom.window.NodeFilter,
    Element: dom.window.Element,
  });
  try {
    return fn(dom.window.document.getElementById("root")!, dom.window);
  } finally {
    Object.assign(globalThis, {
      document: prevDoc,
      NodeFilter: prevNodeFilter,
      Element: prevElement,
    });
  }
}

describe("inlineChoices JSONL parsing", () => {
  it("extracts label and optional quote from JSONL choices", () => {
    const raw = [
      "快检段现在五项全列，通过的也列。要不要改成「有问题的才展开，通过的收起成一行」？",
      "",
      "```choices",
      '{"label":"改成只展开有问题的，通过的收起一行","quote":"要不要改成「有问题的才展开，通过的收起成一行」？"}',
      '{"label":"保持全列，然后提交开 PR"}',
      "```",
    ].join("\n");

    const extracted = extractInlineChoices(raw);
    assert.equal(
      extracted.body,
      "快检段现在五项全列，通过的也列。要不要改成「有问题的才展开，通过的收起成一行」？",
    );
    assert.deepEqual(extracted.choices, [
      "改成只展开有问题的，通过的收起一行",
      "保持全列，然后提交开 PR",
    ]);
    assert.deepEqual(extracted.choiceItems, [
      {
        label: "改成只展开有问题的，通过的收起一行",
        quote: "要不要改成「有问题的才展开，通过的收起成一行」？",
      },
      {
        label: "保持全列，然后提交开 PR",
      },
    ]);
  });

  it("drops an overlong quote while preserving the valid label", () => {
    const longQuote = "长引用".repeat(70);
    const raw = `请确认方案：\n\n\`\`\`choices\n{"label":"采用方案 A","quote":"${longQuote}"}\n\`\`\``;
    const extracted = extractInlineChoices(raw);
    assert.deepEqual(extracted.choices, ["采用方案 A"]);
    assert.deepEqual(extracted.choiceItems, [{ label: "采用方案 A" }]);
  });

  it("rejects the whole block when a JSONL label exceeds 120 chars", () => {
    const longLabel = "超长选项".repeat(35);
    const raw = `请确认：\n\n\`\`\`choices\n{"label":"${longLabel}","quote":"请确认"}\n\`\`\``;
    const extracted = extractInlineChoices(raw);
    assert.equal(extracted.body, "请确认：");
    assert.deepEqual(extracted.choices, []);
    assert.deepEqual(extracted.choiceItems, []);
  });

  it("falls back to legacy plain text for non-JSON brace lines and mixes cleanly", () => {
    const raw = [
      "选择模板：",
      "```choices",
      "{env}/prod",
      '{"label":"提交 PR","quote":"直接提 PR"}',
      "提交 PR",
      "```",
    ].join("\n");
    const extracted = extractRenderableInlineChoices(raw, false);
    assert.deepEqual(extracted.choices, ["{env}/prod", "提交 PR"]);
    assert.deepEqual(extracted.choiceItems, [
      { label: "{env}/prod" },
      { label: "提交 PR", quote: "直接提 PR" },
    ]);
  });

  // The cases mirror backend channel/inline_choices_test.go.
  it("offers the label of malformed JSON and never the JSON itself", () => {
    const labels = (...lines: string[]) =>
      extractInlineChoices(["选下一步：", "```choices", ...lines, "```"].join("\n")).choices;
    assert.deepEqual(
      labels(
        '{"label":"改用 "auto" 模式","quote":"把 mode 从 "manual" 改成 "auto""},',
        '{"label":"改 C:\\work 目录"}',
        '{"quote":"missing label"}',
        '{"label":"没写完',
      ),
      ['改用 "auto" 模式', "改 C:\\work 目录"],
    );
    assert.deepEqual(
      labels(`{"label":"采用方案一","quote":"见 "一" ${"长引用片段".repeat(45)}"}`),
      ["采用方案一"],
    );
    assert.deepEqual(
      labels("[", '{"label":"提交 PR"},', "{", '"label": "补充单测",', '"quote": "单测"', "}", "]"),
      ["提交 PR", "补充单测"],
    );
  });
});

describe("choiceQuoteHighlight DOM matching and geometry", () => {
  it("matches quotes spanning strong, inline code, and links", () => {
    const matched = withDom(
      '<p>要不要改成 <strong>「有问题的才展开」</strong>，通过的用 <code>compact</code> 收起成 <a href="#x">一行</a>？</p>',
      (root) =>
        resolveChoiceQuoteRanges(
          root,
          "要不要改成 「有问题的才展开」，通过的用 compact 收起成 一行？",
        ).map(String),
    );
    assert.deepEqual(matched, [
      "要不要改成 「有问题的才展开」，通过的用 compact 收起成 一行？",
    ]);
  });

  it("strips accidental Markdown syntax and normalizes CJK/ASCII punctuation", () => {
    assert.equal(
      stripInlineMarkdownForQuote("用 **`compact`** 见 [说明](https://example.com)"),
      "用 compact 见 说明",
    );
    const matched = withDom(
      "<p>要不要改成「有问题的才展开，通过的收起成一行」？</p>",
      (root) =>
        resolveChoiceQuoteRanges(
          root,
          '要不要改成 **"有问题的才展开,通过的收起成一行"**?',
        ).map(String),
    );
    assert.deepEqual(matched, [
      "要不要改成「有问题的才展开，通过的收起成一行」？",
    ]);
  });

  it("never matches across separate blocks or inside code blocks and excluded chrome", () => {
    const crossBlock = withDom("<p>方案一</p><p>直接上线</p>", (root) =>
      resolveChoiceQuoteRanges(root, "方案一直接上线"),
    );
    assert.equal(crossBlock.length, 0);

    const excluded = withDom(
      '<pre><code>要不要改成紧凑模式</code></pre><div data-agent-annotation-exclude="true">要不要改成紧凑模式</div><p>要不要改成紧凑模式</p>',
      (root) => resolveChoiceQuoteRanges(root, "要不要改成紧凑模式").map(String),
    );
    assert.deepEqual(excluded, ["要不要改成紧凑模式"]);
  });

  it("reads the neighbouring sentences of a quote, across blocks when it fills its own", () => {
    const excerptOf = (html: string, quote: string) =>
      withDom(html, (root) =>
        readChoiceQuoteExcerpt(root, resolveChoiceQuoteRanges(root, quote)[0]!),
      );
    assert.deepEqual(
      excerptOf("<p>有两处不同。都在客户端。建议一起换掉。快捷键保留。</p>", "建议一起换掉"),
      { before: "都在客户端。", quote: "建议一起换掉。", after: "快捷键保留。" },
    );
    assert.deepEqual(
      excerptOf("<p>先看结论。有两处不同。</p><p>建议一起换掉。</p>", "建议一起换掉"),
      { before: "有两处不同。", quote: "建议一起换掉。", after: "" },
    );
  });

  it("merges same-line rects and hides rects clipped outside a collapsed viewport", () => {
    const lines = withDom(
      '<div class="chat-markdown-collapsible" data-collapsed="true"><div class="chat-markdown-collapsible__viewport"><p>第一行可见</p><p>第二行折叠</p></div></div>',
      (root) => {
        const viewport = root.querySelector<HTMLElement>(
          ".chat-markdown-collapsible__viewport",
        )!;
        root.getBoundingClientRect = () =>
          ({ left: 100, top: 200, right: 500, bottom: 400, width: 400, height: 200 }) as DOMRect;
        viewport.getBoundingClientRect = () =>
          ({ left: 100, top: 200, right: 500, bottom: 260, width: 400, height: 60 }) as DOMRect;

        const fakeRange = {
          startContainer: root.querySelector("p")!,
          getClientRects: () => [
            // Two fragments on the same visible line -> should merge
            { left: 110, top: 210, right: 200, bottom: 230, width: 90, height: 20 },
            { left: 200, top: 212, right: 310, bottom: 231, width: 110, height: 19 },
            // Below the collapsed viewport -> should be clipped out
            { left: 110, top: 280, right: 300, bottom: 300, width: 190, height: 20 },
          ],
        } as unknown as Range;

        return measureHighlightLines(root, [fakeRange], "seed");
      },
    );

    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.x, 7); // 110 - 100 - 3px pad
    assert.equal(lines[0]!.y, 10); // 210 - 200
    assert.equal(lines[0]!.width, 206); // (310 + 3) - (110 - 3)
    assert.equal(lines[0]!.height, 21);
  });

  it("classifies folded quotes (including bottom fade mask) and offscreen viewport quotes", () => {
    const folded = withDom(
      '<div class="chat-markdown-collapsible" data-collapsed="true"><div class="chat-markdown-collapsible__viewport"><p>折叠区正文</p></div></div>',
      (root) => {
        const viewport = root.querySelector<HTMLElement>(
          ".chat-markdown-collapsible__viewport",
        )!;
        root.getBoundingClientRect = () =>
          ({ left: 0, top: 0, right: 400, bottom: 200, width: 400, height: 200 }) as DOMRect;
        viewport.getBoundingClientRect = () =>
          ({ left: 0, top: 0, right: 400, bottom: 100, width: 400, height: 100 }) as DOMRect;

        // Sits inside the bottom 24px fade mask (y: 80..98 vs effective bottom 76)
        const fadeRange = {
          startContainer: root.querySelector("p")!,
          getClientRects: () => [
            { left: 10, top: 80, right: 200, bottom: 98, width: 190, height: 18 },
          ],
        } as unknown as Range;

        return measureChoiceHighlight(root, [fadeRange], "fade-seed");
      },
    );
    assert.equal(folded.placement, "folded");
    assert.equal(folded.lines.length, 0);

    const offscreen = withDom(
      '<div class="chat-viewport"><div id="msg"><p>上方正文</p><p>下方正文</p></div></div>',
      (root) => {
        const vp = root.querySelector<HTMLElement>(".chat-viewport")!;
        const msg = root.querySelector<HTMLElement>("#msg")!;
        vp.getBoundingClientRect = () =>
          ({ left: 20, top: 100, right: 520, bottom: 300, width: 500, height: 200 }) as DOMRect;
        msg.getBoundingClientRect = () =>
          ({ left: 20, top: -120, right: 520, bottom: 480, width: 500, height: 600 }) as DOMRect;

        const aboveRange = {
          startContainer: msg.querySelector("p")!,
          getClientRects: () => [
            { left: 30, top: 20, right: 220, bottom: 40, width: 190, height: 20 },
          ],
        } as unknown as Range;
        const belowRange = {
          startContainer: msg.querySelector("p")!,
          getClientRects: () => [
            { left: 30, top: 340, right: 220, bottom: 360, width: 190, height: 20 },
          ],
        } as unknown as Range;

        return {
          above: measureChoiceHighlight(msg, [aboveRange], "above").placement,
          below: measureChoiceHighlight(msg, [belowRange], "below").placement,
        };
      },
    );
    assert.deepEqual(offscreen, { above: "above", below: "below" });
  });

});
