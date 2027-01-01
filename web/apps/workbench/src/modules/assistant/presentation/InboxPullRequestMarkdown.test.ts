import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

function bundleHarness(contents: string, outfile: string) {
  return build({
    stdin: {
      resolveDir: import.meta.dirname,
      loader: "tsx",
      contents,
    },
    outfile,
    write: false,
    bundle: true,
    format: "iife",
    jsx: "automatic",
    minify: false,
    define: {
      "import.meta.env.BASE_URL": '"/"',
      "process.env.NODE_ENV": '"production"',
      "import.meta.env.DEV": "false",
      "import.meta.env.PROD": "true",
    },
    loader: { ".svg": "dataurl", ".woff2": "dataurl" },
    logLevel: "error",
  });
}

function attachDomPolyfills(dom: JSDOM) {
  Object.defineProperty(dom.window.HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => null,
  });
  Object.assign(dom.window, {
    TextDecoder,
    TextEncoder,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
  });
}

test("PullRequestMarkdown reuses chat table, code block, inline code, and CJK/autolink plugins while keeping external content safe", async (t) => {
  const markdown = [
    "**结论。**后文 参考 https://example.com/pr/1（详见说明）",
    "",
    "| Column | Status |",
    "| --- | --- |",
    "| Table | OK |",
    "",
    "Inline `src/index.ts` and `中文短语`.",
    "",
    "```ts",
    "export const answer = 42;",
    "```",
    "",
    "```",
    "plain block",
    "```",
    "",
    "```choices",
    '{"label":"Do not render as choice"}',
    "```",
    "",
    "Links: [Safe](https://github.com/dokod-ai/dokod/pull/123) [Http](http://insecure.test) [Dokod](dokod://workspaces/1) [Mention](mention://skill/demo) [File](file:///etc/passwd) [JS](javascript:alert(1))",
    "",
    "Skills stay text: /dokod-pr $dokod-pr",
    "",
    "![Alt text](https://tracker.test/pixel.png)",
    "",
    "<script>window.__xss = true</script><div data-raw-html=\"true\">raw</div>",
  ].join("\n");

  const { outputFiles } = await bundleHarness(
    `
    import { createRoot } from "react-dom/client";
    import { flushSync } from "react-dom";
    import { PullRequestMarkdown } from "./InboxPullRequestDetail";
    const root = createRoot(document.querySelector("main"));
    flushSync(() => root.render(<div className="chat-markdown dokod-inbox-pr-markdown"><PullRequestMarkdown body={${JSON.stringify(markdown)}} /></div>));
    `,
    "pr-markdown.js",
  );

  const dom = new JSDOM("<main></main>", { runScripts: "outside-only", url: "https://app.dokod.ai/" });
  t.after(() => dom.window.close());
  attachDomPolyfills(dom);
  dom.window.eval(outputFiles.find((file) => file.path.endsWith("/pr-markdown.js"))!.text);
  const doc = dom.window.document;

  // Table uses MarkdownTable wrapper with excluded copy toolbar.
  const tableWrap = doc.querySelector(".chat-table > .chat-table-frame > .chat-table-scroll > table");
  assert.ok(tableWrap, "table renders inside chat-table frame and scroll wrapper");
  const tableToolbar = doc.querySelector(".chat-table-toolbar");
  assert.equal(tableToolbar?.getAttribute("data-agent-annotation-exclude"), "true");
  assert.ok(doc.querySelector('[data-testid="markdown-table-copy"]'));

  // Code blocks use CodeBlock with excluded figcaption (including unlabeled fences).
  const codeFigures = Array.from(doc.querySelectorAll("figure.chat-code"));
  assert.equal(codeFigures.length, 3, "ts, plain, and choices fences all render as CodeBlock");
  for (const figure of codeFigures) {
    const caption = figure.querySelector("figcaption");
    assert.ok(caption, "code block has figcaption");
    assert.equal(caption.getAttribute("data-agent-annotation-exclude"), "true");
  }
  assert.equal(doc.querySelector(".chat-inline-choices__option"), null, "choices fence is not extracted");

  // Inline code uses MarkdownInlineCode classification.
  const inlineCodes = Array.from(doc.querySelectorAll("p > code"));
  assert.deepEqual(
    inlineCodes.map((el) => [el.textContent, el.getAttribute("data-code-kind")]),
    [
      ["src/index.ts", "literal"],
      ["中文短语", "phrase"],
    ],
  );

  // CJK strong and autolink boundary plugins apply.
  assert.equal(doc.querySelector("strong")?.textContent, "结论。");
  const links = Array.from(doc.querySelectorAll("a"));
  assert.deepEqual(
    links.map((a) => ({
      href: a.getAttribute("href"),
      text: a.textContent,
      target: a.getAttribute("target"),
      rel: a.getAttribute("rel"),
    })),
    [
      {
        href: "https://example.com/pr/1",
        text: "https://example.com/pr/1",
        target: "_blank",
        rel: "noreferrer",
      },
      {
        href: "https://github.com/dokod-ai/dokod/pull/123",
        text: "Safe",
        target: "_blank",
        rel: "noreferrer",
      },
    ],
  );
  assert.equal(doc.querySelector("[data-gh-pr-card]"), null, "GitHub PR link stays a plain link");
  assert.equal(doc.querySelector("[data-agent-skill-mention]"), null, "skill tokens stay plain text");
  assert.equal(doc.querySelector("img"), null, "external images are not rendered");
  assert.ok(doc.body.textContent?.includes("Alt text"), "image alt text is preserved");
  assert.equal(doc.querySelector("[data-raw-html]"), null, "raw HTML is skipped");
  assert.equal((dom.window as unknown as { __xss?: boolean }).__xss, undefined);
});

