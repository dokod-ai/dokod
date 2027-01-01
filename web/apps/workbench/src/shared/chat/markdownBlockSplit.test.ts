import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  splitSafeMarkdownBlocks,
  splitSafeMarkdownBlocksIncremental,
  type StreamingMarkdownBlockCache,
} from "./markdownBlockSplit.ts";
import { stabilizeStreamingMarkdownTail } from "./markdownStreaming.ts";
import { extractRenderableInlineChoices } from "./inlineChoices.ts";

function assertIncrementalMatchesFullAtEveryStep(
  fullMarkdown: string,
  step = 1,
): { maxPrefixBlocks: number } {
  let cache: StreamingMarkdownBlockCache | null = null;
  let maxPrefixBlocks = 0;

  for (let len = 1; len <= fullMarkdown.length; len += step) {
    const prefix = fullMarkdown.slice(0, len);
    const full = splitSafeMarkdownBlocks(prefix);
    const inc = splitSafeMarkdownBlocksIncremental(prefix, cache, {
      streaming: true,
    });
    assert.deepEqual(
      inc.blocks,
      full,
      `Mismatch at streaming length=${len} (${JSON.stringify(prefix.slice(-40))})`,
    );
    cache = inc.nextCache;
    if (cache && cache.prefixBlocks.length > maxPrefixBlocks) {
      maxPrefixBlocks = cache.prefixBlocks.length;
    }
  }

  // Final settled pass must also match identically and release cache.
  const settled = splitSafeMarkdownBlocksIncremental(fullMarkdown, null, {
    streaming: false,
  });
  assert.deepEqual(settled.blocks, splitSafeMarkdownBlocks(fullMarkdown));
  assert.equal(settled.nextCache, null);
  return { maxPrefixBlocks };
}

describe("markdownBlockSplit incremental streaming equivalence", () => {
  it("matches full splitSafeMarkdownBlocks at every single character across long mixed Markdown", () => {
    const doc = [
      "# Overview",
      "",
      "First paragraph with **bold** and `inline code`.",
      "",
      "```ts",
      "const items = [1, 2, 3];",
      "",
      "// Blank line inside fence must not split",
      "export const sum = items.reduce((a, b) => a + b, 0);",
      "```",
      "",
      "- Item one",
      "",
      "- Item two (continuation of list must stay merged)",
      "",
      "1. Ordered item after blank line",
      "",
      "> Quote paragraph 1",
      "",
      "> Quote paragraph 2 (adjacent quote stays merged)",
      "",
      "Heading line",
      "",
      "===",
      "",
      "Indented paragraph check",
      "",
      "  indented continuation stays merged",
      "",
      "Final standalone paragraph with trailing newline.",
      "",
    ].join("\n");

    const { maxPrefixBlocks } = assertIncrementalMatchesFullAtEveryStep(doc, 1);
    assert.ok(
      maxPrefixBlocks >= 4,
      `Expected incremental prefix cache to advance across completed blocks, got ${maxPrefixBlocks}`,
    );
  });

  it("handles list/setext/quote boundary hazards as lines complete character-by-character", () => {
    const hazardDoc = [
      "1. First item",
      "",
      "2. Second item starts as '2' before '.' arrives",
      "",
      "Normal paragraph",
      "",
      "---",
      "",
      "- Bullet a",
      "",
      "- Bullet b",
      "",
      "After bullets",
      "",
      "~~~md",
      "fenced ~ block",
      "",
      "still inside ~ fence",
      "~~~",
      "",
      "Tail paragraph",
    ].join("\n");

    assertIncrementalMatchesFullAtEveryStep(hazardDoc, 1);
  });

  it("collapses back to a single block identically when reference defs, footnotes, or raw HTML appear late", () => {
    const lateRefDef = [
      "Paragraph one mentions [link][id].",
      "",
      "Paragraph two is plain text.",
      "",
      "Paragraph three finishes before definition.",
      "",
      "[id]: https://example.com/docs",
    ].join("\n");
    assertIncrementalMatchesFullAtEveryStep(lateRefDef, 1);

    const lateFootnote = [
      "Paragraph one has `[^not-a-footnote]` inside inline code.",
      "",
      "Paragraph two is safe.",
      "",
      "Paragraph three adds a real footnote[^1].",
    ].join("\n");
    assertIncrementalMatchesFullAtEveryStep(lateFootnote, 1);

    const lateRawHtml = [
      "Paragraph one.",
      "",
      "```html",
      "<div>inside fence is safe</div>",
      "```",
      "",
      "Paragraph two.",
      "",
      "<div>raw html outside fence forces single block</div>",
    ].join("\n");
    assertIncrementalMatchesFullAtEveryStep(lateRawHtml, 1);
  });

  it("handles CRLF line endings and non-monotonic edits safely", () => {
    const crlfDoc = "Para 1\r\n\r\nPara 2\r\nLine 2\r\n\r\nPara 3\r\n";
    assertIncrementalMatchesFullAtEveryStep(crlfDoc, 1);

    // Non-monotonic edit / truncation invalidates cache cleanly.
    const step1 = splitSafeMarkdownBlocksIncremental(
      "Para 1\n\nPara 2\nLine 2\n\nPara 3",
      null,
      { streaming: true },
    );
    assert.ok(step1.nextCache !== null);

    const edited = "Edited Para 1\n\nPara 2\nLine 2\n\nPara 3";
    const step2 = splitSafeMarkdownBlocksIncremental(edited, step1.nextCache, {
      streaming: true,
    });
    assert.deepEqual(step2.blocks, splitSafeMarkdownBlocks(edited));
  });

  it("matches full split when whitespace-only blank lines pair with streaming stabilized code fence (P2-1)", () => {
    // Two standalone images separated by space-only blank lines (`" "`), so the
    // prefix contains zero literal `\n\n`. When streaming an unclosed ```js fence,
    // `stabilizeStreamingMarkdownTail` appends `\n``` `, creating a transient `\n\n`
    // on frame 1 that disappears on frame 2 once the first code line arrives.
    const rawDoc = [
      "![first](https://example.com/a.png)",
      " ",
      "![second](https://example.com/b.png)",
      " ",
      "```js",
      "const x = 1;",
      "console.log(x);",
      "```",
    ].join("\n");

    let cache: StreamingMarkdownBlockCache | null = null;
    for (let len = 1; len <= rawDoc.length; len += 1) {
      const stabilized = stabilizeStreamingMarkdownTail(rawDoc.slice(0, len), {
        streaming: true,
      }).content;
      const full = splitSafeMarkdownBlocks(stabilized);
      const inc = splitSafeMarkdownBlocksIncremental(stabilized, cache, {
        streaming: true,
      });
      assert.deepEqual(
        inc.blocks,
        full,
        `Stabilized mismatch at raw length=${len} (${JSON.stringify(stabilized.slice(-30))})`,
      );
      cache = inc.nextCache;
    }

    // Explicitly verify the exact two-frame transition (transient \n\n -> disappeared \n\n).
    const frame1 = stabilizeStreamingMarkdownTail(
      "![a](https://example.com/a.png)\n \n![b](https://example.com/b.png)\n \n```js\n",
      { streaming: true },
    ).content;
    assert.equal(frame1.includes("\n\n"), true);
    const inc1 = splitSafeMarkdownBlocksIncremental(frame1, null, {
      streaming: true,
    });
    assert.deepEqual(inc1.blocks, splitSafeMarkdownBlocks(frame1));
    assert.equal(inc1.blocks.length, 3);
    assert.ok(inc1.nextCache !== null);

    const frame2 = stabilizeStreamingMarkdownTail(
      "![a](https://example.com/a.png)\n \n![b](https://example.com/b.png)\n \n```js\nconst x = 1;",
      { streaming: true },
    ).content;
    assert.equal(frame2.includes("\n\n"), false);
    const inc2 = splitSafeMarkdownBlocksIncremental(frame2, inc1.nextCache, {
      streaming: true,
    });
    assert.deepEqual(inc2.blocks, splitSafeMarkdownBlocks(frame2));
    assert.equal(inc2.blocks.length, 1);
  });

  it("fast-paths extractRenderableInlineChoices when prose mentions choices alongside normal code fences", () => {
    const withCodeAndWord = [
      "Here are two choices for implementation:",
      "",
      "```ts",
      "const choices = ['a', 'b'];",
      "```",
      "",
      "Pick whichever fits best.",
    ].join("\n");
    assert.deepEqual(extractRenderableInlineChoices(withCodeAndWord, true), {
      body: withCodeAndWord,
      choices: [],
      choiceItems: [],
    });
    assert.deepEqual(extractRenderableInlineChoices(withCodeAndWord, false), {
      body: withCodeAndWord,
      choices: [],
      choiceItems: [],
    });

    // Real choices block still extracts cleanly when settled and hides while streaming.
    const withRealChoices = [
      "Proceed with rollout?",
      "",
      "```choices",
      "Continue",
      "Pause",
      "```",
    ].join("\n");
    assert.deepEqual(extractRenderableInlineChoices(withRealChoices, false), {
      body: "Proceed with rollout?",
      choices: ["Continue", "Pause"],
      choiceItems: [{ label: "Continue" }, { label: "Pause" }],
    });
    assert.deepEqual(
      extractRenderableInlineChoices("Proceed?\n\n```ch", true),
      { body: "Proceed?", choices: [], choiceItems: [] },
    );
  });
});
