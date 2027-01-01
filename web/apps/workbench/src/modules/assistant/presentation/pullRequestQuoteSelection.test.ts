import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import type { MessageQuotePayload } from "../../agent/contract";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as Record<string, unknown>).__PR_QUOTE_REACT__ = React;

const I18N_STUB_URL =
  "data:text/javascript,export function formatLocaleNumber(n){return String(n);} export function formatLocaleDateTime(v){return String(v);} export function getDokodLocale(){return 'en-US';} export function t(key){return key;}";
const ICONS_STUB_URL =
  "data:text/javascript,export function QuoteIcon(){return null;} export function InboxLinedIcon(){return null;}";
const BUTTON_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_QUOTE_REACT__;
export function Button({ children, ...rest }){ return React.createElement("button", rest, children); }`;
const QUICK_TOOLTIP_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_QUOTE_REACT__;
export function QuickTooltip({ children }){ return React.createElement(React.Fragment, null, children); }`;
const UTILS_STUB_URL =
  "data:text/javascript,export function isImeKeyboardEvent(){ return false; }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/icons/system-icons") {
      return { url: ICONS_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/button") {
      return { url: BUTTON_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/utils") {
      return { url: UTILS_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../QuickTooltip") {
      return { url: QUICK_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}.tsx`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && (url.endsWith(".tsx") || url.endsWith(".ts")) && !url.includes("/node_modules/")) {
      const raw = readFileSync(fileURLToPath(url), "utf8");
      const { code } = esbuild.transformSync(raw, {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { MESSAGE_QUOTE_MAX_TEXT } = await import("../../agent/domain/messageQuoteMentions.ts");
const { AgentTranscriptSelectionActionProvider } = await import("../../../shared/chat/quoteSelection.tsx");
const { openQuoteOrigin, parseGitHubPullRequestUrl } = await import("../../../shared/chat/MarkdownPullRequestContext.ts");
const { capturePullRequestQuote, createPullRequestQuoteSelectionAction } = await import("./pullRequestQuoteSelection.tsx");

const FILES = { tab: "files", headSha: "0123456789abcdef0123456789abcdef01234567" } as const;
const FOOTER = "web/apps/workbench/src/modules/assistant/presentation/InboxPullRequestFooter.tsx at 0123456789ab";

function withDom(html: string, run: (doc: Document, win: Window) => void) {
  const dom = new JSDOM(html, { url: "https://app.dokod.ai/" });
  const prevNode = globalThis.Node;
  const prevRange = globalThis.Range;
  globalThis.Node = dom.window.Node;
  globalThis.Range = dom.window.Range;
  try {
    run(dom.window.document, dom.window as unknown as Window);
  } finally {
    globalThis.Node = prevNode;
    globalThis.Range = prevRange;
    dom.window.close();
  }
}

const SAMPLE_FILES_DIFF_HTML = `
<div class="dokod-inbox-pr-panel" data-pr-quote-root="true" data-pr-quote-row="true">
  <section class="dokod-inbox-pr-files">
    <div class="dokod-inbox-pr-files-toolbar" data-agent-annotation-exclude="true">
      <span>3 files</span><span>+6 -14</span>
      <button type="button">Wrap lines</button>
      <button type="button">Collapse all</button>
    </div>
    <ul class="dokod-inbox-pr-file-tree">
      <li>
        <button type="button" class="dokod-inbox-pr-file-row" aria-expanded="true">
          <span class="dokod-inbox-pr-file-name">InboxPullRequestFooter.tsx</span>
          <span class="dokod-inbox-pr-file-status" aria-hidden="true">M</span>
          <span class="sr-only">Modified</span>
          <span>+6 -9</span>
        </button>
        <div class="dokod-inbox-pr-unified-diff" data-diff-file-path="web/apps/workbench/src/modules/assistant/presentation/InboxPullRequestFooter.tsx">
          <code class="dokod-code" data-pr-quote-row="true">
            <span class="dokod-inbox-pr-diff-meta" data-kind="hunk" data-agent-annotation-exclude="true">
              <span class="dokod-inbox-pr-diff-hunk-range">@@ -117,9 +117,8 @@</span>
              <span class="dokod-inbox-pr-diff-hunk-context">export function InboxPullRequestFooter({</span>
            </span>
            <span class="dokod-inbox-pr-diff-line" data-kind="context" data-diff-old-line="117" data-diff-new-line="117">
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--old" data-agent-annotation-exclude="true">117</span>
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--new" data-agent-annotation-exclude="true">117</span>
              <span class="dokod-inbox-pr-diff-marker" data-agent-annotation-exclude="true"></span>
              <span class="dokod-inbox-pr-diff-code" id="code-117">  const mergeDisabledReason = diagnostic.mergeBlockedByChecks</span>
            </span>
            <span class="dokod-inbox-pr-diff-line" data-kind="removed" data-diff-old-line="120">
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--old" data-agent-annotation-exclude="true">120</span>
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--new" data-agent-annotation-exclude="true"></span>
              <span class="dokod-inbox-pr-diff-marker" data-agent-annotation-exclude="true">-</span>
              <span class="dokod-inbox-pr-diff-code" id="code-120-rem"><span class="dokod-code__token">  const mergeCautionLabel = </span><mark class="dokod-inbox-pr-diff-inline" data-kind="removed"><span class="dokod-code__token" id="tok-auto-merge">diagnostic.autoMergeActive</span></mark></span>
            </span>
            <span class="dokod-inbox-pr-diff-line" data-kind="removed" data-diff-old-line="121">
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--old" data-agent-annotation-exclude="true">121</span>
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--new" data-agent-annotation-exclude="true"></span>
              <span class="dokod-inbox-pr-diff-marker" data-agent-annotation-exclude="true">-</span>
              <span class="dokod-inbox-pr-diff-code" id="code-121-rem">    ? t("autoMergeEnabled")</span>
            </span>
            <span class="dokod-inbox-pr-diff-line" data-kind="added" data-diff-new-line="120">
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--old" data-agent-annotation-exclude="true"></span>
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--new" data-agent-annotation-exclude="true">120</span>
              <span class="dokod-inbox-pr-diff-marker" data-agent-annotation-exclude="true">+</span>
              <span class="dokod-inbox-pr-diff-code" id="code-120-add">  const mergeCautionLabel =</span>
            </span>
            <span class="dokod-inbox-pr-diff-line" data-kind="context" data-diff-old-line="122" data-diff-new-line="121">
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--old" data-agent-annotation-exclude="true">122</span>
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--new" data-agent-annotation-exclude="true">121</span>
              <span class="dokod-inbox-pr-diff-marker" data-agent-annotation-exclude="true"></span>
              <span class="dokod-inbox-pr-diff-code" id="code-blank"></span>
            </span>
            <span class="dokod-inbox-pr-diff-meta" data-kind="hunk" data-agent-annotation-exclude="true">
              <span class="dokod-inbox-pr-diff-hunk-range">@@ -146,8 +145,9 @@</span>
              <span class="dokod-inbox-pr-diff-hunk-context">export function InboxPullRequestFooter({</span>
            </span>
            <span class="dokod-inbox-pr-diff-line" data-kind="added" data-diff-new-line="146">
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--old" data-agent-annotation-exclude="true"></span>
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--new" data-agent-annotation-exclude="true">146</span>
              <span class="dokod-inbox-pr-diff-marker" data-agent-annotation-exclude="true">+</span>
              <span class="dokod-inbox-pr-diff-code" id="code-146-add">  return footer;</span>
            </span>
          </code>
        </div>
      </li>
      <li>
        <button type="button" class="dokod-inbox-pr-file-row" aria-expanded="true" id="file-2-btn">
          <span class="dokod-inbox-pr-file-name">other.ts</span>
        </button>
        <div class="dokod-inbox-pr-unified-diff" data-diff-file-path="src/other.ts">
          <code class="dokod-code" data-pr-quote-row="true">
            <span class="dokod-inbox-pr-diff-line" data-kind="added" data-diff-new-line="10">
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--old" data-agent-annotation-exclude="true"></span>
              <span class="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--new" data-agent-annotation-exclude="true">10</span>
              <span class="dokod-inbox-pr-diff-marker" data-agent-annotation-exclude="true">+</span>
              <span class="dokod-inbox-pr-diff-code" id="other-10">export const ok = true;</span>
            </span>
          </code>
        </div>
      </li>
    </ul>
  </section>
</div>
`;

/** Captures from `start` to `end`, each a node and an offset. */
function capture(doc: Document, start: [Node, number], end: [Node, number], options: Parameters<typeof capturePullRequestQuote>[2] = FILES) {
  const range = doc.createRange();
  range.setStart(...start);
  range.setEnd(...end);
  return capturePullRequestQuote(doc.querySelector<HTMLElement>("[data-pr-quote-root]")!, range, options);
}

const codeStart = (doc: Document, id: string): [Node, number] => [doc.getElementById(id)!.firstChild!, 0];
const codeEnd = (doc: Document, id: string): [Node, number] => {
  const code = doc.getElementById(id)!;
  return [code, code.childNodes.length];
};

describe("Quoting code from the Files tab", () => {
  it("quotes words inside one line as they are, with file, commit and line", () => {
    withDom(SAMPLE_FILES_DIFF_HTML, (doc) => {
      assert.deepEqual(capture(doc, codeStart(doc, "tok-auto-merge"), codeEnd(doc, "tok-auto-merge")), {
        text: "diagnostic.autoMergeActive",
        excerpt: "diagnostic.autoMergeActive",
        location: `${FOOTER}, old L120`,
      });
    });
  });

  it("tells removed, added and unchanged lines apart and marks the gap between hunks", () => {
    withDom(SAMPLE_FILES_DIFF_HTML, (doc) => {
      // The drag starts on the line-number gutter and crosses a hunk header.
      const gutter = doc.getElementById("code-120-rem")!.parentElement!.firstElementChild!;
      const captured = capture(doc, [gutter, 0], codeEnd(doc, "code-146-add"));
      assert.equal(captured?.text, [
        "-const mergeCautionLabel = diagnostic.autoMergeActive",
        '-  ? t("autoMergeEnabled")',
        "+const mergeCautionLabel =",
        " ",
        "...",
        "+return footer;",
      ].join("\n"));
      assert.equal(captured?.location, `${FOOTER}, old L120-L122, new L120-L121, new L146`);
      assert.equal(captured?.excerpt.startsWith("const mergeCautionLabel"), true);

      const added = capture(doc, codeStart(doc, "code-120-add"), codeEnd(doc, "code-146-add"));
      assert.equal(added?.location, `${FOOTER}, L120-L121, L146`);
    });
  });

  it("shows no gap at a missing-newline note", () => {
    const line = (kind: string, attrs: string, id: string, text: string) =>
      `<span class="dokod-inbox-pr-diff-line" data-kind="${kind}" ${attrs}><span class="dokod-inbox-pr-diff-code" id="${id}">${text}</span></span>`;
    withDom(
      `<div data-pr-quote-root="true"><div class="dokod-inbox-pr-unified-diff" data-diff-file-path="a.txt">${
        line("removed", 'data-diff-old-line="3"', "before", "old end")
      }<span class="dokod-inbox-pr-diff-meta" data-kind="note">\\ No newline at end of file</span>${
        line("added", 'data-diff-new-line="3"', "after", "new end")
      }</div></div>`,
      (doc) => {
        const captured = capture(doc, codeStart(doc, "before"), codeEnd(doc, "after"));
        assert.equal(captured?.text, "-old end\n+new end");
        assert.equal(captured?.location, "a.txt at 0123456789ab, old L3, new L3");
      },
    );
  });

  it("leaves out the following line when the selection only touches its start", () => {
    withDom(SAMPLE_FILES_DIFF_HTML, (doc) => {
      const next = doc.getElementById("code-120-rem")!.parentElement!;
      const captured = capture(doc, codeStart(doc, "code-117"), [next, 0]);
      assert.equal(captured?.text, "const mergeDisabledReason = diagnostic.mergeBlockedByChecks");
      assert.equal(captured?.location, `${FOOTER}, L117`);
    });
  });

  it("quotes code only: no toolbar, file header, gutter or hunk header", () => {
    withDom(SAMPLE_FILES_DIFF_HTML, (doc) => {
      const toolbar = doc.querySelector(".dokod-inbox-pr-files-toolbar")!;
      assert.equal(
        capture(doc, [toolbar, 0], codeEnd(doc, "code-117"))?.text,
        "const mergeDisabledReason = diagnostic.mergeBlockedByChecks",
      );
      const row = doc.getElementById("code-120-rem")!.parentElement!;
      assert.equal(capture(doc, [row.children[0]!, 0], [row.children[2]!, 1]), null);
      for (const selector of ['.dokod-inbox-pr-diff-meta[data-kind="hunk"]', ".dokod-inbox-pr-file-row", ".dokod-inbox-pr-files-toolbar"]) {
        const element = doc.querySelector(selector)!;
        assert.equal(capture(doc, [element, 0], [element, element.childNodes.length]), null, selector);
      }
    });
  });

  it("quotes one file at a time", () => {
    withDom(SAMPLE_FILES_DIFF_HTML, (doc) => {
      const start = codeStart(doc, "code-146-add");
      assert.equal(capture(doc, start, [doc.getElementById("file-2-btn")!, 0])?.text, "return footer;");
      assert.equal(capture(doc, start, [doc.getElementById("other-10")!.firstChild!, 6]), null);
    });
  });
});

describe("Quoting text from the Summary tab", () => {
  it("keeps paragraphs apart and skips buttons", () => {
    withDom(
      `<div data-pr-quote-root="true">
        <div><p id="conflict">Merge conflict between feature and main.</p><button type="button">View files</button></div>
        <div class="chat-markdown"><p>Hide redundant status text.</p><p id="last">Keep the warning visible.</p></div>
      </div>`,
      (doc) => {
        const text = "Merge conflict between feature and main.\nHide redundant status text.\nKeep the warning visible.";
        assert.deepEqual(
          capture(doc, codeStart(doc, "conflict"), codeEnd(doc, "last"), { ...FILES, tab: "summary" }),
          { text, excerpt: text, location: "Summary" },
        );
      },
    );
  });

  it("offers a disabled command for a selection over the length limit", () => {
    withDom(`<div data-pr-quote-root="true"><p id="big">${"x".repeat(MESSAGE_QUOTE_MAX_TEXT + 1)}</p></div>`, (doc) => {
      const range = doc.createRange();
      range.selectNodeContents(doc.getElementById("big")!);
      const command = createPullRequestQuoteSelectionAction({
        pullRequest: { repository: "dokod-ai/dokod", number: 3941, headSha: "", tab: "summary" },
        target: { canInsert: () => true, insert: () => true },
      }).capture({ row: doc.querySelector<HTMLElement>("[data-pr-quote-root]")!, range });
      assert.equal(command?.disabled, true);
      assert.equal(command?.execute, undefined);
      assert.equal(command?.label, "agent.conversation.quoteSelection.tooLongLabel");
    });
  });
});

describe("Opening the place a quote comes from", () => {
  it("reads the pull request and tab from a GitHub address", () => {
    const base = "https://github.com/dokod-ai/dokod/pull/3941";
    const pullRequest = { repository: "dokod-ai/dokod", number: 3941, fragment: "" };
    assert.deepEqual(parseGitHubPullRequestUrl(base), { ...pullRequest, tab: "summary" });
    assert.deepEqual(parseGitHubPullRequestUrl(`${base}/files`), { ...pullRequest, tab: "files" });
    assert.deepEqual(parseGitHubPullRequestUrl(`${base}/checks?x=1#diff-1`), { ...pullRequest, tab: "checks", fragment: "diff-1" });
    for (const other of [`${base}/commits`, "https://github.com/dokod-ai/dokod/issues/1", "https://example.com/a/b/pull/1"]) {
      assert.equal(parseGitHubPullRequestUrl(other), null, other);
    }
  });

  it("opens a pull request in its panel, and any other page or a refused one in a new tab", () => {
    const previous = globalThis.window;
    const tabs: string[] = [];
    const panels: unknown[][] = [];
    globalThis.window = { open: (url: string) => { tabs.push(url); return null; } } as unknown as typeof globalThis.window;
    try {
      const bridge = (opens: boolean) => ({
        openPullRequest: (repository: string, number: number, tab?: string) => { panels.push([repository, number, tab]); return opens; },
      }) as unknown as NonNullable<Parameters<typeof openQuoteOrigin>[1]>;
      const files = "https://github.com/dokod-ai/dokod/pull/3941/files";
      openQuoteOrigin(files, bridge(true));
      assert.deepEqual(panels, [["dokod-ai/dokod", 3941, "files"]]);
      assert.deepEqual(tabs, []);
      openQuoteOrigin(files, bridge(false));
      openQuoteOrigin(files, undefined);
      openQuoteOrigin("https://example.com/doc", bridge(true));
      assert.deepEqual(tabs, [files, files, "https://example.com/doc"]);
    } finally {
      globalThis.window = previous;
    }
  });
});

/** Mounts one selectable diff line in a drawer and drives selection gestures on it. */
function withPanel(run: (panel: {
  readonly doc: Document;
  readonly inserted: Array<{ payload: MessageQuotePayload; label?: string }>;
  accept: boolean;
  toolbar(): HTMLElement | null;
  /** Dispatches pointer events, optionally selecting the line in between. */
  gesture(pointerType: string, events: ReadonlyArray<string | (() => void)>): void;
  select(): void;
  switchTab(): void;
}) => void) {
  const dom = new JSDOM("<!doctype html><html><body><div id='host'></div></body></html>", { url: "https://app.dokod.ai/" });
  const win = dom.window;
  const doc = win.document;
  const names = ["window", "document", "Node", "Element", "HTMLElement", "Range", "KeyboardEvent", "Event", "requestAnimationFrame", "cancelAnimationFrame"] as const;
  const globals = globalThis as unknown as Record<string, unknown>;
  const previous = Object.fromEntries(names.map((name) => [name, globals[name]]));
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 1;
  Object.assign(win, {
    requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(nextFrame, callback); return nextFrame++; },
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
    innerWidth: 1200,
    innerHeight: 900,
  });
  const source = win as unknown as Record<string, unknown>;
  for (const name of names) globals[name] = name === "window" ? win : source[name];
  const flushFrames = () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  };

  const inserted: Array<{ payload: MessageQuotePayload; label?: string }> = [];
  const h = React.createElement;
  const root = createRoot(doc.getElementById("host")!);
  const render = (tab: "files" | "summary") => act(() => {
    root.render(h("div", { "data-slot": "drawer-content" }, h("div", { "data-quote-selection-bounds": "true", id: "bounds" },
      h(AgentTranscriptSelectionActionProvider, {
        action: createPullRequestQuoteSelectionAction({
          pullRequest: { repository: "dokod-ai/dokod", number: 3941, headSha: FILES.headSha, tab },
          target: {
            canInsert: () => panel.accept,
            insert(payload, options) { inserted.push({ payload, label: options?.label }); return true; },
          },
        }),
        rowSelector: "[data-pr-quote-row]",
        boundsSelector: "[data-quote-selection-bounds]",
        children: h("div", { "data-pr-quote-root": "true", "data-pr-quote-row": "true" },
          h("div", { className: "dokod-inbox-pr-unified-diff", "data-diff-file-path": "src/Footer.tsx" },
            h("code", { "data-pr-quote-row": "true", id: "code" },
              h("span", { className: "dokod-inbox-pr-diff-line", "data-kind": "removed", "data-diff-old-line": "120" },
                h("span", { className: "dokod-inbox-pr-diff-code", id: "line" }, "diagnostic.autoMergeActive"))))),
      }))));
  });
  const rect = (left: number, top: number, width: number, height: number) => () =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;

  const panel: Parameters<typeof run>[0] = {
    doc,
    inserted,
    accept: true,
    toolbar: () => doc.querySelector<HTMLElement>('[role="toolbar"]'),
    gesture(pointerType, events) {
      act(() => {
        for (const event of events) {
          if (typeof event !== "string") { event(); continue; }
          win.dispatchEvent(Object.assign(new win.Event(event, { bubbles: true }), {
            isPrimary: true, pointerType, button: 0, ctrlKey: false, clientX: 820, clientY: 250,
          }));
        }
        flushFrames();
      });
    },
    select() {
      const range = doc.createRange();
      range.selectNodeContents(doc.getElementById("line")!.firstChild!);
      range.getBoundingClientRect = rect(720, 240, 200, 20);
      range.getClientRects = () => [range.getBoundingClientRect()] as unknown as DOMRectList;
      const selection = win.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      doc.dispatchEvent(new win.Event("selectionchange"));
    },
    switchTab: () => render("summary"),
  };
  try {
    render("files");
    doc.getElementById("bounds")!.getBoundingClientRect = rect(600, 80, 580, 740);
    doc.getElementById("code")!.getBoundingClientRect = rect(620, 200, 540, 120);
    run(panel);
  } finally {
    act(() => root.unmount());
    for (const name of names) globals[name] = previous[name];
    win.close();
  }
}

describe("The Quote button in the pull request panel", () => {
  it("appears once a mouse drag ends and inserts a quote naming its pull request", () => {
    withPanel((panel) => {
      panel.gesture("mouse", ["pointerdown", panel.select]);
      assert.equal(panel.toolbar(), null, "hidden while dragging");
      panel.gesture("mouse", ["pointerup"]);
      const button = panel.toolbar()?.querySelector("button");
      assert.ok(button);
      act(() => button.click());
      assert.deepEqual(panel.inserted, [{
        payload: {
          text: "diagnostic.autoMergeActive",
          scope: "excerpt",
          origin: {
            title: "dokod-ai/dokod#3941",
            location: "src/Footer.tsx at 0123456789ab, old L120",
            url: "https://github.com/dokod-ai/dokod/pull/3941/files",
          },
        },
        label: "“diagnostic.autoMergeActive”",
      }]);
      assert.equal(panel.toolbar(), null);
      // Selecting again immediately supports consecutive quotes while the panel stays open.
      panel.gesture("mouse", ["pointerdown", panel.select, "pointerup"]);
      const secondButton = panel.toolbar()?.querySelector("button");
      assert.ok(secondButton);
      act(() => secondButton.click());
      assert.equal(panel.inserted.length, 2);
      assert.equal(panel.toolbar(), null);
    });
  });

  for (const end of ["pointercancel", "contextmenu"]) {
    it(`appears after a long press that ends in ${end}`, () => {
      withPanel((panel) => {
        panel.gesture("touch", ["pointerdown", panel.select, end]);
        assert.ok(panel.toolbar());
      });
    });
  }

  it("stays hidden after a cancelled mouse drag and returns with the next one", () => {
    withPanel((panel) => {
      panel.gesture("mouse", ["pointerdown", panel.select, "pointercancel", panel.select]);
      assert.equal(panel.toolbar(), null);
      panel.gesture("mouse", ["pointerdown", panel.select, "pointerup"]);
      assert.ok(panel.toolbar());
    });
  });

  it("stays hidden while the composer takes no quote", () => {
    withPanel((panel) => {
      panel.accept = false;
      panel.gesture("mouse", ["pointerdown", panel.select, "pointerup"]);
      assert.equal(panel.toolbar(), null);
    });
  });

  it("closes on Escape without closing the drawer, and when the tab changes", () => {
    withPanel((panel) => {
      const drag = () => panel.gesture("mouse", ["pointerdown", panel.select, "pointerup"]);
      drag();
      const escape = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
      act(() => { panel.doc.dispatchEvent(escape); });
      assert.equal(escape.defaultPrevented, true);
      assert.equal(panel.toolbar(), null);
      drag();
      assert.ok(panel.toolbar());
      panel.switchTab();
      assert.equal(panel.toolbar(), null);
    });
  });
});
