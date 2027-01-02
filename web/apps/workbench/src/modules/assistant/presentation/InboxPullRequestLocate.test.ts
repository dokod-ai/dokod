import { registerWorkbenchError } from "../../../../scripts/resolveWorkbenchError.mjs";
import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import type { InboxPullRequestDetail as PullRequestDetail } from "@dokod/sdk";
import type { CodeLine } from "@dokod/ui-system/components/highlighted-code";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as Record<string, unknown>).__PR_LOCATE_REACT__ = React;

type HighlightResolver = (
  source: string,
  language: string,
  options?: { signal?: AbortSignal },
) => Promise<readonly CodeLine[] | null>;

const testState = {
  files: [
    {
      path: "src/demo.ts",
      status: "modified",
      additions: 2,
      deletions: 0,
      patch: [
        "@@ -1,2 +1,4 @@",
        " const header = 1;",
        "+const uniqueName = computeValue();",
        "+const secondLine = formatValue(uniqueName);",
        " export { header };",
      ].join("\n"),
    },
  ],
  highlightImpl: (async () => null) as HighlightResolver,
};
(globalThis as Record<string, unknown>).__PR_LOCATE_STATE__ = testState;

const EMPTY_MODULE_URL = "data:text/javascript,export {};";
const I18N_STUB_URL = `data:text/javascript,
export function t(k){ return k; }
export function formatLocaleNumber(n){ return String(n); }
export function formatLocaleDateTime(v){ return String(v); }
export function useDokodI18n(){ return { t: (k) => k, locale: "en" }; }`;
const DI_STUB_URL = `data:text/javascript,
export function useService(){
  return {
    store: {
      files: {
        "pr-1:abc1234": {
          status: "ready",
          files: globalThis.__PR_LOCATE_STATE__.files,
          nextPage: null,
        },
      },
    },
    loadPullRequestFiles: () => Promise.resolve(),
  };
}`;
const TOOLTIP_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_LOCATE_REACT__;
export function OverflowTooltip({ children }){ return React.createElement(React.Fragment, null, children); }`;
const BUTTON_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_LOCATE_REACT__;
export function Button({ children, ...rest }){ return React.createElement("button", rest, children); }`;
const BARE_ICON_BUTTON_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_LOCATE_REACT__;
export function BareIconButton({ children, ...rest }){ return React.createElement("button", rest, children); }`;
const QUICK_TOOLTIP_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_LOCATE_REACT__;
export function QuickTooltip({ children }){ return React.createElement(React.Fragment, null, children); }`;
const VALTIO_STUB_URL = `data:text/javascript,export function useSnapshot(store){ return store; }`;
const ROLLING_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_LOCATE_REACT__;
export function RollingText({ text }){ return React.createElement("span", null, text); }
export function RollingNumber({ value }){ return React.createElement("span", null, String(value)); }`;
const HIGHLIGHTED_STUB_URL = `data:text/javascript,
export function codeLanguage(ext){ return ext === "ts" ? "ts" : null; }
export function highlightCode(source, language, options){
  return globalThis.__PR_LOCATE_STATE__.highlightImpl(source, language, options);
}`;
const MOTION_STUB_URL = `data:text/javascript,export function prefersReducedMotion(){ return true; }`;
const UTILS_STUB_URL = `data:text/javascript,export function isImeKeyboardEvent(){ return false; }`;
const ICONS_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_LOCATE_REACT__;
const Icon = () => React.createElement("svg");
export const CheckIcon = Icon;
export const ChevronDownIcon = Icon;
export const ChevronsDownUpIcon = Icon;
export const ChevronsUpDownIcon = Icon;
export const CloseIcon = Icon;
export const EyeIcon = Icon;
export const FileCodeIcon = Icon;
export const FileIcon = Icon;
export const FolderIcon = Icon;
export const GitCommitHorizontalIcon = Icon;
export const GitMergeIcon = Icon;
export const GitPullRequestClosedIcon = Icon;
export const InboxLinedIcon = Icon;
export const OpenLinkLinedIcon = Icon;
export const QuoteIcon = Icon;
export const SendToChatLinedIcon = Icon;
export const TodoLinedIcon = Icon;
export const WarningLinedIcon = Icon;
export const WrapTextIcon = Icon;`;
const CONTRACT_STUB_URL = `data:text/javascript,export const IAssistantInbox = "IAssistantInbox"; export const IPullRequestViewerService = "IPullRequestViewerService";`;
const ORIGIN_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_LOCATE_REACT__;
export function PullRequestDiffStat(){ return React.createElement("span"); }
export function InboxPersonAvatar(){ return React.createElement("span"); }
export function githubAvatarUrl(){ return ""; }
export function pullRequestCheckIcon(){ return null; }
export function safeHttpsUrl(v){ return v; }`;
const MARKDOWN_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_LOCATE_REACT__;
export default function Markdown({ children }){ return React.createElement("div", { className: "mock-md" }, children); }`;
const MARKDOWN_CODE_STUB_URL = `data:text/javascript,
const React = globalThis.__PR_LOCATE_REACT__;
export function CodeBlock({ children }){ return React.createElement("pre", null, children); }
export function MarkdownInlineCode({ children }){ return React.createElement("code", null, children); }
export function MarkdownTable({ children }){ return React.createElement("table", null, children); }`;
const SLIDING_STUB_URL = `data:text/javascript,export function useSlidingIndicator(){ return { containerRef: { current: null }, indicatorStyle: {} }; }`;
const ACTION_PREVIEW_STUB_URL = `data:text/javascript,export function useActionPreview(){ return {}; }`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/ui-system/components/tooltip") return { url: TOOLTIP_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/ui-system/components/button") return { url: BUTTON_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/ui-system/components/bare-icon-button") return { url: BARE_ICON_BUTTON_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/ui-system/components/rolling-number") return { url: ROLLING_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/ui-system/components/highlighted-code") return { url: HIGHLIGHTED_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/ui-system/icons/system-icons") return { url: ICONS_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/ui-system/motion") return { url: MOTION_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/ui-system/utils") return { url: UTILS_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/infra/di") return { url: DI_STUB_URL, shortCircuit: true };
    if (specifier === "valtio") return { url: VALTIO_STUB_URL, shortCircuit: true };
    if (specifier === "@dokod/sdk") return { url: EMPTY_MODULE_URL, shortCircuit: true };
    if (specifier === "react-markdown") return { url: MARKDOWN_STUB_URL, shortCircuit: true };
    if (specifier === "remark-gfm") return { url: "data:text/javascript,export default function remarkGfm(){}", shortCircuit: true };
    if (specifier === "../../../i18n") return { url: I18N_STUB_URL, shortCircuit: true };
    if (specifier === "../../../shared/QuickTooltip" || specifier === "../QuickTooltip") {
      return { url: QUICK_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../../shared/useDelayedLoading") {
      return { url: "data:text/javascript,export function useDelayedLoading(v){ return v; }", shortCircuit: true };
    }
    if (specifier === "../../../shared/useSlidingIndicator") return { url: SLIDING_STUB_URL, shortCircuit: true };
    if (specifier === "../../../shared/actionPreview" || specifier === "../actionPreview") {
      return { url: ACTION_PREVIEW_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../../shared/chat/markdown/ChatMarkdownCodeAndDiagrams") {
      return { url: MARKDOWN_CODE_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../../shared/chat/markdownPlugins") {
      return { url: "data:text/javascript,export function remarkCjkStrong(){} export function remarkLiteralAutolinkBoundary(){}", shortCircuit: true };
    }
    if (specifier === "../../agent/contract") return { url: "data:text/javascript,export const IAgentWorkbench = 'IAgentWorkbench';", shortCircuit: true };
    if (specifier === "../contract") return { url: CONTRACT_STUB_URL, shortCircuit: true };
    if (specifier === "./inboxOrigin") return { url: ORIGIN_STUB_URL, shortCircuit: true };
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
      const base = new URL(specifier, context.parentURL);
      for (const suffix of [".ts", ".tsx", "/index.tsx", "/index.ts"]) {
        const candidate = new URL(`${base.href}${suffix}`);
        if (existsSync(fileURLToPath(candidate))) {
          return { url: candidate.href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (
      url.startsWith("file://") &&
      (url.endsWith(".tsx") || url.endsWith(".ts")) &&
      !url.includes("/node_modules/")
    ) {
      const { code } = esbuild.transformSync(readFileSync(new URL(url), "utf8"), {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        format: "esm",
        jsx: "automatic",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
registerWorkbenchError();

const { InboxPullRequestFiles } = await import("./InboxPullRequestFiles.tsx");
const { InboxPullRequestDetail } = await import("./InboxPullRequestDetail.tsx");
const { summarizePullRequestState } = await import("../domain/inbox.ts");

function makeDomEnv() {
  const dom = new JSDOM("<main></main>", { url: "https://app.dokod.ai/" });
  const highlights = new Map<string, { ranges: Range[] }>();
  const rafQueue: FrameRequestCallback[] = [];
  const scrolled: Element[] = [];

  class FakeHighlight {
    readonly ranges: Range[];
    priority = 0;
    constructor(...ranges: Range[]) {
      this.ranges = ranges;
    }
  }

  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    Range: globalThis.Range,
    MutationObserver: globalThis.MutationObserver,
    CSS: globalThis.CSS,
    Highlight: globalThis.Highlight,
  };

  Object.defineProperty(dom.window, "requestAnimationFrame", {
    value: (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    configurable: true,
  });
  Object.defineProperty(dom.window, "cancelAnimationFrame", {
    value: () => {},
    configurable: true,
  });
  dom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
    scrolled.push(this);
  };

  Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true });
  Object.defineProperty(globalThis, "Node", { value: dom.window.Node, configurable: true });
  Object.defineProperty(globalThis, "Element", { value: dom.window.Element, configurable: true });
  Object.defineProperty(globalThis, "HTMLElement", { value: dom.window.HTMLElement, configurable: true });
  Object.defineProperty(globalThis, "Range", { value: dom.window.Range, configurable: true });
  Object.defineProperty(globalThis, "MutationObserver", { value: dom.window.MutationObserver, configurable: true });
  Object.defineProperty(globalThis, "CSS", {
    value: { highlights, escape: (v: string) => v.replace(/["\\]/g, "\\$&") },
    configurable: true,
  });
  Object.defineProperty(globalThis, "Highlight", { value: FakeHighlight, configurable: true });

  const flushRaf = async () => {
    const callbacks = rafQueue.splice(0, rafQueue.length);
    await act(async () => {
      for (const cb of callbacks) cb(0);
    });
  };

  const cleanup = () => {
    Object.defineProperty(globalThis, "window", { value: prev.window, configurable: true });
    Object.defineProperty(globalThis, "document", { value: prev.document, configurable: true });
    Object.defineProperty(globalThis, "Node", { value: prev.Node, configurable: true });
    Object.defineProperty(globalThis, "Element", { value: prev.Element, configurable: true });
    Object.defineProperty(globalThis, "HTMLElement", { value: prev.HTMLElement, configurable: true });
    Object.defineProperty(globalThis, "Range", { value: prev.Range, configurable: true });
    Object.defineProperty(globalThis, "MutationObserver", { value: prev.MutationObserver, configurable: true });
    Object.defineProperty(globalThis, "CSS", { value: prev.CSS, configurable: true });
    Object.defineProperty(globalThis, "Highlight", { value: prev.Highlight, configurable: true });
    dom.window.close();
  };

  return { dom, container: dom.window.document.querySelector("main")!, highlights, scrolled, flushRaf, cleanup };
}

function buildTokenLines(source: string): CodeLine[] {
  return source.split("\n").map((line) =>
    line
      ? line.split(/(\s+)/).filter(Boolean).map((part) => ({ content: part, light: "#111", dark: "#eee" }))
      : [],
  );
}

describe("InboxPullRequestFiles async syntax highlighting locate preservation", () => {
  it("re-applies single-line highlight after delayed syntax highlighting without scrolling twice", async () => {
    const env = makeDomEnv();
    let resolveTokens: ((lines: readonly CodeLine[] | null) => void) | null = null;
    testState.highlightImpl = (source) =>
      new Promise((resolve) => {
        resolveTokens = () => resolve(buildTokenLines(source));
      });

    const root = createRoot(env.container);
    try {
      await act(async () => {
        root.render(
          React.createElement(InboxPullRequestFiles, {
            requestKey: "pr-1",
            headSha: "abc1234",
            locate: { text: "uniqueName", location: "src/demo.ts at abc1234, L2" },
            locateRevision: 1,
          }),
        );
      });
      await env.flushRaf();

      const before = env.highlights.get("search-match-active");
      assert.ok(before && before.ranges.length === 1);
      assert.equal(before.ranges[0]!.collapsed, false);
      assert.equal(before.ranges[0]!.toString(), "uniqueName");
      assert.equal(env.scrolled.length, 1);

      await act(async () => {
        resolveTokens?.(null);
        await Promise.resolve();
        await Promise.resolve();
      });

      const after = env.highlights.get("search-match-active");
      assert.ok(after && after.ranges.length === 1, "highlight should survive token span replacement");
      assert.equal(after.ranges[0]!.collapsed, false);
      assert.equal(after.ranges[0]!.toString(), "uniqueName");
      assert.equal(env.scrolled.length, 1, "should not scroll a second time after syntax highlight");
    } finally {
      await act(async () => root.unmount());
      assert.equal(env.highlights.size, 0, "unmount must clear CSS highlights");
      env.cleanup();
    }
  });

  it("preserves multi-line highlight on cold load and cached syntax highlighting", async () => {
    const env = makeDomEnv();
    let resolveTokens: ((lines: readonly CodeLine[] | null) => void) | null = null;
    testState.highlightImpl = (source) =>
      new Promise((resolve) => {
        resolveTokens = () => resolve(buildTokenLines(source));
      });

    const root = createRoot(env.container);
    try {
      await act(async () => {
        root.render(
          React.createElement(InboxPullRequestFiles, {
            requestKey: "pr-1",
            headSha: "abc1234",
            locate: {
              text: "const uniqueName = computeValue();\nconst secondLine = formatValue(uniqueName);",
              location: "src/demo.ts at abc1234, L2-L3",
            },
            locateRevision: 2,
          }),
        );
      });
      await env.flushRaf();

      await act(async () => {
        resolveTokens?.(null);
        await Promise.resolve();
        await Promise.resolve();
      });

      const after = env.highlights.get("search-match-active");
      assert.ok(after && after.ranges.length === 2);
      assert.equal(after.ranges.every((range) => !range.collapsed), true);
      assert.equal(env.scrolled.length, 1);

      // Cache-hit path: syntax tokens resolve immediately before rAF.
      testState.highlightImpl = async (source) => buildTokenLines(source);
      await act(async () => {
        root.render(
          React.createElement(InboxPullRequestFiles, {
            requestKey: "pr-1",
            headSha: "abc1234",
            locate: {
              text: "secondLine",
              location: "src/demo.ts at abc1234, L3",
            },
            locateRevision: 3,
          }),
        );
      });
      await env.flushRaf();
      const cached = env.highlights.get("search-match-active");
      assert.ok(cached && cached.ranges.length === 1);
      assert.equal(cached.ranges[0]!.collapsed, false);
      assert.equal(cached.ranges[0]!.toString(), "secondLine");
      assert.equal(env.scrolled.length, 2);
    } finally {
      await act(async () => root.unmount());
      assert.equal(env.highlights.size, 0);
      env.cleanup();
    }
  });
});

describe("InboxPullRequestDetail per-tab locate consumption", () => {
  const detail = {
    headSha: "abc1234",
    pullRequest: {
      repository: "dokod-ai/dokod",
      number: 1,
      state: "open" as const,
      headSha: "abc1234",
    },
    body: "PR summary body mentioning uniqueName",
    mergeable: "mergeable" as const,
    reviewDecision: "" as const,
    checks: [],
    activity: [],
    commits: [],
  } as unknown as PullRequestDetail;

  const basePrView = {
    id: "drawer-1",
    pr: {
      repository: "dokod-ai/dokod",
      number: 1,
      glyph: "open" as const,
      title: "Demo PR",
      failedChecks: [],
      diff: { additions: 2, deletions: 0, changedFiles: 1 },
    },
    detail,
  };

  const diagnostic = summarizePullRequestState(detail.pullRequest, detail);

  it("does not re-scroll files after switching away and back, and never expands files for Summary locates", async () => {
    const env = makeDomEnv();
    testState.highlightImpl = async (source) => buildTokenLines(source);
    let root = createRoot(env.container);

    const renderDetail = (
      tab: "summary" | "files",
      locate: { text: string; location?: string },
      locateRevision: number,
      locateTab: "summary" | "files",
    ) =>
      React.createElement(InboxPullRequestDetail, {
        ...basePrView,
        tab,
        summary: "PR summary body mentioning uniqueName",
        diagnostic: diagnostic as never,
        status: "ready",
        requestKey: "pr-1",
        focusedCheckName: null,
        onOpenFiles: () => {},
        onOpenChecks: () => {},
        onInspectCheck: () => {},
        locate,
        locateRevision,
        locateTab,
      });

    try {
      // 1. Locate on Files tab -> switch to Summary -> switch back to Files: scroll only once.
      await act(async () => {
        root.render(
          renderDetail("files", { text: "uniqueName", location: "src/demo.ts at abc1234, L2" }, 10, "files"),
        );
      });
      await env.flushRaf();
      assert.equal(env.scrolled.length, 1);

      await act(async () => {
        root.render(
          renderDetail("summary", { text: "uniqueName", location: "src/demo.ts at abc1234, L2" }, 10, "files"),
        );
      });
      await env.flushRaf();

      await act(async () => {
        root.render(
          renderDetail("files", { text: "uniqueName", location: "src/demo.ts at abc1234, L2" }, 10, "files"),
        );
      });
      await env.flushRaf();
      assert.equal(env.scrolled.length, 1, "remounting Files tab must not re-scroll consumed revision");

      // 2. Locate on Summary tab -> switch to Files tab: must NOT auto-expand or scroll matching patch file.
      // A new drawer, because this one comes back to the file that step 1 expanded.
      await act(async () => root.unmount());
      root = createRoot(env.container);
      await act(async () => {
        root.render(
          renderDetail("summary", { text: "uniqueName", location: "Summary" }, 11, "summary"),
        );
      });
      await env.flushRaf();
      const scrollsAfterSummary = env.scrolled.length;

      await act(async () => {
        root.render(
          renderDetail("files", { text: "uniqueName", location: "Summary" }, 11, "summary"),
        );
      });
      await env.flushRaf();
      assert.equal(env.scrolled.length, scrollsAfterSummary, "Summary locate must not scroll Files tab");
      assert.equal(
        Boolean(env.container.querySelector(".dokod-inbox-pr-unified-diff")),
        false,
        "Summary locate must not auto-expand files on Files tab",
      );
    } finally {
      await act(async () => root.unmount());
      env.cleanup();
    }
  });

  it("preserves initial Files locate when a cached PR transitions from Summary to Files in useLayoutEffect", async () => {
    const env = makeDomEnv();
    testState.highlightImpl = async (source) => buildTokenLines(source);
    const root = createRoot(env.container);

    function DrawerLikeHarness({
      initialTab,
      locate,
      locateRevision,
    }: {
      readonly initialTab: "summary" | "files";
      readonly locate: { text: string; location?: string };
      readonly locateRevision: number;
    }) {
      const [tab, setTab] = React.useState<"summary" | "files">("summary");
      React.useLayoutEffect(() => {
        setTab(initialTab);
      }, [initialTab, locateRevision]);
      return React.createElement(InboxPullRequestDetail, {
        ...basePrView,
        tab,
        summary: "PR summary body mentioning uniqueName",
        diagnostic: diagnostic as never,
        status: "ready",
        requestKey: "pr-1",
        focusedCheckName: null,
        onOpenFiles: () => {},
        onOpenChecks: () => {},
        onInspectCheck: () => {},
        locate,
        locateRevision,
        locateTab: initialTab,
      });
    }

    try {
      await act(async () => {
        root.render(
          React.createElement(DrawerLikeHarness, {
            initialTab: "files",
            locate: { text: "uniqueName", location: "src/demo.ts at abc1234, L2" },
            locateRevision: 20,
          }),
        );
      });
      await env.flushRaf();
      assert.equal(env.scrolled.length, 1, "cached PR must scroll once after Summary -> Files layout switch");
      assert.equal(
        Boolean(env.container.querySelector(".dokod-inbox-pr-unified-diff")),
        true,
        "cached PR must expand target diff after Summary -> Files layout switch",
      );
    } finally {
      await act(async () => root.unmount());
      env.cleanup();
    }
  });
});
